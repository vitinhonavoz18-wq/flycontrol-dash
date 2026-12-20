/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Publicação no cardápio online (SiteCreatorFly) com fila persistida.
 *
 * O painel grava primeiro; cada coisa que precisa chegar ao site vira uma
 * linha na fila `integration_sync_queue`. Se o site cair no meio, a linha
 * fica pendente e a retomada faz SÓ o que faltou — como a comanda que fica
 * pendurada no trilho da cozinha até o prato sair, em vez de alguém refazer o
 * pedido inteiro.
 *
 * Contra item duplicado no site:
 *  - item que já tem código do site (`external_id`) nunca é criado de novo;
 *  - bebida vai com o próprio id, e o site reconhece o reenvio;
 *  - antes de criar produto/borda/adicional, consulta o cardápio do site e,
 *    se já existir um com o mesmo nome, no mesmo lugar, que nenhum item do
 *    painel reivindica, ADOTA esse em vez de criar outro (cobre o caso de o
 *    site ter gravado mas a resposta ter se perdido no caminho).
 *
 * "Publicado" só depois de LER o cardápio do site e conferir.
 */
import { deriveRestBase, normalizeExternalId, syncToExternal } from "@/utils/menuSync";
import { paraEnderecoComCache } from "@/lib/midia/enderecoComCache";
import { chaveDoNome } from "./cardapioMuse";
import { reaisParaCentavos } from "./dinheiro";
import { ou, type Db } from "./db";
import { conferirCapaNoSite, type ConferenciaDaCapa } from "./capa";
import { CHAVE_DA_FORMA, lerFormaDePedido } from "@/lib/site/formaDePedido";
import {
  carregarMapaDeIdsDoSite,
  siteSettingsParaOSite,
  type MapaDeIdsDoSite,
} from "@/lib/site/formaDePedidoNoSite";
import {
  conferirLayoutNoSite,
  lerLayoutDoCard,
  type ConferenciaDoLayout,
} from "@/lib/site/layoutDoCard";

export type EntradaDaFila = {
  entity: "category" | "product" | "extra" | "pizza_size" | "restaurant" | "combo";
  entity_id: string;
  action: "create" | "update" | "status";
};

export type EstadoDoSite = "ok" | "sem_site" | "indisponivel";

export type ResultadoDaFila = {
  estadoDoSite: EstadoDoSite;
  processados: number;
  pendentes: number;
  falhas: { entidade: string; id: string; nome: string | null; erro: string }[];
  /** Itens que chegaram ao site nesta rodada (para a verificação). */
  publicados: { entity: string; id: string }[];
  /**
   * Itens que saíram da fila SEM ir ao site, com o motivo registrado:
   * arquivado que nunca foi publicado, produto sem categoria. Não travam a
   * publicação do resto — como o garçom que tira da comanda o prato que a
   * cozinha já avisou que saiu do cardápio, em vez de segurar a mesa inteira.
   */
  ignorados: { entidade: string; id: string; nome: string | null; motivo: string }[];
  /** Capa conferida na ficha que o site devolveu ao gravar a loja. */
  capaNoSite?: ConferenciaDaCapa;
  /**
   * A ficha da loja como o site devolveu ao gravar (sem chave nem segredo:
   * é o próprio registro público da loja). Serve para conferir outras
   * configurações, como a forma de pedido, sem outra viagem.
   */
  fichaNoSite?: Record<string, unknown> | null;
  /** Códigos do painel → do site, usados ao enviar a forma de pedido. */
  mapaDoSite?: MapaDeIdsDoSite | null;
  /** Layout dos cards conferido na mesma ficha. */
  layoutNoSite?: ConferenciaDoLayout;
};

const ORDEM: Record<string, number> = {
  restaurant: 0,
  category: 1,
  pizza_size: 2,
  product: 3,
  extra: 4,
  combo: 5,
};

const TABELA: Record<string, string> = {
  category: "menu_categories",
  product: "menu_products",
  extra: "menu_extras",
  pizza_size: "pizzeria_pizza_sizes",
  combo: "combos",
};

const CAMPOS_DO_SITE_DA_LOJA = [
  "name",
  "description",
  "opening_hours",
  "hero_image_url",
  // Capa em vídeo: os mesmos campos que a aba Capa do painel envia.
  "hero_media_type",
  "hero_video_url",
  "business_type",
  "city",
  "address",
  "phone",
  "logo_url",
  "delivery_enabled",
  "pickup_enabled",
  "primary_color",
  "secondary_color",
  // Layout dos cards (e as demais configurações do cardápio). O rascunho e o
  // estado da publicação são retirados no envio (settingsParaOSite).
  "site_settings",
] as const;

export async function enfileirar(
  db: Db,
  lojaId: string,
  operationId: string | null,
  entradas: EntradaDaFila[],
): Promise<void> {
  if (!entradas.length) return;
  // Um passo pendente igual já na fila não é repetido.
  const pendentes = ou<any[]>(
    await db
      .from("integration_sync_queue")
      .select("entity, entity_id, action")
      .eq("pizzeria_id", lojaId)
      .eq("status", "pending"),
    "enfileirar",
  );
  const ja = new Set((pendentes ?? []).map((p) => `${p.entity}:${p.entity_id}:${p.action}`));
  const novas = entradas
    .filter((e) => !ja.has(`${e.entity}:${e.entity_id}:${e.action}`))
    .map((e) => ({ ...e, pizzeria_id: lojaId, operation_id: operationId, status: "pending" }));
  if (novas.length) ou(await db.from("integration_sync_queue").insert(novas), "enfileirar");
}

type Loja = { id: string; slug: string; api_key: string; sync_endpoint: string | null };

function ehRest(endpoint: string): boolean {
  try {
    const p = new URL(endpoint).pathname.replace(/\/+$/, "");
    return /\/api\/menu-sync$/i.test(p) || /\/api\/public\/menu-sync(\/|$)/i.test(p);
  } catch {
    return false;
  }
}

/** Lê o cardápio como o SITE tem agora. `null` se não der para ler. */
export async function lerCardapioDoSite(loja: Loja): Promise<Record<string, any[]> | null> {
  if (!loja.sync_endpoint || !ehRest(loja.sync_endpoint)) return null;
  // 1ª porta: /api/menu-sync, com a chave da loja no cabeçalho.
  const url = `${deriveRestBase(loja.sync_endpoint)}?slug=${encodeURIComponent(loja.slug)}`;
  const principal = await lerJson(url, {
    Accept: "application/json",
    "x-api-key": loja.api_key,
    Authorization: `Bearer ${loja.api_key}`,
  });
  if (principal) return normalizarLeitura(principal);
  // 2ª porta: o próprio endereço de sincronização da loja
  // (/api/public/menu-sync/<loja>/<token>). A senha vai no endereço, então
  // nenhum redirecionamento de domínio consegue "perder" a autorização no
  // caminho — é como a senha do estacionamento impressa no próprio ticket.
  if (/\/api\/public\/menu-sync\/[^/]+\/[^/]+\/?$/i.test(new URL(loja.sync_endpoint).pathname)) {
    const reserva = await lerJson(loja.sync_endpoint, { Accept: "application/json" });
    if (reserva) return normalizarLeitura(reserva);
  }
  return null;
}

async function lerJson(url: string, headers: Record<string, string>): Promise<any | null> {
  try {
    const r = await fetch(url, { method: "GET", headers, signal: AbortSignal.timeout(12_000) });
    if (!r.ok) {
      // Fica no registro do servidor o porquê (antes falhava calado).
      console.warn("[muse] leitura do site falhou", new URL(url).pathname, r.status, r.redirected);
      return null;
    }
    const j = (await r.json()) as any;
    if (!j || j.success === false) {
      console.warn("[muse] leitura do site recusada", new URL(url).pathname, j?.error);
      return null;
    }
    return j;
  } catch (e) {
    console.warn(
      "[muse] leitura do site sem resposta",
      new URL(url).pathname,
      e instanceof Error ? e.message : String(e),
    );
    return null;
  }
}

/** As duas portas do site respondem com nomes um pouco diferentes; aqui vira um formato só. */
function normalizarLeitura(j: any): Record<string, any[]> {
  const raiz = j.menu && typeof j.menu === "object" ? { ...j, ...j.menu } : j;
  const lista = (...ks: string[]) => {
    for (const k of ks) if (Array.isArray(raiz[k])) return raiz[k];
    return [];
  };
  return {
    categories: lista("categories"),
    products: lista("products"),
    beverages: lista("beverages", "drinks"),
    borders: lista("borders"),
    additionals: lista("additionals", "addons"),
    combos: lista("combos"),
    // A porta reserva não traz combos: sem esta marca, todo combo pareceria
    // "não encontrado no site". Com ela, o combo fica como não conferido.
    ...(Array.isArray(raiz.combos) ? {} : { semCombos: [] }),
  };
}

function visivel(row: any): boolean {
  return row.active !== false && row.available !== false;
}

function tipoNoSite(entity: string, row: any): string {
  if (entity === "category") return "category";
  if (entity === "pizza_size") return "pizza_size";
  if (entity === "combo") return "combo";
  if (entity === "restaurant") return "restaurant";
  // Tipo explícito: com "extra" a ação de status (que não leva extra_type)
  // cairia sempre em "borda" e pausaria o item errado no site.
  if (entity === "extra") return row.extra_type === "borda" ? "border" : "additional";
  return row.product_type === "beverage" ? "beverage" : "standard";
}

function dadosParaOSite(
  entity: string,
  row: any,
  categoria: any | null,
  mapa?: MapaDeIdsDoSite | null,
): Record<string, unknown> {
  switch (entity) {
    case "category":
      return {
        name: row.name,
        description: row.description ?? "",
        image_url: row.image_url ?? null,
        active: row.active !== false,
        order_index: row.order_index ?? 0,
      };
    case "pizza_size":
      return {
        name: row.name,
        price: row.price,
        max_flavors: row.max_flavors ?? 1,
        slices: row.slices ?? null,
        active: row.active !== false,
        sort_order: row.sort_order ?? 0,
      };
    case "extra":
      return {
        name: row.name,
        price: row.price,
        extra_type: row.extra_type,
        pizzeria_id: row.pizzeria_id,
        active: row.active !== false,
        pizza_size_prices_cents: row.pizza_size_prices_cents ?? undefined,
        max_quantity: row.max_quantity ?? undefined,
        // Foto do adicional. Só vai quando a coluna existe na linha (antes da
        // migração 20261222120000 ela não existe e o campo nem é enviado).
        ...(row.image_url !== undefined ? { image_url: row.image_url ?? null } : {}),
      };
    case "restaurant": {
      const d: Record<string, unknown> = {};
      for (const c of CAMPOS_DO_SITE_DA_LOJA) if (row[c] !== undefined) d[c] = row[c];
      // `site_settings` vai inteiro (o layout dos cards depende disso; o
      // rascunho é retirado no envio). A forma de pedido vai com os códigos
      // de categoria e produto traduzidos para os do site, e sempre presente:
      // `null` apaga a escolha lá também (voltar ao genérico).
      const ss =
        row.site_settings && typeof row.site_settings === "object" ? row.site_settings : {};
      const forma = lerFormaDePedido(ss);
      // Sem o mapa (leitura falhou), a forma fica de fora: a que já está no
      // site continua valendo. Ver `siteSettingsParaOSite`.
      d.site_settings = siteSettingsParaOSite(
        { ...ss, [CHAVE_DA_FORMA]: forma ?? null },
        mapa ?? null,
      );
      return d;
    }
    default:
      return {
        name: row.name,
        description: row.description ?? "",
        price: row.price,
        image_url: row.image_url ?? null,
        category_id: row.category_id ?? null,
        product_type: row.product_type ?? "standard",
        active: visivel(row),
        external_category_id: categoria?.external_id
          ? normalizeExternalId(categoria.external_id)
          : null,
        max_extras: row.max_extras ?? null,
        pizza_size_prices_cents: row.pizza_size_prices_cents ?? undefined,
        ingredients: row.ingredients ?? undefined,
      };
  }
}

function traduzirErro(e?: string): string {
  if (!e) return "O site não confirmou.";
  if (e === "404") return "Endereço de sincronização não encontrado no site (404).";
  if (e === "auth_error") return "O site recusou a autorização da loja (401/403).";
  if (e === "timeout") return "O site demorou para responder.";
  if (e === "cors_error" || e === "network_error") return "Sem conexão com o site.";
  if (e === "html_response") return "O site respondeu em formato inesperado.";
  if (e.startsWith("api_error:")) return `O site recusou: ${e.slice(10).trim()}`;
  return e;
}

/** Procura no site um item igual ainda não reivindicado (anti-duplicação). */
function adotavel(
  site: Record<string, any[]> | null,
  entity: string,
  row: any,
  categoria: any | null,
  reivindicados: Set<string>,
): string | null {
  if (!site) return null;
  let lista: any[] = [];
  if (entity === "product" && row.product_type === "beverage") lista = site.beverages;
  else if (entity === "product") {
    const catExt = categoria?.external_id ? normalizeExternalId(categoria.external_id) : null;
    lista = site.products.filter(
      (p) => !catExt || normalizeExternalId(String(p.category_id ?? "")) === catExt,
    );
  } else if (entity === "extra")
    lista = row.extra_type === "borda" ? site.borders : site.additionals;
  else if (entity === "category") lista = site.categories;
  else return null;
  const k = chaveDoNome(row.name);
  const achado = lista.find(
    (x) =>
      chaveDoNome(String(x.name ?? "")) === k &&
      !reivindicados.has(String(normalizeExternalId(String(x.id)))),
  );
  return achado ? String(achado.id) : null;
}

/**
 * Processa a fila pendente da loja. Seguro chamar quantas vezes for.
 * `prazoMs` limita o tempo total (o servidor corta requisições longas).
 */
export async function processarFila(
  db: Db,
  lojaId: string,
  opcoes: { prazoMs?: number; agora?: () => number } = {},
): Promise<ResultadoDaFila> {
  const agora = opcoes.agora ?? (() => Date.now());
  const fim = agora() + (opcoes.prazoMs ?? 20_000);
  let mapaDoSite: MapaDeIdsDoSite | null | undefined;
  const resultado: ResultadoDaFila = {
    estadoDoSite: "ok",
    processados: 0,
    pendentes: 0,
    falhas: [],
    publicados: [],
    ignorados: [],
  };

  const loja = ou<Loja | null>(
    await db
      .from("pizzerias")
      .select("id, slug, api_key, sync_endpoint")
      .eq("id", lojaId)
      .maybeSingle(),
    "processarFila",
  );
  const fila = ou<any[]>(
    await db
      .from("integration_sync_queue")
      .select("id, entity, entity_id, action, attempts, created_at")
      .eq("pizzeria_id", lojaId)
      .eq("status", "pending")
      .order("created_at", { ascending: true }),
    "processarFila",
  );
  const pendentes = (fila ?? []).sort(
    (a, b) =>
      (ORDEM[a.entity] ?? 9) - (ORDEM[b.entity] ?? 9) ||
      String(a.created_at).localeCompare(String(b.created_at)),
  );
  if (!loja?.sync_endpoint || !loja.api_key) {
    resultado.estadoDoSite = "sem_site";
    resultado.pendentes = pendentes.length;
    return resultado;
  }

  // Daqui em diante a loja tem site (conferido logo acima).
  const lojaComSite = { ...loja, sync_endpoint: loja.sync_endpoint };
  let site: Record<string, any[]> | null | undefined;
  const lerSite = async () => (site === undefined ? (site = await lerCardapioDoSite(loja)) : site);
  const reivindicados = new Set<string>();
  const carregarReivindicados = async () => {
    if (reivindicados.size) return;
    for (const t of ["menu_products", "menu_extras", "menu_categories"]) {
      const linhas = ou<any[]>(
        await db.from(t).select("external_id").eq("pizzeria_id", lojaId),
        "reivindicados",
      );
      for (const l of linhas ?? [])
        if (l.external_id) reivindicados.add(String(normalizeExternalId(String(l.external_id))));
    }
  };

  let siteCaiu = false;
  for (const passo of pendentes) {
    if (agora() > fim || siteCaiu) {
      resultado.pendentes += 1;
      continue;
    }
    const marcar = async (status: "done" | "pending" | "failed", erro: string | null) => {
      await db
        .from("integration_sync_queue")
        .update({ status, attempts: (passo.attempts ?? 0) + 1, last_error: erro })
        .eq("id", passo.id);
    };
    // Um item com problema não derruba a publicação inteira (antes, um erro
    // de banco num único passo virava "erro_interno" para a operação toda):
    // o passo fica pendente com o motivo, e a fila segue para o próximo.
    try {
      const r = await processarPasso(passo, marcar);
      if (r === "site_caiu") siteCaiu = true;
    } catch (e) {
      const msg = `Falha interna ao enviar este item: ${e instanceof Error ? e.message : String(e)}`;
      console.error("[muse] passo da fila falhou", passo.entity, passo.entity_id, msg);
      try {
        await marcar("pending", msg.slice(0, 500));
      } catch {
        /* o registro do erro não pode derrubar a fila */
      }
      resultado.pendentes += 1;
      resultado.falhas.push({ entidade: passo.entity, id: passo.entity_id, nome: null, erro: msg });
    }
  }
  return resultado;

  async function processarPasso(
    passo: any,
    marcar: (status: "done" | "pending" | "failed", erro: string | null) => Promise<void>,
  ): Promise<"ok" | "site_caiu"> {
    const ignorar = async (row: any, motivo: string) => {
      // "done" com o motivo em last_error: sai da fila (não trava mais nada)
      // e o registro fica para quem for conferir depois.
      await marcar("done", `Ignorado: ${motivo}`);
      resultado.ignorados.push({
        entidade: passo.entity,
        id: passo.entity_id,
        nome: row?.name ?? null,
        motivo,
      });
      return "ok" as const;
    };

    let row: any = null;
    if (passo.entity === "restaurant") {
      row = ou<any>(await db.from("pizzerias").select("*").eq("id", lojaId).maybeSingle(), "fila");
    } else {
      // Dono conferido de novo: a linha precisa ser DESTA loja.
      row = ou<any>(
        await db
          .from(TABELA[passo.entity])
          .select("*")
          .eq("id", passo.entity_id)
          .eq("pizzeria_id", lojaId)
          .maybeSingle(),
        "fila",
      );
    }
    if (!row) {
      await marcar("failed", "Item não existe mais nesta loja.");
      resultado.falhas.push({
        entidade: passo.entity,
        id: passo.entity_id,
        nome: null,
        erro: "Item não existe mais nesta loja.",
      });
      return "ok";
    }

    let categoria: any = null;
    if (passo.entity === "product" && row.category_id) {
      categoria = ou<any>(
        await db
          .from("menu_categories")
          .select("id, external_id")
          .eq("id", row.category_id)
          .eq("pizzeria_id", lojaId)
          .maybeSingle(),
        "fila",
      );
    }

    let acao: "create" | "update" | "status" = passo.action;
    if (acao !== "create" && passo.entity !== "restaurant" && !row.external_id) acao = "create";
    if (acao === "create" && row.external_id) acao = "update";

    // Arquivado e nunca publicado: no site ele não existe, e arquivado ele
    // não deve passar a existir. Não há nada a enviar.
    if (passo.entity !== "restaurant" && !row.external_id && row.active === false) {
      return ignorar(row, "arquivado e nunca publicado no site; nada a enviar.");
    }

    if (passo.entity === "product" && row.product_type !== "beverage" && !categoria?.external_id) {
      if (row.external_id) {
        // Já está no site, mas a categoria sumiu (ou não chegou lá): manda só
        // ligar/desligar, sem mexer na categoria dele no site.
        acao = "status";
      } else if (!categoria) {
        return ignorar(
          row,
          row.category_id
            ? "a categoria deste produto não existe mais; ele volta para a fila quando ganhar uma categoria."
            : "produto sem categoria; ele volta para a fila quando ganhar uma categoria.",
        );
      } else {
        const msg = "A categoria deste produto ainda não está no site.";
        await marcar("pending", msg);
        resultado.pendentes += 1;
        resultado.falhas.push({ entidade: passo.entity, id: row.id, nome: row.name, erro: msg });
        return "ok";
      }
    }

    let externalId: string | undefined = row.external_id ?? undefined;
    if (
      acao === "create" &&
      passo.entity !== "pizza_size" &&
      !(passo.entity === "product" && row.product_type === "beverage")
    ) {
      await carregarReivindicados();
      const existente = adotavel(await lerSite(), passo.entity, row, categoria, reivindicados);
      if (existente) {
        externalId = existente;
        acao = "update";
      }
    }

    const tipo = tipoNoSite(passo.entity, row);
    const enviar = async () =>
      syncToExternal({
        type: tipo,
        action: acao,
        id: row.id,
        externalId,
        data:
          acao === "status"
            ? { value: passo.entity === "product" ? visivel(row) : row.active !== false }
            : dadosParaOSite(
                passo.entity,
                row,
                categoria,
                passo.entity === "restaurant"
                  ? (mapaDoSite ??= await carregarMapaDeIdsDoSite(db, lojaId, normalizeExternalId))
                  : undefined,
              ),
        pizzeriaSlug: lojaComSite.slug,
        pizzeriaApiKey: lojaComSite.api_key,
        syncEndpoint: lojaComSite.sync_endpoint,
        silencioso: true,
        repetirEmFalhaDeRede: acao !== "create",
      });
    let r = await enviar();

    // O painel guardava um código do site para um item que NÃO existe mais
    // lá (apagado no site, por exemplo). Antes isso virava "endereço não
    // encontrado (404)" para sempre. Agora o item é posto de volta no site:
    // primeiro procura um igual que ninguém reivindica (adota), senão cria.
    // Nada é apagado, e o item do painel continua o mesmo.
    if (
      !r.success &&
      r.registroAusente &&
      externalId &&
      passo.entity !== "restaurant" &&
      passo.entity !== "pizza_size"
    ) {
      await carregarReivindicados();
      reivindicados.delete(String(normalizeExternalId(String(externalId))));
      // Bebida vai com o próprio id e o site reconhece o reenvio: não precisa
      // procurar uma igual para adotar.
      const ehBebida = passo.entity === "product" && row.product_type === "beverage";
      const existente = ehBebida
        ? null
        : adotavel(await lerSite(), passo.entity, row, categoria, reivindicados);
      externalId = existente ?? undefined;
      acao = existente ? "update" : "create";
      r = await enviar();
    }

    if (!r.success) {
      const msg = traduzirErro(r.error);
      await marcar("pending", msg);
      resultado.pendentes += 1;
      resultado.falhas.push({
        entidade: passo.entity,
        id: row.id,
        nome: row.name ?? null,
        erro: msg,
      });
      // Site fora do ar: não adianta martelar o resto agora.
      if (
        ["timeout", "cors_error", "network_error", "html_response", "404"].includes(String(r.error))
      ) {
        resultado.estadoDoSite = "indisponivel";
        return "site_caiu";
      }
      return "ok";
    }

    if (passo.entity !== "restaurant") {
      const novoExt = r.externalId ?? externalId;
      const campos: Record<string, unknown> = { last_synced_at: new Date().toISOString() };
      if (novoExt && novoExt !== row.external_id) {
        campos.external_id = novoExt;
        if (passo.entity !== "pizza_size") campos.external_source = "sitecreatorfly";
        reivindicados.add(String(normalizeExternalId(String(novoExt))));
      }
      if (!novoExt && acao === "create") {
        const msg = "O site não devolveu o código do item criado.";
        await marcar("pending", msg);
        resultado.pendentes += 1;
        resultado.falhas.push({ entidade: passo.entity, id: row.id, nome: row.name, erro: msg });
        return "ok";
      }
      await db.from(TABELA[passo.entity]).update(campos).eq("id", row.id).eq("pizzeria_id", lojaId);
    }
    if (passo.entity === "restaurant") {
      resultado.capaNoSite = conferirCapaNoSite(row, r.dados as Record<string, any> | undefined);
      resultado.mapaDoSite = mapaDoSite;
      resultado.fichaNoSite =
        r.dados && typeof r.dados === "object" ? (r.dados as Record<string, unknown>) : null;
      resultado.layoutNoSite = conferirLayoutNoSite(
        lerLayoutDoCard(row.site_settings?.card_layout),
        r.dados,
      );
      // Layout conferido no site: fecha a marca "pendente" que o painel (ou o
      // definirLayout) deixou. Só se ninguém mexeu na loja nesse meio tempo.
      const pub = row.site_settings?.card_layout_publicacao;
      if (
        pub?.estado === "pendente" &&
        resultado.layoutNoSite.nivel === "completa" &&
        resultado.layoutNoSite.divergencias.length === 0
      ) {
        await db
          .from("pizzerias")
          .update({
            site_settings: {
              ...row.site_settings,
              card_layout_publicacao: { estado: "publicado", em: new Date().toISOString() },
            },
          })
          .eq("id", lojaId)
          .eq("updated_at", row.updated_at);
      }
    }
    await marcar("done", null);
    resultado.processados += 1;
    resultado.publicados.push({ entity: passo.entity, id: row.id });
    return "ok";
  }
}

/** A imagem do painel é a que o site tem? (vazio e nulo contam como "sem imagem") */
function imagemConferida(local: unknown, remoto: any): boolean {
  if (!remoto || !Object.prototype.hasOwnProperty.call(remoto, "image_url")) return false;
  // O envio troca endereços do Supabase pelo endereço com cache (o mesmo que
  // o cliente recebe); a conferência compara com o que de fato foi enviado.
  const a = typeof local === "string" && local ? paraEnderecoComCache(local) : null;
  const b = typeof remoto.image_url === "string" && remoto.image_url ? remoto.image_url : null;
  return a === b;
}

export type Verificacao = {
  nivel: "completa" | "parcial" | "indisponivel" | "nada_a_verificar";
  divergencias: { id: string; nome: string; motivo: string }[];
  observacoes: string[];
};

/**
 * Lê o cardápio do SITE e confere os itens publicados: existe, nome, se está
 * visível e o preço. Preço por tamanho o site não mostra nesta leitura — aí a
 * conferência é "parcial" e diz isso com todas as letras.
 */
export async function verificarNoSite(
  db: Db,
  lojaId: string,
  itens: { entity: string; id: string }[],
): Promise<Verificacao> {
  const conferir = itens.filter((i) => i.entity !== "restaurant");
  if (!conferir.length) return { nivel: "nada_a_verificar", divergencias: [], observacoes: [] };
  const loja = ou<Loja | null>(
    await db
      .from("pizzerias")
      .select("id, slug, api_key, sync_endpoint")
      .eq("id", lojaId)
      .maybeSingle(),
    "verificar",
  );
  const site = loja ? await lerCardapioDoSite(loja) : null;
  if (!site) {
    return {
      nivel: "indisponivel",
      divergencias: [],
      observacoes: ["Não foi possível ler o cardápio do site para conferir."],
    };
  }
  const divergencias: Verificacao["divergencias"] = [];
  const observacoes: string[] = [];
  let parcial = false;
  let semImagemNaLeitura = false;
  for (const it of conferir) {
    const row = ou<any>(
      await db
        .from(TABELA[it.entity])
        .select("*")
        .eq("id", it.id)
        .eq("pizzeria_id", lojaId)
        .maybeSingle(),
      "verificar",
    );
    if (!row) continue;
    if (it.entity === "pizza_size" || (it.entity === "combo" && site.semCombos)) {
      parcial = true;
      continue;
    }
    const ext = row.external_id ? normalizeExternalId(String(row.external_id)) : null;
    const lista =
      it.entity === "category"
        ? site.categories
        : it.entity === "combo"
          ? site.combos
          : it.entity === "extra"
            ? [...site.borders, ...site.additionals]
            : row.product_type === "beverage"
              ? site.beverages
              : site.products;
    const remoto = ext ? lista.find((x) => normalizeExternalId(String(x.id)) === ext) : null;
    if (!remoto) {
      divergencias.push({
        id: row.id,
        nome: row.name,
        motivo: "Não encontrado no cardápio do site.",
      });
      continue;
    }
    if (chaveDoNome(String(remoto.name ?? "")) !== chaveDoNome(row.name)) {
      divergencias.push({
        id: row.id,
        nome: row.name,
        motivo: `No site o nome está "${remoto.name}".`,
      });
    }
    const esperadoAtivo = it.entity === "product" ? visivel(row) : row.active !== false;
    if (typeof remoto.active === "boolean" && remoto.active !== esperadoAtivo) {
      divergencias.push({
        id: row.id,
        nome: row.name,
        motivo: `No site está ${remoto.active ? "visível" : "pausado"}; no painel, ${esperadoAtivo ? "visível" : "pausado"}.`,
      });
    }
    const precoLocal = it.entity === "combo" ? row.combo_price : row.price;
    if (
      it.entity !== "category" &&
      remoto.price !== undefined &&
      reaisParaCentavos(remoto.price) !== reaisParaCentavos(precoLocal)
    ) {
      divergencias.push({
        id: row.id,
        nome: row.name,
        motivo: `Preço no site ${reaisParaCentavos(remoto.price)} centavos; no painel ${reaisParaCentavos(precoLocal)} centavos.`,
      });
    }
    if (row.pizza_size_prices_cents) parcial = true;
    // Imagem: confere quando a leitura do site traz o campo; quando não traz,
    // a conferência fica "parcial" e diz isso (não finge ter conferido).
    if (
      (it.entity === "category" || it.entity === "extra") &&
      row.image_url !== undefined &&
      !imagemConferida(row.image_url, remoto)
    ) {
      if (Object.prototype.hasOwnProperty.call(remoto, "image_url")) {
        divergencias.push({
          id: row.id,
          nome: row.name,
          motivo: row.image_url
            ? "No site a imagem não é a mesma do painel."
            : "No site ainda há uma imagem; no painel ela foi removida.",
        });
      } else {
        semImagemNaLeitura = true;
      }
    }
  }
  if (semImagemNaLeitura) {
    parcial = true;
    observacoes.push(
      "A leitura do cardápio do site não informa a imagem de categorias e adicionais; a imagem foi aceita pelo site na gravação, mas não foi conferida por releitura.",
    );
  }
  if (parcial) {
    observacoes.push(
      "Preços por tamanho e tamanhos de pizza não aparecem na leitura do site; foram confirmados pela resposta de gravação do site, não por releitura.",
    );
  }
  return { nivel: parcial ? "parcial" : "completa", divergencias, observacoes };
}
