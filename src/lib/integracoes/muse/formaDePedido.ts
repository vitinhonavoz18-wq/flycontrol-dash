/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Forma de pedido por nicho pela integração Muse — a parte sem banco nem rede.
 *
 * É a MESMA configuração da seção "Tipo de estabelecimento e forma de pedido"
 * de Minha Loja: a chave `order_flow` dentro de `site_settings` da loja,
 * enviada ao site pela mesma ficha da loja. Aqui ficam: como a integração lê
 * o estado, como planeja uma troca (com o impacto, antes de gravar) e como
 * confere o que o site devolveu.
 */
import { formaParaOSite, type MapaDeIdsDoSite } from "@/lib/site/formaDePedidoNoSite";
import {
  CHAVE_DA_FORMA,
  conferirFormaDePedido,
  ehNicho,
  formaDoPlano,
  lerFormaDePedido,
  MODELOS,
  NICHOS,
  resumoDaForma,
  sugerirMapeamento,
  type CatalogoDaLoja,
  type FormaDePedido,
  type Nicho,
} from "@/lib/site/formaDePedido";
import { layoutPorId } from "@/lib/menu/layouts";

export type ErroDeCampo = { campo: string; codigo: string; mensagem: string };

/** O estado da forma de pedido, como a integração mostra. */
export function formaParaApi(l: Record<string, any>) {
  const forma = lerFormaDePedido(l.site_settings);
  const r = resumoDaForma(forma);
  return {
    nicho: r.nicho,
    nome: r.nome,
    escolhido: r.escolhido,
    aplicado_em: r.aplicado_em,
    origem: forma?.origem ?? null,
    categorias: forma?.categorias ?? {},
    regras: forma?.regras ?? {},
    ajustes: forma?.ajustes ?? {},
    explicacao: forma
      ? `Categorias listadas usam o fluxo do nicho indicado; as demais usam o fluxo genérico.`
      : "A loja nunca escolheu: o cardápio usa o fluxo genérico (o de sempre).",
    versao: l.updated_at ?? null,
  };
}

/** Os modelos, para quem vai escolher (sem segredo nenhum). */
export function modelosParaApi() {
  return NICHOS.map((n) => {
    const m = MODELOS[n];
    return {
      nicho: n,
      nome: m.nome,
      como_o_cliente_pede: m.resumo,
      layout_sugerido: m.layoutSugerido,
      alcance: m.alcance,
      etapas: m.etapas.map((e) => ({
        id: e.id,
        tipo: e.tipo,
        titulo: e.titulo,
        obrigatoria: e.obrigatoria,
        min: e.min,
        max: e.max,
        cobranca: e.cobranca,
        fonte: e.fonte ?? null,
        opcoes_sugeridas: (e.opcoes ?? []).map((o) => ({
          nome: o.nome,
          preco_centavos: o.precoCentavos,
        })),
      })),
      regras: m.regras,
    };
  });
}

export type PlanoDaForma = {
  /** O que será gravado em `order_flow` (null = voltar ao genérico). */
  forma: FormaDePedido | null;
  /** Layout novo, se pedido. */
  menuLayout: string | null;
  impacto: {
    nicho_antes: Nicho;
    nicho_depois: Nicho;
    categorias: {
      categoria_id: string;
      nome: string;
      produtos: number;
      fluxo_antes: Nicho;
      fluxo_depois: Nicho;
      motivo: string;
    }[];
    produtos_com_fluxo_proprio: number;
    produtos_no_generico: number;
    produtos_removidos: 0;
    explicacoes: string[];
  };
  diferencas: { campo: string; antes: unknown; depois: unknown }[];
  /** Troca de nicho ou de categoria: exige a simulação antes (token). */
  mudaFluxo: boolean;
  avisos: string[];
};

const CAMPOS = new Set([
  "nicho",
  "categorias",
  "ajustes",
  "regras",
  "usar_layout_sugerido",
  "versao_esperada",
  "dry_run",
  "publicar",
  "confirmacao",
  "loja_id",
]);

/**
 * Confere TUDO e monta o plano, sem gravar nada. Com qualquer erro, devolve
 * a lista completa (por campo) e nenhum plano.
 */
export function planejarForma(
  loja: Record<string, any>,
  catalogo: CatalogoDaLoja,
  corpo: any,
  agora: Date,
): { ok: true; plano: PlanoDaForma } | { ok: false; erros: ErroDeCampo[] } {
  const erros: ErroDeCampo[] = [];
  const c = corpo && typeof corpo === "object" && !Array.isArray(corpo) ? corpo : {};
  for (const k of Object.keys(c))
    if (!CAMPOS.has(k))
      erros.push({ campo: k, codigo: "campo_desconhecido", mensagem: "Campo não aceito." });
  if (!ehNicho(c.nicho))
    erros.push({
      campo: "nicho",
      codigo: "obrigatorio",
      mensagem: `Informe o nicho: ${NICHOS.join(", ")}.`,
    });
  if (c.usar_layout_sugerido !== undefined && typeof c.usar_layout_sugerido !== "boolean")
    erros.push({
      campo: "usar_layout_sugerido",
      codigo: "tipo_invalido",
      mensagem: "Use true ou false.",
    });

  const idsDeCategoria = new Set(catalogo.categorias.map((x) => x.id));
  const trocas: Record<string, Nicho> = {};
  if (c.categorias !== undefined) {
    if (!c.categorias || typeof c.categorias !== "object" || Array.isArray(c.categorias))
      erros.push({
        campo: "categorias",
        codigo: "tipo_invalido",
        mensagem: "Envie { <id da categoria>: <nicho> }.",
      });
    else
      for (const [id, n] of Object.entries(c.categorias)) {
        if (!idsDeCategoria.has(id))
          erros.push({
            campo: `categorias.${id}`,
            codigo: "categoria_inexistente",
            mensagem: "Essa categoria não é desta loja (use os ids de consultarCardapio).",
          });
        else if (!ehNicho(n))
          erros.push({
            campo: `categorias.${id}`,
            codigo: "nicho_invalido",
            mensagem: "Nicho desconhecido.",
          });
        else trocas[id] = n;
      }
  }
  if (erros.length) return { ok: false, erros };

  const nicho = c.nicho as Nicho;
  const anterior = lerFormaDePedido(loja.site_settings);
  const plano = sugerirMapeamento(nicho, catalogo);
  let forma: FormaDePedido = formaDoPlano(plano, { agora, origem: "integracao", trocas, anterior });
  if (c.ajustes !== undefined) forma = { ...forma, ajustes: c.ajustes };
  if (c.regras !== undefined) forma = { ...forma, regras: c.regras };

  // A mesma conferência da tela do painel.
  const conf = conferirFormaDePedido(forma);
  if (conf.problemas.length || !conf.forma)
    return {
      ok: false,
      erros: conf.problemas.map((p) => ({
        campo: p.campo,
        codigo: "valor_invalido",
        mensagem: p.mensagem,
      })),
    };
  forma = conf.forma;
  const vazio = nicho === "generico" && !Object.keys(forma.categorias).length;
  const final: FormaDePedido | null = vazio ? null : forma;

  const nichoAntes = anterior?.nicho ?? "generico";
  const categorias = plano.categorias.map((d) => ({
    categoria_id: d.categoriaId,
    nome: d.nome,
    produtos: d.produtos,
    fluxo_antes: anterior?.categorias[d.categoriaId] ?? ("generico" as Nicho),
    fluxo_depois: final?.categorias[d.categoriaId] ?? ("generico" as Nicho),
    motivo: trocas[d.categoriaId] ? "Escolhido na chamada." : d.motivo,
  }));
  const proprio = categorias
    .filter((x) => x.fluxo_depois !== "generico")
    .reduce((s, x) => s + x.produtos, 0);

  const diferencas: PlanoDaForma["diferencas"] = [];
  if (nichoAntes !== (final?.nicho ?? "generico") || !!anterior !== !!final)
    diferencas.push({
      campo: `site_settings.${CHAVE_DA_FORMA}.nicho`,
      antes: anterior ? nichoAntes : null,
      depois: final ? final.nicho : null,
    });
  for (const x of categorias)
    if (x.fluxo_antes !== x.fluxo_depois)
      diferencas.push({
        campo: `site_settings.${CHAVE_DA_FORMA}.categorias.${x.categoria_id}`,
        antes: x.fluxo_antes,
        depois: x.fluxo_depois,
      });
  const mudaFluxo = diferencas.length > 0;
  if (JSON.stringify(anterior?.ajustes ?? {}) !== JSON.stringify(final?.ajustes ?? {}))
    diferencas.push({
      campo: `site_settings.${CHAVE_DA_FORMA}.ajustes`,
      antes: anterior?.ajustes ?? {},
      depois: final?.ajustes ?? {},
    });
  if (JSON.stringify(anterior?.regras ?? {}) !== JSON.stringify(final?.regras ?? {}))
    diferencas.push({
      campo: `site_settings.${CHAVE_DA_FORMA}.regras`,
      antes: anterior?.regras ?? {},
      depois: final?.regras ?? {},
    });

  let menuLayout: string | null = null;
  if (c.usar_layout_sugerido === true) {
    const sugerido = MODELOS[nicho].layoutSugerido;
    const atual = loja.site_settings?.menu_layout ?? null;
    if (atual !== sugerido) {
      menuLayout = sugerido;
      diferencas.push({ campo: "site_settings.menu_layout", antes: atual, depois: sugerido });
    }
  }

  const avisos: string[] = [];
  if (nicho === "pizzaria" && !catalogo.tamanhos.some((t) => t.ativo))
    avisos.push(
      "A loja não tem tamanho cadastrado: o cliente não conseguirá escolher o tamanho da pizza.",
    );
  if (final && !proprio && nicho !== "generico")
    avisos.push(
      "Nenhuma categoria da loja caiu no fluxo do nicho. Indique em `categorias` quais devem usar.",
    );
  if (menuLayout && !layoutPorId(menuLayout)) menuLayout = null;

  return {
    ok: true,
    plano: {
      forma: final,
      menuLayout,
      impacto: {
        nicho_antes: nichoAntes,
        nicho_depois: final?.nicho ?? "generico",
        categorias,
        produtos_com_fluxo_proprio: proprio,
        produtos_no_generico: catalogo.produtos.length - proprio,
        produtos_removidos: 0,
        explicacoes: plano.explicacoes,
      },
      diferencas,
      mudaFluxo,
      avisos,
    },
  };
}

/** O `site_settings` completo depois da troca (o que vai para o banco). */
export function configuracoesNovas(loja: Record<string, any>, plano: PlanoDaForma) {
  const atual =
    loja.site_settings && typeof loja.site_settings === "object" ? loja.site_settings : {};
  return {
    ...atual,
    // `null` viaja até o site e APAGA a escolha lá (o site trata null como apagar).
    [CHAVE_DA_FORMA]: plano.forma,
    ...(plano.menuLayout ? { menu_layout: plano.menuLayout } : {}),
  };
}

export type ConferenciaDaForma = {
  nivel: "completa" | "indisponivel";
  divergencias: string[];
  observacao?: string;
};

/** Confere a forma que o site DIZ ter gravado contra a do painel. */
export function conferirFormaNoSite(
  painel: Record<string, any>,
  site: Record<string, any> | null | undefined,
  mapa?: MapaDeIdsDoSite | null,
): ConferenciaDaForma {
  const ss = site?.site_settings;
  if (!site || !ss || typeof ss !== "object")
    return {
      nivel: "indisponivel",
      divergencias: [],
      observacao: "O site não devolveu as configurações da loja para conferir a forma de pedido.",
    };
  // O site guarda a forma com os códigos DELE; compara com a versão traduzida.
  const doPainel = lerFormaDePedido(painel.site_settings);
  // Sem os códigos do site a forma não foi enviada (ver `siteSettingsParaOSite`):
  // dizer "publicado" seria mentir.
  if (doPainel && mapa === null)
    return {
      nivel: "completa",
      divergencias: [
        "A forma de pedido não foi enviada: não foi possível ler os códigos do site. Tente publicar de novo.",
      ],
    };
  const esperado = doPainel && mapa ? formaParaOSite(doPainel, mapa) : doPainel;
  const noSite = lerFormaDePedido(ss);
  const divergencias: string[] = [];
  if ((esperado?.nicho ?? null) !== (noSite?.nicho ?? null))
    divergencias.push(`No site o nicho está "${noSite?.nicho ?? "genérico"}".`);
  else if (JSON.stringify(esperado?.categorias ?? {}) !== JSON.stringify(noSite?.categorias ?? {}))
    divergencias.push("No site o mapeamento das categorias é outro.");
  return { nivel: "completa", divergencias };
}
