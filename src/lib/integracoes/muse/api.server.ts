/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * API do Muse — /api/integrations/muse/v1
 *
 * Uma porta só, com a mesma conferência para todos os caminhos:
 *   chave válida → permissão (escopo) → loja autorizada → recurso desta loja.
 *
 * Toda escrita exige `Idempotency-Key`. Toda resposta é JSON em português e
 * NUNCA devolve chave, senha, token da loja ou endereço interno do site.
 *
 * O contrato completo (OpenAPI) está em `openapi.ts` e é servido em
 * GET /api/integrations/muse/v1/openapi.json.
 */
import { linkDoCardapio, enderecoAtualDoLink } from "@/lib/site/enderecoDaLoja";
import {
  autenticar,
  idsAutorizados,
  lojaAutorizada,
  COLUNAS_DA_LOJA,
  type ChaveAutenticada,
} from "./autenticacao.server";
import type { Escopo } from "./escopos";
import { ROTULO_DO_ESCOPO } from "./escopos";
import {
  concluirOperacao,
  iniciarOperacao,
  registrarLeitura,
  resumoDoPedido,
} from "./operacoes.server";
import { conferirCardapio, chaveDoNome, MODELO_DE_CARDAPIO } from "./cardapioMuse";
import { itemParaApi, impressaoDoCatalogo } from "./catalogo";
import {
  LIMITE_DE_ARQUIVAMENTO_SEM_CONFIRMACAO,
  planejar,
  type PedidoDeAlteracao,
} from "./alteracoes";
import { aplicarPlano, atualizarComVersao, lerCatalogo, marcarConflitos } from "./aplicar.server";
import {
  aplicarImportacao,
  planejarImportacao,
  resumirLinhas,
  type ModoDeImportacao,
} from "./importacao.server";
import {
  enfileirar,
  processarFila,
  verificarNoSite,
  type ResultadoDaFila,
} from "./sincronizacao.server";
import {
  PREVIA_DIAS_PADRAO,
  colunasDaLoja,
  conferirDadosDaLoja,
  conviteAtual,
  criarConvite,
  demoDaChave,
  demoParaApi,
  linkDaPrevia,
  linkDoConvite,
  materializarDemo,
  novaPrevia,
} from "./demonstracoes.server";
import { tokenAleatorio } from "./chave";
import { ErroDeBanco, ou, sha256Hex, jsonCanonico, type Db } from "./db";
import { OPENAPI_MUSE } from "./openapi";
import {
  LAYOUT_PADRAO,
  diferencasDoLayout,
  layoutsIguais,
  lerLayoutDoCard,
  settingsParaPublicar,
  validarLayoutDoCard,
  type EstadoDaPublicacao,
  type LayoutDoCard,
} from "@/lib/site/layoutDoCard";
import {
  capaParaApi,
  conferirArquivo,
  FORMATOS,
  LIMITE_VIDEO_BYTES,
  LISTA_DE_FORMATOS,
  caminhoDaMidia,
  nomeDaMidia,
  publico,
} from "./capa";
import {
  armazemDoSupabase,
  gravarMidia,
  prepararMidia,
  resumoDosBytes,
  type ArmazemDeMidia,
  type ErroDeCampo,
  type MidiaPreparada,
} from "./capa.server";
import {
  configuracoesNovas,
  conferirFormaNoSite,
  formaParaApi,
  modelosParaApi,
  planejarForma,
} from "./formaDePedido";
import { catalogoDasLinhas } from "@/lib/site/formaDePedido";

export const PREFIXO_DA_API = "/api/integrations/muse/v1";
const MAX_CORPO = 512 * 1024;
const CONFIRMACAO_MINUTOS = 30;

export type Dependencias = {
  db: Db;
  /** Endereço público do painel (para links de prévia e convite). */
  baseUrl: string;
  agora?: () => Date;
  /** Armazém dos arquivos da capa. Padrão: a gaveta do Supabase do painel. */
  armazem?: ArmazemDeMidia;
  /** Quem baixa arquivos de um endereço (capa por URL). Padrão: fetch. */
  baixar?: typeof fetch;
};

const CABECALHOS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
};

function resposta(status: number, corpo: unknown, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(corpo), { status, headers: { ...CABECALHOS, ...extra } });
}

function falha(status: number, codigo: string, mensagem: string, detalhes?: unknown): Response {
  return resposta(status, {
    ok: false,
    erro: { codigo, mensagem, ...(detalhes !== undefined ? { detalhes } : {}) },
  });
}

type Contexto = {
  deps: Dependencias;
  chave: ChaveAutenticada;
  params: Record<string, string>;
  url: URL;
  corpo: any;
  /** Arquivo enviado (só nas rotas que recebem arquivo). */
  arquivo: { bytes: Uint8Array; tipoConteudo: string } | null;
  operacaoId: string | null;
  agora: Date;
};

type Saida = {
  status: number;
  corpo: any;
  estadoDaOperacao?: "succeeded" | "failed" | "rejected" | "sync_pending";
  lojaId?: string | null;
  draftId?: string | null;
  confirmationHash?: string | null;
};

type Rota = {
  metodo: "GET" | "POST" | "PATCH";
  padrao: string;
  operationId: string;
  escopo: Escopo | Escopo[] | null;
  escrita: boolean;
  /** Parâmetro de caminho que identifica a loja (autorização antes do handler). */
  loja?: string;
  /** Recebe o arquivo cru (vídeo/imagem) em vez de JSON. */
  corpoBinario?: boolean;
  handler: (ctx: Contexto, loja: any) => Promise<Saida>;
};

// ---------------------------------------------------------------------------
// Utilidades de resposta
// ---------------------------------------------------------------------------

/**
 * O layout dos cards como a integração mostra. `configurado: false` = a loja
 * nunca escolheu (o site mostra o cardápio padrão); `valores` traz então o
 * padrão, para o Muse saber de onde parte.
 */
function layoutParaApi(l: any) {
  const s = l.site_settings ?? {};
  const atual = lerLayoutDoCard(s.card_layout);
  const pub = s.card_layout_publicacao as EstadoDaPublicacao | undefined;
  return {
    configurado: !!atual,
    valores: atual ?? LAYOUT_PADRAO,
    rascunho_no_painel: !!lerLayoutDoCard(s.card_layout_rascunho),
    publicacao: pub?.estado ?? null,
    versao: l.updated_at ?? null,
  };
}

function lojaParaApi(l: any) {
  return {
    id: l.id,
    nome: l.name,
    slug: l.slug,
    link_do_cardapio: linkDoCardapio(l.public_url, l.slug),
    situacao: l.status,
    assinatura: l.subscription_status ?? null,
    cardapio_online_conectado: !!l.sync_endpoint,
    cidade: l.city ?? null,
    telefone: l.phone ?? null,
    endereco: l.address ?? null,
    descricao: l.description ?? null,
    tipo_negocio: l.business_type ?? null,
    logo_url: l.logo_url ?? null,
    /** Mantido por compatibilidade: a imagem da capa. O estado completo está em `capa`. */
    capa_url: l.hero_image_url ?? null,
    capa: capaParaApi(l),
    /** Tipo de estabelecimento e forma de pedido (fluxo de montagem por nicho). */
    forma_de_pedido: formaParaApi(l),
    layout: layoutParaApi(l),
    cor_primaria: l.primary_color ?? null,
    cor_secundaria: l.secondary_color ?? null,
    horarios: l.opening_hours ?? null,
    entrega_ativa: l.delivery_enabled ?? null,
    retirada_ativa: l.pickup_enabled ?? null,
    pedido_minimo_centavos:
      typeof l.min_order_value === "number" ? Math.round(l.min_order_value * 100) : null,
    versao: l.updated_at ?? null,
  };
}

function estadoDaPublicacao(
  fila: ResultadoDaFila | null,
  verif: { nivel: string; divergencias: unknown[] } | null,
  publicar: boolean,
) {
  if (!publicar) return "salvo_no_painel";
  if (!fila) return "salvo_no_painel";
  if (fila.estadoDoSite === "sem_site") return "aguardando_ativacao";
  if (fila.pendentes > 0) return "sincronizacao_pendente";
  // A ficha da loja (com a capa) foi enviada: só conta como publicada se o
  // que o site devolveu bate com o painel.
  if (fila.capaNoSite?.divergencias.length) return "sincronizacao_pendente";
  if (fila.layoutNoSite?.divergencias.length) return "sincronizacao_pendente";
  if (!verif || verif.nivel === "nada_a_verificar")
    return fila.processados ? "publicado" : "salvo_no_painel";
  if (verif.nivel === "indisponivel" || verif.divergencias.length) return "sincronizacao_pendente";
  return "publicado";
}

function explicarEstado(estado: string): string {
  switch (estado) {
    case "publicado":
      return "Gravado no painel e conferido no cardápio online.";
    case "sincronizacao_pendente":
      return "Gravado no painel; parte ainda não chegou ao cardápio online. Chame POST /stores/{id}/publish para retomar (só o que faltou é reenviado).";
    case "aguardando_ativacao":
      return "Gravado no painel. A loja ainda não tem cardápio online (aguardando ativação da conta/pagamento). Será publicado ao chamar /publish depois da ativação.";
    case "salvo_no_painel":
      return "Gravado no painel. Não foi enviado ao cardápio online (sem permissão de publicar ou publicar=false).";
    case "enviado_sem_conferencia":
      return "Gravado no painel e aceito pelo cardápio online, mas o site não devolveu a ficha para conferir. Confira abrindo o link do cardápio.";
    default:
      return "";
  }
}

async function publicarEVerificar(db: Db, lojaId: string) {
  const fila = await processarFila(db, lojaId);
  const verif = fila.publicados.length ? await verificarNoSite(db, lojaId, fila.publicados) : null;
  return { fila, verif };
}

function relatorioDaFila(fila: ResultadoDaFila | null, verif: any) {
  if (!fila) return null;
  return {
    site: fila.estadoDoSite,
    enviados: fila.processados,
    pendentes: fila.pendentes,
    falhas: fila.falhas,
    // Itens que saíram da fila sem ir ao site (arquivado nunca publicado,
    // produto sem categoria), cada um com o motivo. Não travam a publicação.
    ...(fila.ignorados.length ? { ignorados: fila.ignorados } : {}),
    verificacao: verif ?? { nivel: "nada_a_verificar", divergencias: [], observacoes: [] },
    ...(fila.capaNoSite ? { capa_no_site: fila.capaNoSite } : {}),
    ...(fila.layoutNoSite ? { layout_no_site: fila.layoutNoSite } : {}),
  };
}

function pedePublicar(ctx: Contexto): boolean {
  return ctx.corpo?.publicar !== false;
}

/** Autorização de substituição/remoção em massa, presa à loja e à versão. */
async function hashDeConfirmacao(
  token: string,
  lojaId: string,
  impressao: string,
  pedido: unknown,
) {
  return sha256Hex(`${token}|${lojaId}|${impressao}|${jsonCanonico(pedido)}`);
}

async function confirmacaoValida(ctx: Contexto, lojaId: string, hash: string): Promise<boolean> {
  const desde = new Date(ctx.agora.getTime() - CONFIRMACAO_MINUTOS * 60_000).toISOString();
  const achado = ou<any[]>(
    await ctx.deps.db
      .from("integration_operations")
      .select("id")
      .eq("key_id", ctx.chave.id)
      .eq("pizzeria_id", lojaId)
      .eq("confirmation_hash", hash)
      .gte("created_at", desde)
      .limit(1),
    "confirmacao",
  );
  return !!achado?.length;
}

function semControle(corpo: any) {
  const c = { ...(corpo ?? {}) };
  delete c.dry_run;
  delete c.confirmacao;
  delete c.publicar;
  return c;
}

// ---------------------------------------------------------------------------
// Rotas
// ---------------------------------------------------------------------------

const ROTAS: Rota[] = [
  {
    metodo: "GET",
    padrao: "/ping",
    operationId: "testarConexao",
    escopo: null,
    escrita: false,
    handler: async (ctx) => {
      const ids = ctx.chave.todasAsLojas ? null : await idsAutorizados(ctx.deps.db, ctx.chave);
      return {
        status: 200,
        corpo: {
          ok: true,
          mensagem: "Conexão com o FlyDelivery funcionando. Nenhum dado foi alterado.",
          integracao: "muse",
          chave: { identificador: ctx.chave.keyId, nome: ctx.chave.label },
          permissoes: ctx.chave.escopos.map((e) => ({ escopo: e, descricao: ROTULO_DO_ESCOPO[e] })),
          lojas: ctx.chave.todasAsLojas
            ? { todas: true }
            : { todas: false, quantidade: ids?.length ?? 0 },
          limite_por_minuto: ctx.chave.limitePorMinuto,
          versao_da_api: "v1",
          horario_do_servidor: ctx.agora.toISOString(),
        },
      };
    },
  },
  {
    metodo: "GET",
    padrao: "/modelo-cardapio",
    operationId: "obterModeloDeCardapio",
    escopo: null,
    escrita: false,
    handler: async () => ({
      status: 200,
      corpo: {
        ok: true,
        unidade_monetaria:
          "Todos os campos *_centavos são inteiros em centavos de real: 4990 = R$ 49,90.",
        modelo: MODELO_DE_CARDAPIO,
      },
    }),
  },
  {
    metodo: "GET",
    padrao: "/stores",
    operationId: "buscarLojas",
    escopo: "stores:read",
    escrita: false,
    handler: async (ctx) => {
      const db = ctx.deps.db;
      const busca = (ctx.url.searchParams.get("busca") ?? "").trim();
      const link = (ctx.url.searchParams.get("link") ?? "").trim();
      const id = (ctx.url.searchParams.get("id") ?? "").trim();
      let slug = (ctx.url.searchParams.get("slug") ?? "").trim().toLowerCase();
      if (link) slug = enderecoAtualDoLink(link) ?? "";
      if (!busca && !slug && !id) {
        return {
          status: 400,
          corpo: {
            ok: false,
            erro: { codigo: "criterio_ausente", mensagem: "Informe busca, link, slug ou id." },
          },
        };
      }
      let q = db.from("pizzerias").select(COLUNAS_DA_LOJA).neq("status", "deleted");
      if (!ctx.chave.todasAsLojas) {
        const ids = await idsAutorizados(db, ctx.chave);
        if (!ids.length) return { status: 200, corpo: { ok: true, ambiguo: false, lojas: [] } };
        q = q.in("id", ids);
      }
      if (id) q = q.eq("id", id);
      if (slug) q = q.eq("slug", slug);
      if (busca && ctx.chave.todasAsLojas) q = q.ilike("name", `%${busca.replace(/[%_]/g, "")}%`);
      let lojas = ou<any[]>(await q.limit(200), "buscarLojas") ?? [];
      if (busca) {
        const k = chaveDoNome(busca);
        lojas = lojas.filter(
          (l) => chaveDoNome(l.name).includes(k) || chaveDoNome(l.slug).includes(k),
        );
      }
      lojas = lojas.slice(0, 20);
      return {
        status: 200,
        corpo: {
          ok: true,
          ambiguo: lojas.length > 1,
          ...(lojas.length > 1
            ? { mensagem: "Mais de uma loja encontrada. Confirme qual antes de alterar." }
            : {}),
          lojas: lojas.map(lojaParaApi),
        },
      };
    },
  },
  {
    metodo: "GET",
    padrao: "/stores/:lojaId",
    operationId: "consultarLoja",
    escopo: "stores:read",
    escrita: false,
    loja: "lojaId",
    handler: async (_ctx, loja) => ({
      status: 200,
      corpo: { ok: true, loja: lojaParaApi(loja) },
      lojaId: loja.id,
    }),
  },
  {
    metodo: "PATCH",
    padrao: "/stores/:lojaId",
    operationId: "editarLoja",
    escopo: "stores:write",
    escrita: true,
    loja: "lojaId",
    handler: async (ctx, loja) => {
      const { dados, erros } = conferirDadosDaLoja(ctx.corpo?.loja, true);
      if (!dados)
        return {
          status: 422,
          corpo: {
            ok: false,
            erro: { codigo: "dados_invalidos", mensagem: "Corrija os campos.", detalhes: erros },
          },
          estadoDaOperacao: "rejected",
          lojaId: loja.id,
        };
      const colunas = colunasDaLoja(dados);
      if (!Object.keys(colunas).length)
        return {
          status: 422,
          corpo: {
            ok: false,
            erro: { codigo: "nada_a_alterar", mensagem: "Nenhum campo enviado." },
          },
          estadoDaOperacao: "rejected",
          lojaId: loja.id,
        };
      const versao = ctx.corpo?.versao_esperada ?? loja.updated_at ?? null;
      if (ctx.corpo?.versao_esperada && ctx.corpo.versao_esperada !== loja.updated_at) {
        return {
          status: 409,
          corpo: {
            ok: false,
            erro: {
              codigo: "conflito",
              mensagem: "A loja foi alterada depois da leitura. Leia de novo antes de mudar.",
            },
          },
          estadoDaOperacao: "rejected",
          lojaId: loja.id,
        };
      }
      const diferencas = Object.entries(colunas)
        .filter(([c, v]) => JSON.stringify(loja[c] ?? null) !== JSON.stringify(v))
        .map(([c, v]) => ({ campo: c, antes: loja[c] ?? null, depois: v }));
      if (ctx.corpo?.dry_run === true) {
        return {
          status: 200,
          corpo: { ok: true, estado: "simulacao", diferencas },
          estadoDaOperacao: "succeeded",
          lojaId: loja.id,
        };
      }
      if (!diferencas.length)
        return {
          status: 200,
          corpo: { ok: true, estado: "sem_alteracoes", diferencas: [] },
          estadoDaOperacao: "succeeded",
          lojaId: loja.id,
        };
      let q = ctx.deps.db.from("pizzerias").update(colunas).eq("id", loja.id);
      q = versao ? q.eq("updated_at", versao) : q;
      const linhas = ou<any[]>(await q.select("id"), "editarLoja");
      if (!linhas?.length) {
        return {
          status: 409,
          corpo: {
            ok: false,
            erro: {
              codigo: "conflito",
              mensagem: "A loja foi alterada no painel durante a gravação. Nada foi sobrescrito.",
            },
          },
          estadoDaOperacao: "rejected",
          lojaId: loja.id,
        };
      }
      await enfileirar(ctx.deps.db, loja.id, ctx.operacaoId, [
        { entity: "restaurant", entity_id: loja.id, action: "update" },
      ]);
      const publicar = pedePublicar(ctx) && ctx.chave.escopos.includes("menu:publish");
      const fila = publicar ? await processarFila(ctx.deps.db, loja.id) : null;
      const estado = publicar
        ? fila!.estadoDoSite === "sem_site"
          ? "aguardando_ativacao"
          : fila!.pendentes
            ? "sincronizacao_pendente"
            : "publicado"
        : "salvo_no_painel";
      return {
        status: 200,
        corpo: {
          ok: true,
          estado,
          explicacao: explicarEstado(estado),
          diferencas,
          publicacao: relatorioDaFila(fila, null),
        },
        estadoDaOperacao: estado === "sincronizacao_pendente" ? "sync_pending" : "succeeded",
        lojaId: loja.id,
      };
    },
  },
  {
    metodo: "POST",
    padrao: "/stores/:lojaId/hero/media",
    operationId: "enviarMidiaDaCapa",
    escopo: "stores:write",
    escrita: true,
    loja: "lojaId",
    corpoBinario: true,
    handler: async (ctx, loja) => {
      const { bytes, tipoConteudo } = ctx.arquivo!;
      const conf = conferirArquivo(bytes);
      const recusar = (codigo: string, mensagem: string): Saida => ({
        status: 422,
        corpo: {
          ok: false,
          erro: {
            codigo,
            mensagem,
            detalhes: [{ campo: "arquivo", codigo, mensagem }],
          },
        },
        estadoDaOperacao: "rejected",
        lojaId: loja.id,
      });
      if (!conf.ok) return recusar(conf.codigo, conf.mensagem);
      if (conf.tipoConteudo !== tipoConteudo)
        return recusar(
          "tipo_divergente",
          `O cabeçalho diz ${tipoConteudo}, mas o arquivo é ${conf.tipoConteudo}. Nada foi gravado.`,
        );
      const armazem = ctx.deps.armazem ?? armazemDoSupabase(ctx.deps.db);
      const midiaId = nomeDaMidia(await resumoDosBytes(bytes), conf.extensao);
      const caminho = caminhoDaMidia(loja.id, midiaId);
      const jaExistia = !!(await armazem.endereco(caminho));
      if (!jaExistia) await armazem.guardar(caminho, bytes, conf.tipoConteudo);
      return {
        status: 201,
        corpo: {
          ok: true,
          estado: "arquivo_guardado",
          explicacao:
            "Arquivo guardado para esta loja. A capa ainda NÃO mudou: chame definirHero com este midia_id.",
          midia: {
            midia_id: midiaId,
            tipo: conf.tipo,
            tipo_conteudo: conf.tipoConteudo,
            bytes: conf.bytes,
            duracao_segundos: conf.duracaoSegundos,
            duracao_conferida: conf.duracaoSegundos !== null,
            ja_existia: jaExistia,
          },
        },
        lojaId: loja.id,
      };
    },
  },
  {
    metodo: "PATCH",
    padrao: "/stores/:lojaId/hero",
    operationId: "definirHero",
    escopo: "stores:write",
    escrita: true,
    loja: "lojaId",
    handler: async (ctx, loja) => {
      const c = ctx.corpo ?? {};
      const erros: ErroDeCampo[] = [];
      const permitidos = new Set([
        "tipo",
        "video",
        "imagem",
        "versao_esperada",
        "dry_run",
        "publicar",
        "loja_id",
      ]);
      for (const k of Object.keys(c))
        if (!permitidos.has(k))
          erros.push({ campo: k, codigo: "campo_desconhecido", mensagem: "Campo não aceito." });
      const tipo = c.tipo;
      if (!["video", "imagem", "nenhum"].includes(tipo))
        erros.push({
          campo: "tipo",
          codigo: "obrigatorio",
          mensagem: 'Informe "video", "imagem" ou "nenhum".',
        });
      if (tipo === "nenhum") {
        if (c.video !== undefined || c.imagem !== undefined)
          erros.push({
            campo: c.video !== undefined ? "video" : "imagem",
            codigo: "nao_combina",
            mensagem: 'Com tipo "nenhum" a capa é removida; não envie arquivo.',
          });
      }
      if (tipo === "imagem" && c.video !== undefined)
        erros.push({
          campo: "video",
          codigo: "nao_combina",
          mensagem: 'Com tipo "imagem" não envie vídeo. Para vídeo, use tipo "video".',
        });
      if (tipo === "imagem" && c.imagem === null)
        erros.push({
          campo: "imagem",
          codigo: "obrigatorio",
          mensagem: 'Para remover a capa use tipo "nenhum".',
        });
      if (tipo === "video" && c.video === undefined && !loja.hero_video_url)
        erros.push({
          campo: "video",
          codigo: "obrigatorio",
          mensagem: "A loja ainda não tem vídeo de capa: envie `video` com `midia_id` ou `url`.",
        });
      if (tipo === "video" && c.video === null)
        erros.push({
          campo: "video",
          codigo: "obrigatorio",
          mensagem: 'Para tirar o vídeo use tipo "imagem" ou "nenhum".',
        });
      if (tipo === "imagem" && c.imagem === undefined && !loja.hero_image_url)
        erros.push({
          campo: "imagem",
          codigo: "obrigatorio",
          mensagem: "A loja ainda não tem imagem de capa: envie `imagem` com `midia_id` ou `url`.",
        });

      const rejeitar = (lista: ErroDeCampo[]): Saida => ({
        status: 422,
        corpo: {
          ok: false,
          erro: {
            codigo: "dados_invalidos",
            mensagem: "Corrija os campos. Nada foi gravado.",
            detalhes: lista,
          },
        },
        estadoDaOperacao: "rejected",
        lojaId: loja.id,
      });
      if (erros.length) return rejeitar(erros);

      if (ctx.corpo?.versao_esperada && ctx.corpo.versao_esperada !== loja.updated_at) {
        return {
          status: 409,
          corpo: {
            ok: false,
            erro: {
              codigo: "conflito",
              mensagem: "A loja foi alterada depois da leitura. Leia de novo antes de mudar.",
            },
          },
          estadoDaOperacao: "rejected",
          lojaId: loja.id,
        };
      }

      // 1) Conferir TODOS os arquivos antes de gravar qualquer coisa.
      const armazem = ctx.deps.armazem ?? armazemDoSupabase(ctx.deps.db);
      const baixar = ctx.deps.baixar ?? fetch;
      const preparadas: Partial<Record<"video" | "imagem", MidiaPreparada>> = {};
      for (const campo of ["video", "imagem"] as const) {
        if (c[campo] === undefined || c[campo] === null) continue;
        const r = await prepararMidia(campo, c[campo], loja.id, armazem, baixar);
        if (r.ok) preparadas[campo] = r.midia;
        else erros.push(r.erro);
      }
      if (erros.length) return rejeitar(erros);

      const simular = ctx.corpo?.dry_run === true;
      const descrever = (m: MidiaPreparada) =>
        m.endereco
          ? publico(m.endereco)
          : `(arquivo novo: ${m.midiaId}${m.tamanho ? `, ${(m.tamanho / 1048576).toFixed(1).replace(".", ",")} MB` : ""})`;

      // 2) Montar o "depois" — igual ao que a aba Capa do painel grava.
      const novo = (campo: "video" | "imagem", url: string | null) =>
        url ?? (preparadas[campo] ? descrever(preparadas[campo]!) : null);
      const enderecos: Record<"video" | "imagem", string | null> = { video: null, imagem: null };
      if (!simular) {
        // 3) Guardar os arquivos (só agora, com tudo conferido).
        for (const campo of ["video", "imagem"] as const)
          if (preparadas[campo]) enderecos[campo] = await gravarMidia(preparadas[campo]!, armazem);
      }
      const colunas: Record<string, unknown> = {};
      if (tipo === "nenhum") {
        colunas.hero_media_type = "image";
        colunas.hero_image_url = null;
        colunas.hero_video_url = null;
      } else if (tipo === "video") {
        colunas.hero_media_type = "video";
        if (preparadas.video) colunas.hero_video_url = enderecos.video ?? novo("video", null);
        if (preparadas.imagem) colunas.hero_image_url = enderecos.imagem ?? novo("imagem", null);
        else if (c.imagem === null) colunas.hero_image_url = null;
      } else {
        colunas.hero_media_type = "image";
        if (preparadas.imagem) colunas.hero_image_url = enderecos.imagem ?? novo("imagem", null);
      }

      const mostrar = (campo: string, v: unknown) =>
        campo === "hero_media_type" || typeof v !== "string" || v.startsWith("(")
          ? (v ?? null)
          : publico(v);
      const diferencas = Object.entries(colunas)
        .filter(([k, v]) => (loja[k] ?? null) !== (v ?? null))
        .map(([k, v]) => ({ campo: k, antes: mostrar(k, loja[k] ?? null), depois: mostrar(k, v) }));
      const avisos: string[] = [];
      if (capaParaApi(loja).programacao_ativa)
        avisos.push(
          "Esta loja tem capas programadas por horário. A capa definida aqui é a PADRÃO: aparece fora dos horários programados.",
        );
      if (tipo === "video" && !colunas.hero_image_url && !loja.hero_image_url)
        avisos.push(
          "Sem imagem de capa, o topo fica vazio enquanto o vídeo carrega (ou se o celular bloquear o vídeo). Envie também `imagem`.",
        );
      for (const m of Object.values(preparadas))
        if (m?.tipo === "video" && m.origem === "url" && m.duracaoSegundos == null)
          avisos.push(
            "A duração do vídeo não pôde ser lida no arquivo (WEBM); confira se é curto.",
          );

      if (simular) {
        return {
          status: 200,
          corpo: {
            ok: true,
            estado: "simulacao",
            explicacao: "Nada foi gravado. Repita sem dry_run para aplicar.",
            diferencas,
            avisos,
            versao: loja.updated_at ?? null,
          },
          estadoDaOperacao: "succeeded",
          lojaId: loja.id,
        };
      }
      if (!diferencas.length)
        return {
          status: 200,
          corpo: {
            ok: true,
            estado: "sem_alteracoes",
            diferencas: [],
            avisos,
            capa: capaParaApi(loja),
          },
          estadoDaOperacao: "succeeded",
          lojaId: loja.id,
        };

      // 4) Gravar no painel com controle de versão (o mesmo do editarLoja).
      const versao = ctx.corpo?.versao_esperada ?? loja.updated_at ?? null;
      let q = ctx.deps.db.from("pizzerias").update(colunas).eq("id", loja.id);
      q = versao ? q.eq("updated_at", versao) : q;
      const linhas = ou<any[]>(await q.select("*"), "definirHero");
      if (!linhas?.length) {
        return {
          status: 409,
          corpo: {
            ok: false,
            erro: {
              codigo: "conflito",
              mensagem: "A loja foi alterada no painel durante a gravação. Nada foi sobrescrito.",
            },
          },
          estadoDaOperacao: "rejected",
          lojaId: loja.id,
        };
      }
      const gravada = linhas[0];

      // 5) Mandar ao cardápio online pela mesma fila da ficha da loja.
      await enfileirar(ctx.deps.db, loja.id, ctx.operacaoId, [
        { entity: "restaurant", entity_id: loja.id, action: "update" },
      ]);
      const publicar = pedePublicar(ctx) && ctx.chave.escopos.includes("menu:publish");
      const fila = publicar ? await processarFila(ctx.deps.db, loja.id) : null;
      let estado: string;
      if (!publicar) estado = "salvo_no_painel";
      else if (fila!.estadoDoSite === "sem_site") estado = "aguardando_ativacao";
      else if (fila!.pendentes || !fila!.capaNoSite) estado = "sincronizacao_pendente";
      else if (fila!.capaNoSite.nivel !== "completa") estado = "enviado_sem_conferencia";
      else estado = fila!.capaNoSite.divergencias.length ? "sincronizacao_pendente" : "publicado";
      return {
        status: 200,
        corpo: {
          ok: true,
          estado,
          explicacao: explicarEstado(estado),
          diferencas,
          avisos,
          capa: capaParaApi(gravada),
          publicacao: relatorioDaFila(fila, null),
        },
        estadoDaOperacao: estado === "sincronizacao_pendente" ? "sync_pending" : "succeeded",
        lojaId: loja.id,
      };
    },
  },
  {
    metodo: "PATCH",
    padrao: "/stores/:lojaId/layout",
    operationId: "definirLayout",
    escopo: "stores:write",
    escrita: true,
    loja: "lojaId",
    handler: async (ctx, loja) => {
      const c = ctx.corpo ?? {};
      const erros: ErroDeCampo[] = [];
      const permitidos = new Set(["layout", "versao_esperada", "dry_run", "publicar", "loja_id"]);
      for (const k of Object.keys(c))
        if (!permitidos.has(k))
          erros.push({ campo: k, codigo: "campo_desconhecido", mensagem: "Campo não aceito." });

      const atual = lerLayoutDoCard(loja.site_settings?.card_layout);
      let novo: LayoutDoCard | null = null;
      if (!("layout" in c))
        erros.push({
          campo: "layout",
          codigo: "obrigatorio",
          mensagem: "Envie `layout` com os campos a mudar, ou null para voltar ao padrão.",
        });
      else if (c.layout !== null) {
        const v = validarLayoutDoCard(c.layout, atual ?? LAYOUT_PADRAO);
        if (v.ok) novo = v.layout;
        else
          erros.push(
            ...v.erros.map((e) => ({
              ...e,
              campo: e.campo === "layout" ? "layout" : `layout.${e.campo}`,
            })),
          );
      }
      if (erros.length)
        return {
          status: 422,
          corpo: {
            ok: false,
            erro: {
              codigo: "dados_invalidos",
              mensagem: "Corrija os campos. Nada foi gravado.",
              detalhes: erros,
            },
          },
          estadoDaOperacao: "rejected",
          lojaId: loja.id,
        };

      const conflito = (mensagem: string): Saida => ({
        status: 409,
        corpo: { ok: false, erro: { codigo: "conflito", mensagem } },
        estadoDaOperacao: "rejected",
        lojaId: loja.id,
      });
      if (c.versao_esperada && c.versao_esperada !== loja.updated_at)
        return conflito("A loja foi alterada depois da leitura. Leia de novo antes de mudar.");

      const diferencas = layoutsIguais(atual, novo) ? [] : diferencasDoLayout(atual, novo);
      const avisos: string[] = [];
      if (novo && novo.colunas_celular >= 3)
        avisos.push(
          "Com 3 ou 4 produtos por linha no celular a descrição não aparece e o nome usa até 3 linhas.",
        );
      if (novo?.mostrar_indisponivel)
        avisos.push(
          "Produtos com a chave desligada (pausados ou arquivados) passam a aparecer apagados, com o selo Indisponível.",
        );

      if (c.dry_run === true)
        return {
          status: 200,
          corpo: {
            ok: true,
            estado: "simulacao",
            explicacao: "Nada foi gravado. Repita sem dry_run para aplicar.",
            antes: { configurado: !!atual, valores: atual ?? LAYOUT_PADRAO },
            depois: { configurado: !!novo, valores: novo ?? LAYOUT_PADRAO },
            diferencas,
            avisos,
            versao: loja.updated_at ?? null,
          },
          estadoDaOperacao: "succeeded",
          lojaId: loja.id,
        };
      if (!diferencas.length)
        return {
          status: 200,
          corpo: {
            ok: true,
            estado: "sem_alteracoes",
            diferencas: [],
            avisos,
            layout: layoutParaApi(loja),
          },
          estadoDaOperacao: "succeeded",
          lojaId: loja.id,
        };

      // Grava como o botão "Publicar" do painel: layout publicado, rascunho
      // do lojista descartado (a integração decidiu por ele), publicação
      // pendente até o site confirmar. Com controle de versão.
      const settings = settingsParaPublicar(loja.site_settings, novo, new Date().toISOString());
      const versao = c.versao_esperada ?? loja.updated_at ?? null;
      let q = ctx.deps.db.from("pizzerias").update({ site_settings: settings }).eq("id", loja.id);
      q = versao ? q.eq("updated_at", versao) : q;
      const linhas = ou<any[]>(await q.select("*"), "definirLayout");
      if (!linhas?.length)
        return conflito("A loja foi alterada no painel durante a gravação. Nada foi sobrescrito.");
      let gravada = linhas[0];

      await enfileirar(ctx.deps.db, loja.id, ctx.operacaoId, [
        { entity: "restaurant", entity_id: loja.id, action: "update" },
      ]);
      const publicar = pedePublicar(ctx) && ctx.chave.escopos.includes("menu:publish");
      const fila = publicar ? await processarFila(ctx.deps.db, loja.id) : null;
      let estado: string;
      if (!publicar) estado = "salvo_no_painel";
      else if (fila!.estadoDoSite === "sem_site") estado = "aguardando_ativacao";
      else if (fila!.pendentes || !fila!.layoutNoSite) estado = "sincronizacao_pendente";
      else if (fila!.layoutNoSite.nivel !== "completa") estado = "enviado_sem_conferencia";
      else estado = fila!.layoutNoSite.divergencias.length ? "sincronizacao_pendente" : "publicado";

      // A fila já fechou a marca "pendente" quando o site confirmou; relê.
      const relida = ou<any>(
        await ctx.deps.db.from("pizzerias").select("*").eq("id", loja.id).maybeSingle(),
        "definirLayout",
      );
      if (relida) gravada = relida;
      return {
        status: 200,
        corpo: {
          ok: true,
          estado,
          explicacao: explicarEstado(estado),
          diferencas,
          avisos,
          layout: layoutParaApi(gravada),
          publicacao: relatorioDaFila(fila, null),
        },
        estadoDaOperacao: estado === "sincronizacao_pendente" ? "sync_pending" : "succeeded",
        lojaId: loja.id,
      };
    },
  },
  {
    metodo: "GET",
    padrao: "/order-flow/models",
    operationId: "listarFormasDePedido",
    escopo: "stores:read",
    escrita: false,
    handler: async () => ({
      status: 200,
      corpo: { ok: true, modelos: modelosParaApi() },
    }),
  },
  {
    metodo: "PATCH",
    padrao: "/stores/:lojaId/order-flow",
    operationId: "definirFormaDePedido",
    escopo: "stores:write",
    escrita: true,
    loja: "lojaId",
    handler: async (ctx, loja) => {
      const rejeitar = (lista: ErroDeCampo[]): Saida => ({
        status: 422,
        corpo: {
          ok: false,
          erro: {
            codigo: "dados_invalidos",
            mensagem: "Corrija os campos. Nada foi gravado.",
            detalhes: lista,
          },
        },
        estadoDaOperacao: "rejected",
        lojaId: loja.id,
      });
      const conflito = (mensagem: string): Saida => ({
        status: 409,
        corpo: { ok: false, erro: { codigo: "conflito", mensagem } },
        estadoDaOperacao: "rejected",
        lojaId: loja.id,
      });
      if (ctx.corpo?.versao_esperada && ctx.corpo.versao_esperada !== loja.updated_at)
        return conflito("A loja foi alterada depois da leitura. Leia de novo antes de mudar.");

      // 1) Ler o cardápio desta loja e conferir TUDO antes de gravar.
      const q = (t: string) => ctx.deps.db.from(t).select("*").eq("pizzeria_id", loja.id);
      const [cats, prods, tams, extras] = await Promise.all([
        q("menu_categories"),
        q("menu_products"),
        q("pizzeria_pizza_sizes"),
        q("menu_extras"),
      ]);
      const catalogo = catalogoDasLinhas({
        categorias: ou<any[]>(cats, "formaDePedido") ?? [],
        produtos: ou<any[]>(prods, "formaDePedido") ?? [],
        tamanhos: ou<any[]>(tams, "formaDePedido") ?? [],
        complementos: ou<any[]>(extras, "formaDePedido") ?? [],
      });
      const r = planejarForma(loja, catalogo, ctx.corpo, ctx.agora);
      if (!r.ok) return rejeitar(r.erros);
      const { plano } = r;
      const simular = ctx.corpo?.dry_run === true;
      const versao = loja.updated_at ?? "";
      const pedido = semControle(ctx.corpo);
      delete (pedido as any).versao_esperada;

      // 2) Trocar o nicho (ou o fluxo de uma categoria) exige a simulação
      //    antes: o dry_run devolve um token que vale 30 min, para ESTA loja,
      //    ESTA versão e ESTE pedido. É o "vi a prévia e confirmo" do painel.
      let confirmacao: any = null;
      let confirmationHash: string | null = null;
      if (simular && plano.mudaFluxo) {
        const token = tokenAleatorio();
        confirmationHash = await hashDeConfirmacao(token, loja.id, versao, pedido);
        confirmacao = {
          token,
          expira_em_minutos: CONFIRMACAO_MINUTOS,
          motivo:
            "Troca a forma de pedido do cardápio. Reenvie o mesmo pedido, sem dry_run, com este token.",
        };
      }
      const base = {
        diferencas: plano.diferencas,
        impacto: plano.impacto,
        avisos: plano.avisos,
      };
      if (simular)
        return {
          status: 200,
          corpo: {
            ok: true,
            estado: "simulacao",
            explicacao: "Nada foi gravado. Confira o impacto e repita sem dry_run para aplicar.",
            ...base,
            ...(confirmacao ? { confirmacao } : {}),
            versao: loja.updated_at ?? null,
          },
          estadoDaOperacao: "succeeded",
          lojaId: loja.id,
          confirmationHash,
        };
      if (!plano.diferencas.length)
        return {
          status: 200,
          corpo: {
            ok: true,
            estado: "sem_alteracoes",
            ...base,
            forma_de_pedido: formaParaApi(loja),
          },
          estadoDaOperacao: "succeeded",
          lojaId: loja.id,
        };
      if (plano.mudaFluxo) {
        const token = String(ctx.corpo?.confirmacao ?? "");
        const ok =
          token &&
          (await confirmacaoValida(
            ctx,
            loja.id,
            await hashDeConfirmacao(token, loja.id, versao, pedido),
          ));
        if (!ok)
          return {
            status: 409,
            corpo: {
              ok: false,
              estado: "rejeitado",
              gravou: false,
              erro: {
                codigo: "confirmacao_necessaria",
                mensagem: `Trocar a forma de pedido exige ver o impacto antes: faça a simulação (dry_run: true) e reenvie o mesmo pedido com o token "confirmacao" em até ${CONFIRMACAO_MINUTOS} min, sem a loja ter mudado.`,
              },
              ...base,
            },
            estadoDaOperacao: "rejected",
            lojaId: loja.id,
          };
      }

      // 3) Gravar com controle de versão (o mesmo do editarLoja/definirHero).
      let upd = ctx.deps.db
        .from("pizzerias")
        .update({ site_settings: configuracoesNovas(loja, plano) })
        .eq("id", loja.id);
      upd = loja.updated_at ? upd.eq("updated_at", loja.updated_at) : upd;
      const linhas = ou<any[]>(await upd.select("*"), "definirFormaDePedido");
      if (!linhas?.length)
        return conflito("A loja foi alterada no painel durante a gravação. Nada foi sobrescrito.");
      const gravada = linhas[0];

      // 4) Mandar ao cardápio online pela mesma ficha da loja e conferir.
      await enfileirar(ctx.deps.db, loja.id, ctx.operacaoId, [
        { entity: "restaurant", entity_id: loja.id, action: "update" },
      ]);
      const publicar = pedePublicar(ctx) && ctx.chave.escopos.includes("menu:publish");
      const fila = publicar ? await processarFila(ctx.deps.db, loja.id) : null;
      const noSite =
        fila && fila.fichaNoSite !== undefined
          ? conferirFormaNoSite(gravada, fila.fichaNoSite, fila.mapaDoSite)
          : null;
      let estado: string;
      if (!publicar) estado = "salvo_no_painel";
      else if (fila!.estadoDoSite === "sem_site") estado = "aguardando_ativacao";
      else if (fila!.pendentes || !noSite) estado = "sincronizacao_pendente";
      else if (noSite.nivel !== "completa") estado = "enviado_sem_conferencia";
      else estado = noSite.divergencias.length ? "sincronizacao_pendente" : "publicado";
      return {
        status: 200,
        corpo: {
          ok: true,
          estado,
          explicacao: explicarEstado(estado),
          ...base,
          forma_de_pedido: formaParaApi(gravada),
          publicacao: fila ? { ...relatorioDaFila(fila, null), forma_no_site: noSite } : null,
        },
        estadoDaOperacao: estado === "sincronizacao_pendente" ? "sync_pending" : "succeeded",
        lojaId: loja.id,
      };
    },
  },
  {
    metodo: "GET",
    padrao: "/stores/:lojaId/catalog",
    operationId: "consultarCardapio",
    escopo: "menu:read",
    escrita: false,
    loja: "lojaId",
    handler: async (ctx, loja) => {
      const cat = await lerCatalogo(ctx.deps.db, loja.id);
      const tamanhos = cat.itens.filter((i) => i.tipo === "tamanho");
      const por = (t: string) =>
        cat.itens.filter((i) => i.tipo === t).map((i) => itemParaApi(i, tamanhos));
      return {
        status: 200,
        corpo: {
          ok: true,
          loja: {
            id: loja.id,
            nome: loja.name,
            link_do_cardapio: linkDoCardapio(loja.public_url, loja.slug),
          },
          versao_do_cardapio: await impressaoDoCatalogo(cat),
          unidade_monetaria: "centavos",
          tamanhos: por("tamanho"),
          categorias: por("categoria"),
          produtos: por("produto"),
          bebidas: por("bebida"),
          bordas: por("borda"),
          adicionais: por("adicional"),
          combos: por("combo"),
        },
        lojaId: loja.id,
      };
    },
  },
  {
    metodo: "POST",
    padrao: "/stores/:lojaId/catalog/changes",
    operationId: "alterarCardapio",
    escopo: "menu:write",
    escrita: true,
    loja: "lojaId",
    handler: async (ctx, loja) => {
      const db = ctx.deps.db;
      const pedidos = ctx.corpo?.alteracoes;
      if (!Array.isArray(pedidos) || !pedidos.length || pedidos.length > 200) {
        return {
          status: 422,
          corpo: {
            ok: false,
            erro: {
              codigo: "alteracoes_invalidas",
              mensagem: 'Envie "alteracoes": lista de 1 a 200 pedidos.',
            },
          },
          estadoDaOperacao: "rejected",
          lojaId: loja.id,
        };
      }
      const cat = await lerCatalogo(db, loja.id);
      const plano = planejar(cat, pedidos as PedidoDeAlteracao[]);
      const simular = ctx.corpo?.dry_run === true;
      const parcial = ctx.corpo?.aplicar_parcial === true;
      const impressao = await impressaoDoCatalogo(cat);

      let confirmacao: any = null;
      let confirmationHash: string | null = null;
      const exigeConfirmacao = plano.arquivamentos > LIMITE_DE_ARQUIVAMENTO_SEM_CONFIRMACAO;
      if (simular && exigeConfirmacao) {
        const token = tokenAleatorio();
        confirmationHash = await hashDeConfirmacao(
          token,
          loja.id,
          impressao,
          semControle(ctx.corpo),
        );
        confirmacao = {
          token,
          expira_em_minutos: CONFIRMACAO_MINUTOS,
          motivo: `Arquiva ${plano.arquivamentos} itens de uma vez.`,
        };
      }
      const base = {
        resultados: plano.resultados,
        resumo: {
          ok: plano.resultados.filter((r) => r.status === "ok").length,
          sem_mudanca: plano.resultados.filter((r) => r.status === "sem_mudanca").length,
          com_erro: plano.resultados.filter((r) => r.status === "erro" || r.status === "conflito")
            .length,
        },
        versao_do_cardapio: impressao,
      };
      if (simular) {
        return {
          status: 200,
          corpo: {
            ok: !plano.temErro,
            estado: "simulacao",
            gravou: false,
            ...base,
            ...(confirmacao ? { confirmacao } : {}),
          },
          estadoDaOperacao: "succeeded",
          lojaId: loja.id,
          confirmationHash,
        };
      }
      if (plano.temErro && !parcial) {
        return {
          status: 422,
          corpo: {
            ok: false,
            estado: "rejeitado",
            gravou: false,
            erro: {
              codigo: "alteracoes_com_erro",
              mensagem:
                "Nada foi gravado: há pedidos com erro ou ambíguos. Corrija ou envie aplicar_parcial: true.",
            },
            ...base,
          },
          estadoDaOperacao: "rejected",
          lojaId: loja.id,
        };
      }
      if (exigeConfirmacao) {
        const token = String(ctx.corpo?.confirmacao ?? "");
        const ok =
          token &&
          (await confirmacaoValida(
            ctx,
            loja.id,
            await hashDeConfirmacao(token, loja.id, impressao, semControle(ctx.corpo)),
          ));
        if (!ok) {
          return {
            status: 409,
            corpo: {
              ok: false,
              estado: "rejeitado",
              gravou: false,
              erro: {
                codigo: "confirmacao_necessaria",
                mensagem: `Arquivar ${plano.arquivamentos} itens exige autorização: faça a simulação (dry_run) e reenvie com o token "confirmacao" em até ${CONFIRMACAO_MINUTOS} min, sem o cardápio ter mudado.`,
              },
            },
            estadoDaOperacao: "rejected",
            lojaId: loja.id,
          };
        }
      }
      if (!plano.gravacoes.length) {
        return {
          status: 200,
          corpo: { ok: !plano.temErro, estado: "sem_alteracoes", gravou: false, ...base },
          estadoDaOperacao: "succeeded",
          lojaId: loja.id,
        };
      }
      const ap = await aplicarPlano(db, loja.id, plano, cat, ctx.operacaoId);
      marcarConflitos(plano.resultados, ap);
      const publicar = pedePublicar(ctx) && ctx.chave.escopos.includes("menu:publish");
      const { fila, verif } = publicar
        ? await publicarEVerificar(db, loja.id)
        : { fila: null, verif: null };
      const estado = estadoDaPublicacao(fila, verif, publicar);
      return {
        status: 200,
        corpo: {
          ok: !ap.conflitos.length && !ap.falhas.length && !plano.temErro,
          estado,
          explicacao: explicarEstado(estado),
          gravou: true,
          criados: ap.criados,
          alterados: ap.alterados,
          conflitos: ap.conflitos,
          falhas: ap.falhas,
          ...base,
          resumo: {
            ...base.resumo,
            com_erro: plano.resultados.filter((r) => r.status === "erro" || r.status === "conflito")
              .length,
          },
          publicacao: relatorioDaFila(fila, verif),
          link_do_cardapio: linkDoCardapio(loja.public_url, loja.slug),
        },
        estadoDaOperacao: estado === "sincronizacao_pendente" ? "sync_pending" : "succeeded",
        lojaId: loja.id,
      };
    },
  },
  {
    metodo: "POST",
    padrao: "/stores/:lojaId/catalog/import",
    operationId: "importarCardapio",
    escopo: "menu:import",
    escrita: true,
    loja: "lojaId",
    handler: async (ctx, loja) => {
      const db = ctx.deps.db;
      const modo: ModoDeImportacao = ctx.corpo?.modo === "substituir" ? "substituir" : "mesclar";
      if (ctx.corpo?.modo !== undefined && !["mesclar", "substituir"].includes(ctx.corpo.modo)) {
        return {
          status: 422,
          corpo: {
            ok: false,
            erro: {
              codigo: "modo_invalido",
              mensagem: 'modo: "mesclar" (padrão) ou "substituir".',
            },
          },
          estadoDaOperacao: "rejected",
          lojaId: loja.id,
        };
      }
      const conf = conferirCardapio(ctx.corpo?.cardapio);
      const parcial = ctx.corpo?.aplicar_parcial === true;
      if (!conf.ok && (!parcial || modo === "substituir")) {
        return {
          status: 422,
          corpo: {
            ok: false,
            estado: "rejeitado",
            gravou: false,
            erro: {
              codigo: "cardapio_com_erro",
              mensagem:
                "Nada foi gravado. Corrija os itens listados (ou use aplicar_parcial: true no modo mesclar).",
            },
            erros: conf.erros,
            avisos: conf.avisos,
          },
          estadoDaOperacao: "rejected",
          lojaId: loja.id,
        };
      }
      const cat = await lerCatalogo(db, loja.id);
      const impressao = await impressaoDoCatalogo(cat);
      const plano = planejarImportacao(cat, conf.cardapio, modo);
      const simular = ctx.corpo?.dry_run === true;
      const exige =
        modo === "substituir" || plano.arquivamentos > LIMITE_DE_ARQUIVAMENTO_SEM_CONFIRMACAO;
      if (simular) {
        let confirmacao: any = null;
        let confirmationHash: string | null = null;
        if (exige) {
          const token = tokenAleatorio();
          confirmationHash = await hashDeConfirmacao(
            token,
            loja.id,
            impressao,
            semControle(ctx.corpo),
          );
          confirmacao = {
            token,
            expira_em_minutos: CONFIRMACAO_MINUTOS,
            motivo:
              modo === "substituir"
                ? `Substituição integral: arquiva ${plano.arquivamentos} itens que não estão no arquivo.`
                : "Remoção em massa.",
          };
        }
        return {
          status: 200,
          corpo: {
            ok: conf.ok,
            estado: "simulacao",
            gravou: false,
            modo,
            resumo: resumirLinhas(plano.linhas),
            itens: plano.linhas,
            erros: conf.erros,
            avisos: conf.avisos,
            versao_do_cardapio: impressao,
            ...(confirmacao ? { confirmacao } : {}),
          },
          estadoDaOperacao: "succeeded",
          lojaId: loja.id,
          confirmationHash,
        };
      }
      if (exige) {
        const token = String(ctx.corpo?.confirmacao ?? "");
        const ok =
          token &&
          (await confirmacaoValida(
            ctx,
            loja.id,
            await hashDeConfirmacao(token, loja.id, impressao, semControle(ctx.corpo)),
          ));
        if (!ok) {
          return {
            status: 409,
            corpo: {
              ok: false,
              estado: "rejeitado",
              gravou: false,
              erro: {
                codigo: "confirmacao_necessaria",
                mensagem: `A substituição integral exige autorização: faça a simulação (dry_run: true) e reenvie o mesmo pedido com "confirmacao" em até ${CONFIRMACAO_MINUTOS} min. Se o cardápio mudar nesse meio-tempo, a autorização deixa de valer.`,
              },
            },
            estadoDaOperacao: "rejected",
            lojaId: loja.id,
          };
        }
      }
      const res = await aplicarImportacao(db, loja.id, plano, ctx.operacaoId);
      const publicar = pedePublicar(ctx) && ctx.chave.escopos.includes("menu:publish");
      const { fila, verif } = publicar
        ? await publicarEVerificar(db, loja.id)
        : { fila: null, verif: null };
      const estado = res.fila.length ? estadoDaPublicacao(fila, verif, publicar) : "sem_alteracoes";
      return {
        status: 200,
        corpo: {
          ok: conf.ok && !res.linhas.some((l) => l.status === "erro" || l.status === "conflito"),
          estado,
          explicacao: explicarEstado(estado),
          gravou: res.fila.length > 0,
          modo,
          resumo: resumirLinhas(res.linhas),
          itens: res.linhas,
          erros: conf.erros,
          avisos: conf.avisos,
          publicacao: relatorioDaFila(fila, verif),
          link_do_cardapio: linkDoCardapio(loja.public_url, loja.slug),
        },
        estadoDaOperacao: estado === "sincronizacao_pendente" ? "sync_pending" : "succeeded",
        lojaId: loja.id,
      };
    },
  },
  {
    metodo: "POST",
    padrao: "/stores/:lojaId/publish",
    operationId: "publicarCardapio",
    escopo: "menu:publish",
    escrita: true,
    loja: "lojaId",
    handler: async (ctx, loja) => {
      const { fila, verif } = await publicarEVerificar(ctx.deps.db, loja.id);
      const estado =
        fila.estadoDoSite === "sem_site"
          ? "aguardando_ativacao"
          : fila.pendentes
            ? "sincronizacao_pendente"
            : fila.processados === 0
              ? "nada_pendente"
              : estadoDaPublicacao(fila, verif, true);
      return {
        status: 200,
        corpo: {
          ok: estado === "publicado" || estado === "nada_pendente",
          estado,
          explicacao: explicarEstado(estado) || "Nada estava pendente para esta loja.",
          publicacao: relatorioDaFila(fila, verif),
          link_do_cardapio: linkDoCardapio(loja.public_url, loja.slug),
        },
        estadoDaOperacao: estado === "sincronizacao_pendente" ? "sync_pending" : "succeeded",
        lojaId: loja.id,
      };
    },
  },
  {
    metodo: "GET",
    padrao: "/stores/:lojaId/sync",
    operationId: "consultarSincronizacao",
    escopo: "menu:read",
    escrita: false,
    loja: "lojaId",
    handler: async (ctx, loja) => {
      const pend = ou<any[]>(
        await ctx.deps.db
          .from("integration_sync_queue")
          .select("entity, entity_id, action, attempts, last_error, created_at")
          .eq("pizzeria_id", loja.id)
          .eq("status", "pending"),
        "sync",
      );
      return {
        status: 200,
        corpo: {
          ok: true,
          cardapio_online_conectado: !!loja.sync_endpoint,
          pendentes: (pend ?? []).map((p) => ({
            entidade: p.entity,
            id: p.entity_id,
            acao: p.action,
            tentativas: p.attempts,
            ultimo_erro: p.last_error,
          })),
        },
        lojaId: loja.id,
      };
    },
  },
  {
    metodo: "POST",
    padrao: "/demos",
    operationId: "criarDemonstracao",
    escopo: "accounts:create",
    escrita: true,
    handler: async (ctx) => {
      const db = ctx.deps.db;
      const ref = ctx.corpo?.ref ?? null;
      if (ref !== null && (typeof ref !== "string" || !/^[a-z0-9][a-z0-9._-]{0,79}$/.test(ref))) {
        return {
          status: 422,
          corpo: {
            ok: false,
            erro: {
              codigo: "ref_invalida",
              mensagem: "ref: letras minúsculas, números, ponto, traço e sublinhado.",
            },
          },
          estadoDaOperacao: "rejected",
        };
      }
      const loja = conferirDadosDaLoja(ctx.corpo?.loja);
      const conf = conferirCardapio(ctx.corpo?.cardapio);
      const parcial = ctx.corpo?.aplicar_parcial === true;
      if (!loja.dados || (!conf.ok && !parcial)) {
        return {
          status: 422,
          corpo: {
            ok: false,
            gravou: false,
            erro: {
              codigo: "dados_invalidos",
              mensagem: "Nada foi gravado. Corrija os itens listados.",
            },
            erros: [...loja.erros, ...conf.erros],
            avisos: conf.avisos,
          },
          estadoDaOperacao: "rejected",
        };
      }
      if (ref) {
        const existe = ou<any>(
          await db
            .from("integration_store_drafts")
            .select("id")
            .eq("key_id", ctx.chave.id)
            .eq("external_ref", ref)
            .maybeSingle(),
          "demo",
        );
        if (existe) {
          return {
            status: 409,
            corpo: {
              ok: false,
              erro: {
                codigo: "ja_existe",
                mensagem: `Já existe uma demonstração com ref "${ref}". Use PATCH /demos/${existe.id}.`,
                detalhes: { id: existe.id },
              },
            },
            estadoDaOperacao: "rejected",
            draftId: existe.id,
          };
        }
      }
      const dias = Number.isInteger(ctx.corpo?.previa_dias)
        ? ctx.corpo.previa_dias
        : PREVIA_DIAS_PADRAO;
      const previa = await novaPrevia(ctx.agora, dias);
      const d = ou<any>(
        await db
          .from("integration_store_drafts")
          .insert({
            key_id: ctx.chave.id,
            external_ref: ref,
            status: "draft",
            business: loja.dados,
            menu: conf.cardapio,
            preview_token_hash: previa.hash,
            preview_expires_at: previa.expira,
          })
          .select("*")
          .single(),
        "criarDemo",
      );
      return {
        status: 201,
        corpo: {
          ok: conf.ok,
          estado: "rascunho",
          demonstracao: demoParaApi(d, null),
          previa: {
            url: linkDaPrevia(ctx.deps.baseUrl, previa.token),
            expira_em: previa.expira,
            observacao:
              "Link privado, sem pedidos, sem cobrança e fora do app/busca. Não aparece em nenhuma lista pública.",
          },
          erros: conf.erros,
          avisos: conf.avisos,
        },
        estadoDaOperacao: "succeeded",
        draftId: d.id,
      };
    },
  },
  {
    metodo: "GET",
    padrao: "/demos/:demoId",
    operationId: "consultarDemonstracao",
    escopo: "accounts:create",
    escrita: false,
    handler: async (ctx) => {
      const d = await demoDaChave(ctx.deps.db, ctx.chave, ctx.params.demoId);
      if (!d) return naoEncontrada("demonstracao");
      const convite = await conviteAtual(ctx.deps.db, d.id);
      return {
        status: 200,
        corpo: {
          ok: true,
          demonstracao: demoParaApi(d, convite),
          pendencias: pendenciasDaDemo(d, convite, ctx.agora),
        },
        draftId: d.id,
      };
    },
  },
  {
    metodo: "PATCH",
    padrao: "/demos/:demoId",
    operationId: "atualizarDemonstracao",
    escopo: "accounts:create",
    escrita: true,
    handler: async (ctx) => {
      const db = ctx.deps.db;
      const d = await demoDaChave(db, ctx.chave, ctx.params.demoId);
      if (!d) return naoEncontrada("demonstracao");
      if (d.status === "converted" || d.status === "archived") {
        return {
          status: 409,
          corpo: {
            ok: false,
            erro: {
              codigo: "demonstracao_encerrada",
              mensagem:
                d.status === "converted"
                  ? `A loja já foi criada (${d.pizzeria_id}). Altere pela loja: /stores/${d.pizzeria_id}/catalog/...`
                  : "Demonstração arquivada.",
            },
          },
          estadoDaOperacao: "rejected",
          draftId: d.id,
        };
      }
      if (ctx.corpo?.versao_esperada !== undefined && ctx.corpo.versao_esperada !== d.version) {
        return {
          status: 409,
          corpo: {
            ok: false,
            erro: { codigo: "conflito", mensagem: `A demonstração está na versão ${d.version}.` },
          },
          estadoDaOperacao: "rejected",
          draftId: d.id,
        };
      }
      const campos: Record<string, unknown> = {};
      const erros: unknown[] = [];
      if (ctx.corpo?.loja !== undefined) {
        const l = conferirDadosDaLoja(ctx.corpo.loja, true);
        if (!l.dados) erros.push(...l.erros);
        else campos.business = { ...(d.business ?? {}), ...l.dados };
      }
      if (ctx.corpo?.cardapio !== undefined) {
        const conf = conferirCardapio(ctx.corpo.cardapio);
        if (!conf.ok && ctx.corpo?.aplicar_parcial !== true) erros.push(...conf.erros);
        else campos.menu = conf.cardapio;
      }
      if (erros.length)
        return {
          status: 422,
          corpo: {
            ok: false,
            gravou: false,
            erro: { codigo: "dados_invalidos", mensagem: "Nada foi gravado." },
            erros,
          },
          estadoDaOperacao: "rejected",
          draftId: d.id,
        };
      if (!Object.keys(campos).length)
        return {
          status: 422,
          corpo: {
            ok: false,
            erro: { codigo: "nada_a_alterar", mensagem: 'Envie "loja" e/ou "cardapio".' },
          },
          estadoDaOperacao: "rejected",
          draftId: d.id,
        };
      campos.version = d.version + 1;
      const linhas = ou<any[]>(
        await db
          .from("integration_store_drafts")
          .update(campos)
          .eq("id", d.id)
          .eq("version", d.version)
          .select("*"),
        "atualizarDemo",
      );
      if (!linhas?.length)
        return {
          status: 409,
          corpo: {
            ok: false,
            erro: { codigo: "conflito", mensagem: "A demonstração mudou durante a gravação." },
          },
          estadoDaOperacao: "rejected",
          draftId: d.id,
        };
      return {
        status: 200,
        corpo: {
          ok: true,
          estado: d.status === "invited" ? "aguardando_ativacao" : "rascunho",
          demonstracao: demoParaApi(linhas[0], await conviteAtual(db, d.id)),
        },
        estadoDaOperacao: "succeeded",
        draftId: d.id,
      };
    },
  },
  {
    metodo: "POST",
    padrao: "/demos/:demoId/preview",
    operationId: "renovarPrevia",
    escopo: "accounts:create",
    escrita: true,
    handler: async (ctx) => {
      const d = await demoDaChave(ctx.deps.db, ctx.chave, ctx.params.demoId);
      if (!d) return naoEncontrada("demonstracao");
      if (d.status === "archived")
        return {
          status: 409,
          corpo: {
            ok: false,
            erro: { codigo: "demonstracao_encerrada", mensagem: "Demonstração arquivada." },
          },
          estadoDaOperacao: "rejected",
          draftId: d.id,
        };
      const dias = Number.isInteger(ctx.corpo?.dias) ? ctx.corpo.dias : PREVIA_DIAS_PADRAO;
      const previa = await novaPrevia(ctx.agora, dias);
      await ctx.deps.db
        .from("integration_store_drafts")
        .update({ preview_token_hash: previa.hash, preview_expires_at: previa.expira })
        .eq("id", d.id);
      return {
        status: 200,
        corpo: {
          ok: true,
          previa: {
            url: linkDaPrevia(ctx.deps.baseUrl, previa.token),
            expira_em: previa.expira,
            observacao: "O link anterior deixou de funcionar.",
          },
        },
        estadoDaOperacao: "succeeded",
        draftId: d.id,
      };
    },
  },
  {
    metodo: "POST",
    padrao: "/demos/:demoId/invite",
    operationId: "convidarLojista",
    escopo: "accounts:create",
    escrita: true,
    handler: async (ctx) => {
      const db = ctx.deps.db;
      const d = await demoDaChave(db, ctx.chave, ctx.params.demoId);
      if (!d) return naoEncontrada("demonstracao");
      if (d.status === "converted") {
        return {
          status: 409,
          corpo: {
            ok: false,
            erro: {
              codigo: "ja_convertida",
              mensagem: `A conta já foi criada. Loja: ${d.pizzeria_id}.`,
              detalhes: { loja_id: d.pizzeria_id },
            },
          },
          estadoDaOperacao: "rejected",
          draftId: d.id,
        };
      }
      const email = String(ctx.corpo?.email ?? "")
        .trim()
        .toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 254) {
        return {
          status: 422,
          corpo: {
            ok: false,
            erro: {
              codigo: "email_invalido",
              mensagem: "Informe o e-mail do responsável pela loja.",
            },
          },
          estadoDaOperacao: "rejected",
          draftId: d.id,
        };
      }
      const nome = typeof ctx.corpo?.nome === "string" ? ctx.corpo.nome.trim().slice(0, 120) : null;
      const whatsapp =
        typeof ctx.corpo?.whatsapp === "string"
          ? ctx.corpo.whatsapp.replace(/\D/g, "").slice(0, 13)
          : null;
      const { token, convite } = await criarConvite(
        db,
        ctx.chave,
        d,
        { email, nome, whatsapp },
        ctx.agora,
      );
      return {
        status: 201,
        corpo: {
          ok: true,
          estado: "aguardando_ativacao",
          convite: {
            id: convite.id,
            url: linkDoConvite(ctx.deps.baseUrl, token),
            email,
            expira_em: convite.expires_at,
          },
          pendente_com_o_responsavel: [
            "Abrir o link do convite.",
            "Definir a própria senha.",
            "Escolher o plano e aceitar os Termos de Uso e a Política de Privacidade.",
            "Concluir o pagamento, se o plano escolhido exigir.",
          ],
          observacao:
            "O cardápio da demonstração é gravado na loja assim que o cadastro termina. Se o e-mail já tiver conta no FlyDelivery, o cadastro avisa; nesse caso o administrador precisa autorizar a loja existente em Integrações → Muse.",
        },
        estadoDaOperacao: "succeeded",
        draftId: d.id,
      };
    },
  },
  {
    metodo: "POST",
    padrao: "/demos/:demoId/resume",
    operationId: "retomarDemonstracao",
    escopo: "accounts:create",
    escrita: true,
    handler: async (ctx) => {
      const d = await demoDaChave(ctx.deps.db, ctx.chave, ctx.params.demoId);
      if (!d) return naoEncontrada("demonstracao");
      if (d.status !== "converted" || !d.pizzeria_id) {
        const convite = await conviteAtual(ctx.deps.db, d.id);
        return {
          status: 409,
          corpo: {
            ok: false,
            erro: {
              codigo: "aguardando_cadastro",
              mensagem: "O responsável ainda não concluiu o cadastro.",
              detalhes: pendenciasDaDemo(d, convite, ctx.agora),
            },
          },
          estadoDaOperacao: "rejected",
          draftId: d.id,
        };
      }
      const r = await materializarDemo(ctx.deps.db, d.id);
      return {
        status: 200,
        corpo: {
          ok: r.ok,
          loja_id: d.pizzeria_id,
          materializacao: r.ok ? (r as any).resumo : null,
          erro: r.ok ? undefined : (r as any).erro,
        },
        estadoDaOperacao: r.ok ? "succeeded" : "failed",
        draftId: d.id,
        lojaId: d.pizzeria_id,
      };
    },
  },
  {
    metodo: "GET",
    padrao: "/operations/:operacaoId",
    operationId: "consultarOperacao",
    escopo: null,
    escrita: false,
    handler: async (ctx) => {
      const id = ctx.params.operacaoId;
      if (!/^[0-9a-f-]{36}$/i.test(id)) return naoEncontrada("operacao");
      const op = ou<any>(
        await ctx.deps.db
          .from("integration_operations")
          .select(
            "id, key_id, operation, status, http_status, result, pizzeria_id, draft_id, created_at, updated_at",
          )
          .eq("id", id)
          .eq("key_id", ctx.chave.id)
          .maybeSingle(),
        "operacao",
      );
      if (!op) return naoEncontrada("operacao");
      const pend = ou<any[]>(
        await ctx.deps.db
          .from("integration_sync_queue")
          .select("entity, entity_id, action, attempts, last_error")
          .eq("operation_id", id)
          .eq("status", "pending"),
        "operacao",
      );
      return {
        status: 200,
        corpo: {
          ok: true,
          operacao: {
            id: op.id,
            tipo: op.operation,
            situacao: op.status,
            loja_id: op.pizzeria_id,
            demonstracao_id: op.draft_id,
            criada_em: op.created_at,
            atualizada_em: op.updated_at,
            resposta: op.result,
            sincronizacao_pendente: (pend ?? []).map((p) => ({
              entidade: p.entity,
              id: p.entity_id,
              acao: p.action,
              tentativas: p.attempts,
              ultimo_erro: p.last_error,
            })),
          },
        },
      };
    },
  },
];

function naoEncontrada(oque: string): Saida {
  return {
    status: 404,
    corpo: {
      ok: false,
      erro: {
        codigo: `${oque}_nao_encontrada`,
        mensagem: "Não encontrado, ou esta chave não tem acesso.",
      },
    },
  };
}

function pendenciasDaDemo(d: any, convite: any, agora: Date): string[] {
  if (d.status === "converted") {
    const m = d.materialization;
    if (!m) return ["Cardápio ainda não gravado na loja: chame POST /demos/{id}/resume."];
    if (m.publicacao === "aguardando_ativacao")
      return [
        "Loja criada; cardápio salvo no painel. Cardápio online aguarda a ativação (pagamento/liberação). Depois, chame POST /stores/{loja}/publish.",
      ];
    if (m.publicacao === "sincronizacao_pendente")
      return ["Parte do cardápio não chegou ao site: chame POST /stores/{loja}/publish."];
    return [];
  }
  if (!convite) return ["Enviar convite ao responsável: POST /demos/{id}/invite."];
  if (convite.status === "pending" && new Date(convite.expires_at).getTime() <= agora.getTime())
    return ["O convite venceu. Envie outro."];
  if (convite.status === "pending")
    return [
      "Aguardando o responsável abrir o convite, definir a senha, escolher o plano e aceitar os termos.",
    ];
  return [`Convite ${convite.status}.`];
}

// ---------------------------------------------------------------------------
// Roteador
// ---------------------------------------------------------------------------

/**
 * Lê o arquivo enviado cru (Content-Type do vídeo ou da imagem). Recusa antes
 * de ler quando o tamanho declarado já passa do limite.
 */
async function lerArquivoDoPedido(
  request: Request,
): Promise<
  | { ok: true; bytes: Uint8Array; tipoConteudo: string }
  | { ok: false; status: number; codigo: string; mensagem: string }
> {
  const tipo = (request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (!FORMATOS[tipo])
    return {
      ok: false,
      status: 415,
      codigo: "formato_invalido",
      mensagem: `Envie o arquivo cru com Content-Type de ${LISTA_DE_FORMATOS} (video/mp4, video/webm, image/jpeg, image/png, image/webp).`,
    };
  const declarado = Number(request.headers.get("content-length") ?? "");
  if (Number.isFinite(declarado) && declarado > LIMITE_VIDEO_BYTES)
    return {
      ok: false,
      status: 413,
      codigo: "arquivo_grande_demais",
      mensagem: "Arquivo acima de 25 MB.",
    };
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length > LIMITE_VIDEO_BYTES)
    return {
      ok: false,
      status: 413,
      codigo: "arquivo_grande_demais",
      mensagem: "Arquivo acima de 25 MB.",
    };
  return { ok: true, bytes, tipoConteudo: tipo };
}

function casar(padrao: string, caminho: string): Record<string, string> | null {
  const a = padrao.split("/").filter(Boolean);
  const b = caminho.split("/").filter(Boolean);
  if (a.length !== b.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < a.length; i++) {
    if (a[i].startsWith(":")) params[a[i].slice(1)] = decodeURIComponent(b[i]);
    else if (a[i] !== b[i]) return null;
  }
  return params;
}

export async function atenderMuse(request: Request, deps: Dependencias): Promise<Response> {
  const agora = deps.agora?.() ?? new Date();
  const url = new URL(request.url);
  if (!url.pathname.startsWith(PREFIXO_DA_API))
    return falha(404, "rota_inexistente", "Rota inexistente.");
  const caminho = url.pathname.slice(PREFIXO_DA_API.length) || "/";
  const metodo = request.method.toUpperCase();

  if (metodo === "OPTIONS")
    return new Response(null, { status: 204, headers: { Allow: "GET, POST, PATCH, OPTIONS" } });
  if (metodo === "GET" && caminho === "/openapi.json")
    return resposta(200, OPENAPI_MUSE(deps.baseUrl));

  // A chave NUNCA pode vir na URL (fica em histórico, log de proxy, analytics).
  for (const k of url.searchParams.keys()) {
    if (/key|token|senha|password|secret/i.test(k)) {
      return falha(
        400,
        "credencial_na_url",
        "Não envie credenciais na URL. Use o cabeçalho Authorization: Bearer.",
      );
    }
  }

  const candidatas = ROTAS.filter((r) => casar(r.padrao, caminho));
  const rota = candidatas.find((r) => r.metodo === metodo);
  if (!candidatas.length)
    return falha(404, "rota_inexistente", "Rota inexistente. Veja /openapi.json.");
  if (!rota)
    return falha(405, "metodo_nao_permitido", `Use ${candidatas.map((r) => r.metodo).join(", ")}.`);
  const params = casar(rota.padrao, caminho)!;

  try {
    const auth = await autenticar(deps.db, request.headers.get("authorization"), agora);
    if (!auth.ok) return falha(auth.status, auth.codigo, auth.mensagem);
    const chave = auth.chave;

    const escopos =
      rota.escopo === null ? [] : Array.isArray(rota.escopo) ? rota.escopo : [rota.escopo];
    const falta = escopos.filter((e) => !chave.escopos.includes(e));
    if (falta.length)
      return falha(
        403,
        "sem_permissao",
        `Esta chave não tem a permissão: ${falta.map((e) => ROTULO_DO_ESCOPO[e]).join(", ")}.`,
      );

    let corpo: any = null;
    let arquivo: Contexto["arquivo"] = null;
    if (rota.corpoBinario) {
      const lido = await lerArquivoDoPedido(request);
      if (!lido.ok) return falha(lido.status, lido.codigo, lido.mensagem);
      arquivo = { bytes: lido.bytes, tipoConteudo: lido.tipoConteudo };
      // O "corpo" que vale para a repetição (Idempotency-Key) é o resumo do arquivo.
      corpo = {
        arquivo_sha256: await resumoDosBytes(lido.bytes),
        bytes: lido.bytes.length,
        tipo: lido.tipoConteudo,
      };
    } else if (metodo === "POST" || metodo === "PATCH") {
      const texto = await request.text();
      if (texto.length > MAX_CORPO)
        return falha(413, "corpo_grande_demais", "Envio acima de 512 KB. Divida em partes.");
      if (texto.trim()) {
        try {
          corpo = JSON.parse(texto);
        } catch {
          return falha(400, "json_invalido", "O corpo não é um JSON válido.");
        }
      }
      if (corpo !== null && (typeof corpo !== "object" || Array.isArray(corpo)))
        return falha(400, "json_invalido", "O corpo precisa ser um objeto JSON.");
    }

    let loja: any = null;
    if (rota.loja) {
      loja = await lojaAutorizada(deps.db, chave, params[rota.loja]);
      if (!loja)
        return falha(
          404,
          "loja_nao_encontrada",
          "Loja não encontrada, ou esta chave não tem acesso a ela.",
        );
      // Proteção contra mistura de lojas: id de loja no corpo diferente do caminho.
      const noCorpo = corpo?.loja_id ?? corpo?.pizzeria_id;
      if (noCorpo !== undefined && noCorpo !== loja.id)
        return falha(
          400,
          "lojas_misturadas",
          "O corpo cita outra loja. Um pedido mexe em uma loja só.",
        );
    }

    let operacaoId: string | null = null;
    if (rota.escrita) {
      const idem = (request.headers.get("idempotency-key") ?? "").trim();
      if (idem.length < 8 || idem.length > 200) {
        return falha(
          400,
          "idempotency_key_ausente",
          "Escritas exigem o cabeçalho Idempotency-Key (8 a 200 caracteres), único por pedido.",
        );
      }
      const resumo = await resumoDoPedido(metodo, caminho, corpo);
      const inicio = await iniciarOperacao(deps.db, chave, {
        operacao: rota.operationId,
        idempotencyKey: idem,
        resumo,
        lojaId: loja?.id ?? null,
      });
      if (inicio.tipo === "recusada") return falha(inicio.status, inicio.codigo, inicio.mensagem);
      if (inicio.tipo === "repetida") {
        return resposta(inicio.status, inicio.corpo, {
          "Idempotent-Replayed": "true",
          "X-Operation-Id": inicio.id,
        });
      }
      operacaoId = inicio.id;
    }

    const ctx: Contexto = { deps, chave, params, url, corpo, arquivo, operacaoId, agora };
    let saida: Saida;
    try {
      saida = await rota.handler(ctx, loja);
    } catch (e) {
      if (operacaoId) {
        await concluirOperacao(deps.db, operacaoId, {
          status: "failed",
          http: 500,
          corpo: {
            ok: false,
            erro: {
              codigo: "erro_interno",
              mensagem:
                "Falha interna. Consulte a operação e tente de novo com outro Idempotency-Key.",
            },
          },
        });
      }
      throw e;
    }
    const corpoFinal = operacaoId ? { ...saida.corpo, operacao_id: operacaoId } : saida.corpo;
    if (operacaoId) {
      await concluirOperacao(deps.db, operacaoId, {
        status: saida.estadoDaOperacao ?? (saida.status < 400 ? "succeeded" : "rejected"),
        http: saida.status,
        corpo: removerSegredos(corpoFinal),
        lojaId: saida.lojaId,
        draftId: saida.draftId,
        confirmationHash: saida.confirmationHash,
      });
    } else if (
      rota.operationId !== "testarConexao" &&
      rota.operationId !== "obterModeloDeCardapio"
    ) {
      await registrarLeitura(
        deps.db,
        chave,
        rota.operationId,
        saida.lojaId ?? loja?.id ?? null,
        saida.status,
      );
    }
    return resposta(saida.status, corpoFinal, operacaoId ? { "X-Operation-Id": operacaoId } : {});
  } catch (e) {
    console.error(
      "[muse] erro interno",
      rota.operationId,
      e instanceof ErroDeBanco ? e.onde : "",
      e instanceof Error ? e.message : "",
    );
    return falha(
      500,
      "erro_interno",
      "Falha interna no FlyDelivery. Nada foi confirmado; consulte a operação ou tente de novo.",
    );
  }
}

/**
 * O que fica guardado para repetição não leva links com token (prévia,
 * convite, confirmação). Numa repetição, o Muse recebe o resultado sem o link e
 * pode pedir um novo link (renovarPrevia / convidarLojista).
 */
function removerSegredos(corpo: any): any {
  if (!corpo || typeof corpo !== "object") return corpo;
  const c = structuredClone(corpo);
  if (c.previa?.url)
    c.previa.url =
      "(link entregue apenas na primeira resposta; use POST /demos/{id}/preview para gerar outro)";
  if (c.convite?.url)
    c.convite.url =
      "(link entregue apenas na primeira resposta; use POST /demos/{id}/invite para gerar outro)";
  if (c.confirmacao?.token)
    c.confirmacao.token = "(entregue apenas na primeira resposta; refaça a simulação)";
  return c;
}

export const ROTAS_DA_API = ROTAS.map((r) => ({
  metodo: r.metodo,
  padrao: r.padrao,
  operationId: r.operationId,
  escopo: r.escopo,
  escrita: r.escrita,
}));
