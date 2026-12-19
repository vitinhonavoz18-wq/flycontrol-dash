/**
 * Layout dos cards do cardápio online — o que o lojista escolhe em
 * Minha Loja → Comportamento → "Layout do Cardápio" (e o que o Muse pode
 * definir pela integração).
 *
 * ONDE MORA
 *
 * Dentro de `pizzerias.site_settings`, o mesmo "pacotinho" de configurações
 * que já leva o modo de navegação e o modelo do checkout:
 *
 *   - `card_layout`           → o layout PUBLICADO (vai para o site);
 *   - `card_layout_rascunho`  → o que o lojista salvou mas ainda não
 *                               publicou (fica só no painel);
 *   - `card_layout_publicacao`→ como terminou a última publicação
 *                               (publicado / pendente), só no painel.
 *
 * Por que dentro de `site_settings` e não em colunas novas: o site já mescla
 * esse pacote quando recebe a ficha da loja, a sincronização já o envia e
 * nenhuma migração de banco é necessária nos dois sistemas. Atenção: NÃO
 * confundir com `site_settings.menu_layout`, que é outra coisa (o segmento
 * do cardápio: pizzaria, adega...).
 *
 * Os valores aceitos são os MESMOS da cópia que mora no site
 * (`conectfly/src/lib/site/layoutDoCard.ts`). Mudou lá, muda aqui.
 */

export type LayoutDoCard = {
  /** Produtos por linha no celular. */
  colunas_celular: 1 | 2 | 3 | 4;
  /** Produtos por linha no computador (a grade cresce aos poucos com a tela). */
  colunas_computador: 2 | 3 | 4 | 5 | 6;
  densidade: "compacto" | "normal" | "amplo";
  formato_foto: "quadrada" | "retrato" | "paisagem";
  /** Linhas para o nome (no modo amplo o nome sempre aparece inteiro). */
  linhas_nome: 1 | 2;
  mostrar_descricao: boolean;
  destacar_preco: boolean;
  /** Mostrar produtos pausados, apagados e com o selo "Indisponível". */
  mostrar_indisponivel: boolean;
  categorias: "grade" | "lista";
  imagem_categoria: boolean;
};

export const LAYOUT_PADRAO: LayoutDoCard = {
  colunas_celular: 1,
  colunas_computador: 3,
  densidade: "normal",
  formato_foto: "paisagem",
  linhas_nome: 2,
  mostrar_descricao: true,
  destacar_preco: true,
  mostrar_indisponivel: false,
  categorias: "grade",
  imagem_categoria: true,
};

export const OPCOES_DO_LAYOUT = {
  colunas_celular: [1, 2, 3, 4],
  colunas_computador: [2, 3, 4, 5, 6],
  densidade: ["compacto", "normal", "amplo"],
  formato_foto: ["quadrada", "retrato", "paisagem"],
  linhas_nome: [1, 2],
  categorias: ["grade", "lista"],
} as const;

export const CAMPOS_SIM_NAO = [
  "mostrar_descricao",
  "destacar_preco",
  "mostrar_indisponivel",
  "imagem_categoria",
] as const;

export const CAMPOS_DO_LAYOUT = [
  ...Object.keys(OPCOES_DO_LAYOUT),
  ...CAMPOS_SIM_NAO,
] as (keyof LayoutDoCard)[];

/** Chaves de `site_settings` que são só do painel e não viajam para o site. */
export const CHAVES_SO_DO_PAINEL = ["card_layout_rascunho", "card_layout_publicacao"] as const;

/**
 * Lê o que está gravado SEM quebrar: valor desconhecido cai no padrão daquele
 * campo. `null` = a loja nunca configurou (o site mostra o cardápio de sempre).
 */
export function lerLayoutDoCard(bruto: unknown): LayoutDoCard | null {
  if (!bruto || typeof bruto !== "object" || Array.isArray(bruto)) return null;
  const b = bruto as Record<string, unknown>;
  const l: LayoutDoCard = { ...LAYOUT_PADRAO };
  for (const [campo, aceitos] of Object.entries(OPCOES_DO_LAYOUT)) {
    if ((aceitos as readonly unknown[]).includes(b[campo]))
      (l as Record<string, unknown>)[campo] = b[campo];
  }
  for (const campo of CAMPOS_SIM_NAO) if (typeof b[campo] === "boolean") l[campo] = b[campo];
  return l;
}

export type ErroDoLayout = { campo: string; codigo: string; mensagem: string };

/**
 * Validação ESTRITA (para quem grava: o editor e a integração Muse). Ao
 * contrário da leitura, aqui valor errado não vira padrão em silêncio — volta
 * um erro por campo, e nada é gravado.
 *
 * `base` é o layout atual: campos omitidos ficam como estão (é possível
 * mudar só "produtos por linha" sem reenviar o resto).
 */
export function validarLayoutDoCard(
  entrada: unknown,
  base: LayoutDoCard = LAYOUT_PADRAO,
): { ok: true; layout: LayoutDoCard } | { ok: false; erros: ErroDoLayout[] } {
  if (!entrada || typeof entrada !== "object" || Array.isArray(entrada))
    return {
      ok: false,
      erros: [
        {
          campo: "layout",
          codigo: "formato_invalido",
          mensagem: "Envie um objeto com os campos do layout.",
        },
      ],
    };
  const e = entrada as Record<string, unknown>;
  const erros: ErroDoLayout[] = [];
  const layout: LayoutDoCard = { ...base };
  for (const campo of Object.keys(e)) {
    if (!(CAMPOS_DO_LAYOUT as string[]).includes(campo))
      erros.push({
        campo,
        codigo: "campo_desconhecido",
        mensagem: `Campo "${campo}" não existe no layout. Aceitos: ${CAMPOS_DO_LAYOUT.join(", ")}.`,
      });
  }
  for (const [campo, aceitos] of Object.entries(OPCOES_DO_LAYOUT)) {
    if (!(campo in e)) continue;
    if ((aceitos as readonly unknown[]).includes(e[campo]))
      (layout as Record<string, unknown>)[campo] = e[campo];
    else
      erros.push({
        campo,
        codigo: "valor_invalido",
        mensagem: `Valor inválido para "${campo}". Aceitos: ${aceitos.join(", ")}.`,
      });
  }
  for (const campo of CAMPOS_SIM_NAO) {
    if (!(campo in e)) continue;
    if (typeof e[campo] === "boolean") layout[campo] = e[campo] as boolean;
    else
      erros.push({
        campo,
        codigo: "valor_invalido",
        mensagem: `"${campo}" precisa ser true ou false.`,
      });
  }
  return erros.length ? { ok: false, erros } : { ok: true, layout };
}

export function layoutsIguais(a: LayoutDoCard | null, b: LayoutDoCard | null): boolean {
  if (!a || !b) return a === b;
  return CAMPOS_DO_LAYOUT.every((c) => a[c] === b[c]);
}

/** Os campos que mudaram, com antes e depois (para a simulação). */
export function diferencasDoLayout(
  antes: LayoutDoCard | null,
  depois: LayoutDoCard | null,
): { campo: string; antes: unknown; depois: unknown }[] {
  const a = antes ?? LAYOUT_PADRAO;
  const d = depois ?? LAYOUT_PADRAO;
  if (!antes !== !depois && layoutsIguais(a, d))
    return [
      {
        campo: "card_layout",
        antes: antes ? "configurado" : null,
        depois: depois ? "configurado" : null,
      },
    ];
  return CAMPOS_DO_LAYOUT.filter((c) => a[c] !== d[c]).map((c) => ({
    campo: c,
    antes: a[c],
    depois: d[c],
  }));
}

/** O pacote `site_settings` como vai para o site: sem as chaves só do painel. */
export function settingsParaOSite(settings: unknown): Record<string, unknown> {
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) return {};
  const copia = { ...(settings as Record<string, unknown>) };
  for (const c of CHAVES_SO_DO_PAINEL) delete copia[c];
  return copia;
}

export type EstadoDaPublicacao = {
  estado: "publicado" | "pendente";
  em: string;
  motivo?: string;
};

/**
 * Pacote `site_settings` para PUBLICAR um layout: grava em `card_layout`,
 * apaga o rascunho e marca a publicação como pendente até o site confirmar.
 * `layout = null` volta ao cardápio padrão (remove a configuração).
 */
export function settingsParaPublicar(
  settings: unknown,
  layout: LayoutDoCard | null,
  agora: string,
): Record<string, unknown> {
  const base =
    settings && typeof settings === "object" && !Array.isArray(settings)
      ? { ...(settings as Record<string, unknown>) }
      : {};
  // `null` e não "apagar a chave": o site MESCLA o pacote, então só um valor
  // nulo que chega lá faz a configuração antiga sumir.
  base.card_layout = layout;
  base.card_layout_rascunho = null;
  base.card_layout_publicacao = { estado: "pendente", em: agora } satisfies EstadoDaPublicacao;
  return base;
}

export type ConferenciaDoLayout = {
  nivel: "completa" | "indisponivel";
  divergencias: string[];
  observacao?: string;
};

/**
 * Confere o layout que o SiteCreatorFly DIZ ter gravado (ele devolve a ficha
 * da loja depois de gravar). Só com essa resposta o painel diz "publicado".
 */
export function conferirLayoutNoSite(
  esperado: LayoutDoCard | null,
  fichaDoSite: unknown,
): ConferenciaDoLayout {
  const ficha = fichaDoSite as Record<string, unknown> | null | undefined;
  const settings = ficha && typeof ficha === "object" ? ficha.site_settings : undefined;
  if (!settings || typeof settings !== "object")
    return {
      nivel: "indisponivel",
      divergencias: [],
      observacao: "O site não devolveu a ficha da loja para conferir o layout.",
    };
  const noSite = lerLayoutDoCard((settings as Record<string, unknown>).card_layout);
  if (layoutsIguais(noSite, esperado)) return { nivel: "completa", divergencias: [] };
  return {
    nivel: "completa",
    divergencias: diferencasDoLayout(noSite, esperado).map(
      (d) =>
        `No site "${d.campo}" está ${JSON.stringify(d.antes)} (esperado ${JSON.stringify(d.depois)}).`,
    ),
  };
}

/** Rascunho em base64url, para o endereço da prévia (`?previa_layout=`). */
export function layoutParaEndereco(l: LayoutDoCard): string {
  const json = JSON.stringify(l);
  const b64 =
    typeof btoa === "function"
      ? btoa(unescape(encodeURIComponent(json)))
      : Buffer.from(json, "utf8").toString("base64");
  return b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export const MENSAGEM_DA_PREVIA = "flydelivery:previa-layout";
export const MENSAGEM_PREVIA_PRONTA = "flydelivery:previa-pronta";

export type ResultadoDePublicar = {
  estado: "publicado" | "pendente" | "erro";
  motivo?: string;
  /** O `site_settings` como ficou gravado no painel (para atualizar a tela). */
  settings?: Record<string, unknown>;
};

/**
 * O passo a passo de "Publicar", sem tela nem banco (quem chama entrega as
 * duas operações). É o mesmo roteiro da capa do cardápio:
 *
 *  1. grava no painel com a publicação marcada como PENDENTE e envia ao site;
 *  2. confere a ficha que o site devolveu;
 *  3. só então marca PUBLICADO. Se o site estiver fora ou devolver outra
 *     coisa, fica pendente — com o layout já guardado no painel, pronto para
 *     "Tentar publicar de novo".
 */
export async function publicarLayoutDaLoja(args: {
  settingsAtuais: unknown;
  layout: LayoutDoCard | null;
  agora: () => string;
  gravarESincronizar: (
    settings: Record<string, unknown>,
  ) => Promise<{ gravouNoPainel: boolean; ok: boolean; dados?: unknown; erro?: string }>;
  gravarSoNoPainel: (settings: Record<string, unknown>) => Promise<boolean>;
}): Promise<ResultadoDePublicar> {
  const settings = settingsParaPublicar(args.settingsAtuais, args.layout, args.agora());
  const r = await args.gravarESincronizar(settings);
  if (!r.gravouNoPainel) return { estado: "erro", motivo: r.erro };
  if (!r.ok) return { estado: "pendente", motivo: r.erro, settings };

  const conferencia = conferirLayoutNoSite(args.layout, r.dados);
  const certo = conferencia.nivel === "completa" && conferencia.divergencias.length === 0;
  const motivo = certo
    ? undefined
    : (conferencia.observacao ?? conferencia.divergencias[0] ?? "o site não confirmou");
  const final = {
    ...settings,
    card_layout_publicacao: certo
      ? ({ estado: "publicado", em: args.agora() } satisfies EstadoDaPublicacao)
      : ({ estado: "pendente", em: args.agora(), motivo } satisfies EstadoDaPublicacao),
  };
  // A marca final fica só no painel (não viaja para o site). Se nem isso
  // gravar, a marca "pendente" do passo 1 continua valendo — o lado seguro.
  const marcou = await args.gravarSoNoPainel(final);
  if (!certo) return { estado: "pendente", motivo, settings: marcou ? final : settings };
  return { estado: "publicado", settings: marcou ? final : settings };
}
