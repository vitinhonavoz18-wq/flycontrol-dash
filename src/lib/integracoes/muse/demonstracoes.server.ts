/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Demonstração para prospect → convite → conta real, sem recadastro.
 *
 * 1. DEMONSTRAÇÃO: o Muse manda os dados da loja e o cardápio. Fica guardado
 *    como RASCUNHO (tabela própria) — não é loja: não aparece no app, na
 *    busca, no painel de ninguém; não gera cobrança, não consome teste
 *    grátis, não recebe pedido. Sai com um link de PRÉVIA privado, que vence.
 *
 * 2. CONVITE: quando o cliente fecha, o Muse pede um convite para o e-mail do
 *    responsável. O link leva ao cadastro OFICIAL do FlyDelivery já
 *    preenchido; quem define senha, escolhe o plano e aceita os termos é o
 *    próprio responsável. Nada disso é simulado pela integração.
 *
 * 3. CONCLUSÃO: no fim do cadastro oficial, o cardápio da demonstração é
 *    gravado na loja nova e entra na fila de publicação. A loja passa a ser
 *    autorizada para a chave que fez o convite (se a chave estiver
 *    configurada para isso) — nunca por coincidência de nome ou e-mail.
 */
import { conferirCardapio, lerImagem, type CardapioNormalizado } from "./cardapioMuse";
import { tokenAleatorio } from "./chave";
import { ou, sha256Hex, type Db } from "./db";
import type { ChaveAutenticada } from "./autenticacao.server";
import { lerCatalogo } from "./aplicar.server";
import { aplicarImportacao, planejarImportacao, resumirLinhas } from "./importacao.server";
import { processarFila } from "./sincronizacao.server";
import { formatarReais } from "./dinheiro";
import { centavosParaReais, lerCentavos } from "./dinheiro";

export const PREVIA_DIAS_PADRAO = 7;
export const PREVIA_DIAS_MAX = 30;
export const CONVITE_DIAS = 7;

export type DadosDaLoja = {
  nome: string;
  tipo_negocio?: string | null;
  descricao?: string | null;
  telefone?: string | null;
  cidade?: string | null;
  endereco?: string | null;
  logo_url?: string | null;
  capa_url?: string | null;
  cor_primaria?: string | null;
  cor_secundaria?: string | null;
  horarios?: unknown;
  entrega_ativa?: boolean | null;
  retirada_ativa?: boolean | null;
  pedido_minimo_centavos?: number | null;
};

const CAMPOS_LOJA = new Set([
  "nome",
  "tipo_negocio",
  "descricao",
  "telefone",
  "cidade",
  "endereco",
  "logo_url",
  "capa_url",
  "cor_primaria",
  "cor_secundaria",
  "horarios",
  "entrega_ativa",
  "retirada_ativa",
  "pedido_minimo_centavos",
]);

const TIPOS_DE_NEGOCIO = new Set([
  "pizzeria",
  "hamburgueria",
  "acaiteria",
  "restaurante",
  "lanchonete",
  "japones",
  "doceria",
  "outro",
]);

export type ErroDeCampo = { caminho: string; codigo: string; erro: string };

/** Confere os dados comerciais. `parcial` = só os campos enviados (edição). */
export function conferirDadosDaLoja(
  raw: unknown,
  parcial = false,
): { dados: DadosDaLoja | null; erros: ErroDeCampo[] } {
  const erros: ErroDeCampo[] = [];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      dados: null,
      erros: [
        { caminho: "loja", codigo: "loja_invalida", erro: "Envie os dados da loja como objeto." },
      ],
    };
  }
  const r = raw as Record<string, unknown>;
  const fora = Object.keys(r).filter((k) => !CAMPOS_LOJA.has(k));
  if (fora.length)
    erros.push({
      caminho: "loja",
      codigo: "campo_nao_permitido",
      erro: `Campos não permitidos: ${fora.join(", ")}. Aceitos: ${[...CAMPOS_LOJA].join(", ")}.`,
    });
  const texto = (k: string, max: number) => {
    const v = r[k];
    if (v === undefined) return undefined;
    if (v === null || v === "") return null;
    if (typeof v !== "string" || v.trim().length > max) {
      erros.push({
        caminho: `loja.${k}`,
        codigo: "texto_invalido",
        erro: `Texto de até ${max} caracteres.`,
      });
      return undefined;
    }
    return v.trim();
  };
  const dados: Record<string, unknown> = {};
  const nome = texto("nome", 120);
  if (nome) dados.nome = nome;
  else if (!parcial || r.nome !== undefined)
    erros.push({
      caminho: "loja.nome",
      codigo: "nome_ausente",
      erro: "O nome da loja é obrigatório.",
    });
  for (const [k, max] of [
    ["descricao", 1000],
    ["cidade", 80],
    ["endereco", 200],
  ] as const) {
    const v = texto(k, max);
    if (v !== undefined) dados[k] = v;
  }
  const tipo = texto("tipo_negocio", 40);
  if (tipo !== undefined) {
    if (tipo && !TIPOS_DE_NEGOCIO.has(tipo))
      erros.push({
        caminho: "loja.tipo_negocio",
        codigo: "tipo_invalido",
        erro: `Use: ${[...TIPOS_DE_NEGOCIO].join(", ")}.`,
      });
    else dados.tipo_negocio = tipo;
  }
  const tel = texto("telefone", 30);
  if (tel !== undefined) {
    const d = (tel ?? "").replace(/\D/g, "");
    if (tel && (d.length < 10 || d.length > 13))
      erros.push({
        caminho: "loja.telefone",
        codigo: "telefone_invalido",
        erro: "Telefone com DDD (10 a 13 dígitos).",
      });
    else dados.telefone = d || null;
  }
  for (const k of ["cor_primaria", "cor_secundaria"]) {
    const v = texto(k, 7);
    if (v === undefined) continue;
    if (v && !/^#[0-9a-fA-F]{6}$/.test(v))
      erros.push({
        caminho: `loja.${k}`,
        codigo: "cor_invalida",
        erro: 'Cor no formato "#RRGGBB".',
      });
    else dados[k] = v;
  }
  for (const k of ["logo_url", "capa_url"]) {
    if (r[k] === undefined) continue;
    if (r[k] === null) {
      dados[k] = null;
      continue;
    }
    const ctx = { erros: [] as any[], avisos: [] as string[] };
    const url = lerImagem(ctx, r[k], `loja.${k}`);
    if (ctx.erros.length)
      erros.push(
        ...ctx.erros.map((e: any) => ({ caminho: e.caminho, codigo: e.codigo, erro: e.erro })),
      );
    else dados[k] = url;
  }
  for (const k of ["entrega_ativa", "retirada_ativa"]) {
    if (r[k] === undefined) continue;
    if (typeof r[k] !== "boolean")
      erros.push({ caminho: `loja.${k}`, codigo: "tipo_invalido", erro: "Use true ou false." });
    else dados[k] = r[k];
  }
  if (r.pedido_minimo_centavos !== undefined && r.pedido_minimo_centavos !== null) {
    const l = lerCentavos(r.pedido_minimo_centavos);
    if (!l.ok)
      erros.push({
        caminho: "loja.pedido_minimo_centavos",
        codigo: "preco_invalido",
        erro: l.motivo,
      });
    else dados.pedido_minimo_centavos = l.centavos;
  }
  if (r.horarios !== undefined) {
    const h = r.horarios;
    const tamanho = JSON.stringify(h ?? null).length;
    if (h !== null && (typeof h !== "object" || tamanho > 4000)) {
      erros.push({
        caminho: "loja.horarios",
        codigo: "horarios_invalidos",
        erro: "Horários como objeto JSON (mesmo formato do painel), até 4000 caracteres.",
      });
    } else dados.horarios = h;
  }
  return { dados: erros.length ? null : (dados as DadosDaLoja), erros };
}

/** Dados comerciais → colunas da tabela `pizzerias`. */
export function colunasDaLoja(d: Partial<DadosDaLoja>): Record<string, unknown> {
  const m: Record<string, unknown> = {};
  const set = (k: keyof DadosDaLoja, col: string, conv?: (v: any) => unknown) => {
    if (d[k] !== undefined) m[col] = conv ? conv(d[k]) : d[k];
  };
  set("nome", "name");
  set("descricao", "description");
  set("telefone", "phone");
  set("cidade", "city");
  set("endereco", "address");
  set("logo_url", "logo_url");
  set("capa_url", "hero_image_url");
  set("cor_primaria", "primary_color");
  set("cor_secundaria", "secondary_color");
  set("horarios", "opening_hours");
  set("entrega_ativa", "delivery_enabled");
  set("retirada_ativa", "pickup_enabled");
  set("tipo_negocio", "business_type");
  set("pedido_minimo_centavos", "min_order_value", (v) => (v === null ? 0 : centavosParaReais(v)));
  return m;
}

function maisDias(agora: Date, dias: number): string {
  return new Date(agora.getTime() + dias * 86_400_000).toISOString();
}

export function linkDaPrevia(base: string, token: string): string {
  return `${base.replace(/\/+$/, "")}/previa/${token}`;
}
export function linkDoConvite(base: string, token: string): string {
  return `${base.replace(/\/+$/, "")}/convite/${token}`;
}

export type EstadoDaDemo = "rascunho" | "aguardando_ativacao" | "convertida" | "arquivada";
const ESTADO: Record<string, EstadoDaDemo> = {
  draft: "rascunho",
  invited: "aguardando_ativacao",
  converted: "convertida",
  archived: "arquivada",
};

export function demoParaApi(d: any, convite: any | null) {
  const menu = d.menu as CardapioNormalizado;
  return {
    id: d.id,
    ref: d.external_ref ?? null,
    estado: ESTADO[d.status] ?? d.status,
    versao: d.version,
    loja: d.business,
    resumo_do_cardapio: {
      categorias: menu?.categorias?.length ?? 0,
      itens: (menu?.categorias ?? []).reduce((s: number, c: any) => s + (c.itens?.length ?? 0), 0),
      bebidas: menu?.bebidas?.length ?? 0,
      bordas: menu?.bordas?.length ?? 0,
      adicionais: menu?.adicionais?.length ?? 0,
      tamanhos: menu?.tamanhos?.length ?? 0,
    },
    previa_expira_em: d.preview_expires_at ?? null,
    convite: convite
      ? {
          id: convite.id,
          estado: convite.status,
          email: convite.email,
          expira_em: convite.expires_at,
          aceito_em: convite.accepted_at ?? null,
        }
      : null,
    loja_criada_id: d.pizzeria_id ?? null,
    materializacao: d.materialization ?? null,
    criada_em: d.created_at,
    atualizada_em: d.updated_at,
  };
}

/** A demonstração existe e foi criada por ESTA chave? */
export async function demoDaChave(
  db: Db,
  chave: ChaveAutenticada,
  id: string,
): Promise<any | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  return ou<any>(
    await db
      .from("integration_store_drafts")
      .select("*")
      .eq("id", id)
      .eq("key_id", chave.id)
      .maybeSingle(),
    "demoDaChave",
  );
}

export async function conviteAtual(db: Db, draftId: string): Promise<any | null> {
  const lista = ou<any[]>(
    await db
      .from("integration_invites")
      .select("id, status, email, expires_at, accepted_at, created_at")
      .eq("draft_id", draftId)
      .order("created_at", { ascending: false })
      .limit(1),
    "conviteAtual",
  );
  return lista?.[0] ?? null;
}

export async function novaPrevia(agora: Date, dias: number) {
  const token = tokenAleatorio();
  return {
    token,
    hash: await sha256Hex(token),
    expira: maisDias(agora, Math.min(Math.max(dias, 1), PREVIA_DIAS_MAX)),
  };
}

export async function criarConvite(
  db: Db,
  chave: ChaveAutenticada,
  demo: any,
  dados: { email: string; nome: string | null; whatsapp: string | null },
  agora: Date,
): Promise<{ token: string; convite: any }> {
  // Convite anterior em aberto é cancelado: só um link vale por vez.
  await db
    .from("integration_invites")
    .update({ status: "revoked" })
    .eq("draft_id", demo.id)
    .eq("status", "pending");
  const token = tokenAleatorio();
  const convite = ou<any>(
    await db
      .from("integration_invites")
      .insert({
        draft_id: demo.id,
        key_id: chave.id,
        email: dados.email,
        owner_name: dados.nome,
        whatsapp: dados.whatsapp,
        token_hash: await sha256Hex(token),
        expires_at: maisDias(agora, CONVITE_DIAS),
        status: "pending",
      })
      .select("*")
      .single(),
    "criarConvite",
  );
  await db
    .from("integration_store_drafts")
    .update({ status: "invited" })
    .eq("id", demo.id)
    .eq("status", "draft");
  return { token, convite };
}

// ---------------------------------------------------------------------------
// Lado público: prévia e convite (sem chave do Muse; o token é o passe)
// ---------------------------------------------------------------------------

export async function lerPreviaPublica(db: Db, token: string, agora = new Date()) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(String(token ?? ""))) return null;
  const d = ou<any>(
    await db
      .from("integration_store_drafts")
      .select("id, status, business, menu, preview_expires_at")
      .eq("preview_token_hash", await sha256Hex(token))
      .maybeSingle(),
    "previa",
  );
  if (!d || d.status === "archived") return null;
  if (!d.preview_expires_at || new Date(d.preview_expires_at).getTime() <= agora.getTime())
    return null;
  const menu = d.menu as CardapioNormalizado;
  const fmt = (c: number | null) => (c === null ? null : formatarReais(c));
  const item = (i: any) => ({
    nome: i.nome,
    descricao: i.descricao,
    preco: fmt(i.precoCentavos),
    precos_por_tamanho: i.precosPorTamanhoCentavos
      ? Object.entries(i.precosPorTamanhoCentavos).map(([t, v]) => ({
          tamanho: t,
          preco: fmt(v as number),
        }))
      : null,
    imagem_url: i.imagemUrl,
    disponivel: i.disponivel !== false,
  });
  return {
    loja: {
      nome: d.business?.nome ?? "",
      descricao: d.business?.descricao ?? null,
      cidade: d.business?.cidade ?? null,
      logo_url: d.business?.logo_url ?? null,
      cor_primaria: d.business?.cor_primaria ?? null,
    },
    expira_em: d.preview_expires_at,
    categorias: (menu?.categorias ?? []).map((c: any) => ({
      nome: c.nome,
      descricao: c.descricao,
      itens: (c.itens ?? []).map(item),
    })),
    bebidas: (menu?.bebidas ?? []).map(item),
    bordas: (menu?.bordas ?? []).map(item),
    adicionais: (menu?.adicionais ?? []).map(item),
    tamanhos: (menu?.tamanhos ?? []).map((t: any) => ({
      nome: t.nome,
      preco: fmt(t.precoCentavos),
    })),
  };
}

async function conviteValido(db: Db, token: string, agora: Date) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(String(token ?? ""))) return null;
  const c = ou<any>(
    await db
      .from("integration_invites")
      .select("*")
      .eq("token_hash", await sha256Hex(token))
      .maybeSingle(),
    "convite",
  );
  if (!c || c.status !== "pending") return null;
  if (new Date(c.expires_at).getTime() <= agora.getTime()) return null;
  return c;
}

/** O que a tela de cadastro mostra preenchido. */
export async function lerConvitePublico(db: Db, token: string, agora = new Date()) {
  const c = await conviteValido(db, token, agora);
  if (!c) return null;
  const d = ou<any>(
    await db.from("integration_store_drafts").select("business").eq("id", c.draft_id).maybeSingle(),
    "convite",
  );
  return {
    email: c.email as string,
    nomeDoResponsavel: (c.owner_name as string | null) ?? "",
    whatsapp: (c.whatsapp as string | null) ?? "",
    loja: {
      nome: String(d?.business?.nome ?? ""),
      telefone: String(d?.business?.telefone ?? ""),
      cidade: String(d?.business?.cidade ?? ""),
      endereco: String(d?.business?.endereco ?? ""),
    },
    expiraEm: c.expires_at as string,
  };
}

/** Antes de criar a conta: o convite vale e é para ESTE e-mail? */
export async function validarConviteParaCadastro(
  db: Db,
  token: string,
  email: string,
  agora = new Date(),
) {
  const c = await conviteValido(db, token, agora);
  if (!c) throw new Error("Este convite venceu ou já foi usado. Peça um novo link.");
  if (String(c.email).trim().toLowerCase() !== String(email).trim().toLowerCase()) {
    throw new Error("Este convite é para outro e-mail. Use o e-mail que recebeu o convite.");
  }
  return c;
}

/**
 * Depois do cadastro oficial concluído: liga a demonstração à loja nova,
 * autoriza a loja para a chave (se configurado) e grava o cardápio.
 * Nunca lança: o cadastro já existe e vale mais do que o cardápio.
 */
export async function concluirConvite(
  db: Db,
  p: { token: string; companyId: string; agora?: Date },
): Promise<{ ok: boolean; resumo?: unknown; erro?: string }> {
  const agora = p.agora ?? new Date();
  try {
    const c = await conviteValido(db, p.token, agora);
    if (!c) return { ok: false, erro: "convite_invalido" };
    const aceitos = ou<any[]>(
      await db
        .from("integration_invites")
        .update({ status: "accepted", accepted_at: agora.toISOString(), pizzeria_id: p.companyId })
        .eq("id", c.id)
        .eq("status", "pending")
        .select("id"),
      "concluirConvite",
    );
    if (!aceitos?.length) return { ok: false, erro: "convite_ja_usado" };

    const chave = ou<any>(
      await db
        .from("integration_keys")
        .select("id, include_created_stores")
        .eq("id", c.key_id)
        .maybeSingle(),
      "concluirConvite",
    );
    if (chave?.include_created_stores !== false) {
      const { error } = await db
        .from("integration_key_stores")
        .insert({ key_id: c.key_id, pizzeria_id: p.companyId, origin: "created_by_integration" });
      if (error && error.code !== "23505")
        console.error("[muse] vínculo da loja criada", error.message);
    }
    await db
      .from("integration_store_drafts")
      .update({ status: "converted", pizzeria_id: p.companyId, converted_at: agora.toISOString() })
      .eq("id", c.draft_id);
    return await materializarDemo(db, c.draft_id, 8_000);
  } catch (e) {
    console.error("[muse] concluirConvite", e instanceof Error ? e.message : e);
    return { ok: false, erro: "erro_interno" };
  }
}

/**
 * Grava o cardápio da demonstração na loja criada. Pode ser repetida: a
 * importação acha por ref/nome o que já entrou e não duplica.
 */
export async function materializarDemo(db: Db, draftId: string, prazoMs = 15_000) {
  const d = ou<any>(
    await db.from("integration_store_drafts").select("*").eq("id", draftId).maybeSingle(),
    "materializar",
  );
  if (!d?.pizzeria_id) return { ok: false, erro: "demonstracao_sem_loja" };
  const lojaId = d.pizzeria_id as string;

  // Dados comerciais: só o que a demonstração trouxe e a loja ainda não tem
  // preenchido pelo próprio responsável no cadastro.
  const loja = ou<any>(
    await db.from("pizzerias").select("*").eq("id", lojaId).maybeSingle(),
    "materializar",
  );
  const colunas = colunasDaLoja(d.business ?? {});
  delete colunas.name; // o nome é o que o responsável confirmou no cadastro
  const preencher: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(colunas)) {
    const atual = loja?.[k];
    if (v !== null && v !== undefined && (atual === null || atual === undefined || atual === ""))
      preencher[k] = v;
  }
  if (Object.keys(preencher).length) await db.from("pizzerias").update(preencher).eq("id", lojaId);

  const conf = conferirCardapio(desnormalizar(d.menu));
  const cat = await lerCatalogo(db, lojaId);
  const plano = planejarImportacao(cat, conf.cardapio, "mesclar");
  const res = await aplicarImportacao(db, lojaId, plano, null);
  if (Object.keys(preencher).length) {
    await db.from("integration_sync_queue").insert({
      pizzeria_id: lojaId,
      entity: "restaurant",
      entity_id: lojaId,
      action: "update",
      status: "pending",
    });
  }
  const fila = await processarFila(db, lojaId, { prazoMs });
  const resumo = {
    ...resumirLinhas(res.linhas),
    publicacao:
      fila.estadoDoSite === "sem_site"
        ? "aguardando_ativacao"
        : fila.pendentes
          ? "sincronizacao_pendente"
          : "enviado_ao_site",
    pendentes_no_site: fila.pendentes,
    em: new Date().toISOString(),
  };
  await db.from("integration_store_drafts").update({ materialization: resumo }).eq("id", draftId);
  return { ok: true, resumo };
}

/** O rascunho guarda o cardápio já normalizado; para reaproveitar a conferência, volta ao formato da API. */
export function desnormalizar(menu: any): unknown {
  const item = (i: any) => ({
    ...(i.ref ? { ref: i.ref } : {}),
    nome: i.nome,
    ...(i.descricao ? { descricao: i.descricao } : {}),
    ...(i.precoCentavos !== null && i.precoCentavos !== undefined
      ? { preco_centavos: i.precoCentavos }
      : {}),
    ...(i.precosPorTamanhoCentavos
      ? { precos_por_tamanho_centavos: i.precosPorTamanhoCentavos }
      : {}),
    ...(i.ingredientes ? { ingredientes: i.ingredientes } : {}),
    ...(i.imagemUrl ? { imagem_url: i.imagemUrl } : {}),
    ...(typeof i.disponivel === "boolean" ? { disponivel: i.disponivel } : {}),
    ...(typeof i.ordem === "number" ? { ordem: i.ordem } : {}),
  });
  return {
    tamanhos: (menu?.tamanhos ?? []).map((t: any) => ({
      ...(t.ref ? { ref: t.ref } : {}),
      nome: t.nome,
      preco_centavos: t.precoCentavos,
      ...(t.fatias ? { fatias: t.fatias } : {}),
      max_sabores: t.maxSabores,
    })),
    categorias: (menu?.categorias ?? []).map((c: any) => ({
      ...(c.ref ? { ref: c.ref } : {}),
      nome: c.nome,
      ...(c.descricao ? { descricao: c.descricao } : {}),
      ...(c.imagemUrl ? { imagem_url: c.imagemUrl } : {}),
      pizza: !!c.pizza,
      ...(typeof c.ordem === "number" ? { ordem: c.ordem } : {}),
      itens: (c.itens ?? []).map(item),
    })),
    bebidas: (menu?.bebidas ?? []).map(item),
    bordas: (menu?.bordas ?? []).map(item),
    adicionais: (menu?.adicionais ?? []).map(item),
  };
}
