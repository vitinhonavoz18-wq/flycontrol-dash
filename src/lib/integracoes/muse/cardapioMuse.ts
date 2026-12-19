/**
 * O cardápio no formato que o Muse envia, e a conferência dele.
 *
 * O Muse lê a foto, o PDF, a planilha ou o texto do lojista e manda o
 * cardápio JÁ ESTRUTURADO neste formato. O servidor não confia: confere item a
 * item e devolve a lista exata do que está errado, com o caminho de cada
 * problema (`categorias[0].itens[3].preco_centavos`).
 *
 * As três regras que esta conferência não negocia:
 *
 *  1. Preço em CENTAVOS inteiros (ver `dinheiro.ts`). Preço que o Muse não
 *     conseguiu ler vem marcado (`preco_ilegivel: true`) e vira ERRO do item —
 *     nunca zero. Item de graça no cardápio por erro de leitura é prejuízo.
 *  2. Campo desconhecido é erro, não é ignorado. Senão uma informação escrita
 *     com o nome errado sumiria calada.
 *  3. Nada é descartado em silêncio: cada linha que não entra aparece na
 *     resposta com o motivo.
 */

import { lerCentavos, lerPrecoDoItem } from "./dinheiro";

export const MAX_REGISTROS = 500;
const MAX_TEXTO = 1000;

export type ItemNormalizado = {
  ref: string | null;
  nome: string;
  descricao: string | null;
  /** Preço único, em centavos. Nulo quando o item só tem preço por tamanho. */
  precoCentavos: number | null;
  /** Chave = nome do tamanho como veio ("Grande"); valor em centavos. */
  precosPorTamanhoCentavos: Record<string, number> | null;
  ingredientes: string[] | null;
  imagemUrl: string | null;
  /** Nulo = não informado (na mesclagem, mantém como está). */
  disponivel: boolean | null;
  ordem: number | null;
};

export type CategoriaNormalizada = {
  ref: string | null;
  nome: string;
  descricao: string | null;
  imagemUrl: string | null;
  pizza: boolean;
  ordem: number | null;
  itens: ItemNormalizado[];
};

export type TamanhoNormalizado = {
  ref: string | null;
  nome: string;
  precoCentavos: number;
  fatias: number | null;
  maxSabores: number;
  ordem: number | null;
};

export type CardapioNormalizado = {
  categorias: CategoriaNormalizada[];
  bebidas: ItemNormalizado[];
  bordas: ItemNormalizado[];
  adicionais: ItemNormalizado[];
  tamanhos: TamanhoNormalizado[];
};

export type ErroDeItem = { caminho: string; nome?: string; erro: string; codigo: string };

export type ConferenciaDoCardapio = {
  ok: boolean;
  cardapio: CardapioNormalizado;
  erros: ErroDeItem[];
  avisos: string[];
  total: number;
};

/** Modelo oficial — mostrado na documentação e devolvido por GET /modelo-cardapio. */
export const MODELO_DE_CARDAPIO = {
  tamanhos: [
    { ref: "media", nome: "Média", preco_centavos: 4590, fatias: 6, max_sabores: 2 },
    { ref: "grande", nome: "Grande", preco_centavos: 5490, fatias: 8, max_sabores: 3 },
  ],
  categorias: [
    {
      ref: "pizzas-salgadas",
      nome: "Pizzas Salgadas",
      descricao: "Massa de longa fermentação",
      pizza: true,
      itens: [
        {
          ref: "calabresa",
          nome: "Calabresa",
          descricao: "Calabresa, cebola e orégano",
          precos_por_tamanho_centavos: { Média: 4590, Grande: 5490 },
          ingredientes: ["calabresa", "cebola", "orégano"],
        },
      ],
    },
    {
      ref: "lanches",
      nome: "Lanches",
      itens: [{ ref: "x-burger", nome: "X-Burger", preco_centavos: 2490 }],
    },
  ],
  bebidas: [{ ref: "coca-2l", nome: "Coca-Cola 2 L", preco_centavos: 1400 }],
  bordas: [{ ref: "borda-catupiry", nome: "Catupiry", preco_centavos: 800 }],
  adicionais: [{ ref: "bacon", nome: "Bacon", preco_centavos: 500 }],
};

const CAMPOS_RAIZ = new Set(["categorias", "bebidas", "bordas", "adicionais", "tamanhos"]);
const CAMPOS_CATEGORIA = new Set([
  "ref",
  "nome",
  "descricao",
  "imagem_url",
  "pizza",
  "ordem",
  "itens",
]);
const CAMPOS_ITEM = new Set([
  "ref",
  "nome",
  "descricao",
  "preco_centavos",
  "preco_texto",
  "preco_ilegivel",
  "precos_por_tamanho_centavos",
  "ingredientes",
  "imagem_url",
  "disponivel",
  "ordem",
]);
const CAMPOS_TAMANHO = new Set([
  "ref",
  "nome",
  "preco_centavos",
  "preco_texto",
  "fatias",
  "max_sabores",
  "ordem",
]);

function ehObjeto(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** "Coca-Cola 2 L" e "coca cola 2l" são o mesmo nome. */
export function chaveDoNome(nome: string): string {
  return String(nome ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

const FORMATO_REF = /^[a-z0-9][a-z0-9._-]{0,79}$/;

type Ctx = { erros: ErroDeItem[]; avisos: string[] };

function erro(ctx: Ctx, caminho: string, codigo: string, texto: string, nome?: string) {
  ctx.erros.push({ caminho, codigo, erro: texto, ...(nome ? { nome } : {}) });
}

function camposDesconhecidos(
  ctx: Ctx,
  obj: Record<string, unknown>,
  aceitos: Set<string>,
  caminho: string,
) {
  const fora = Object.keys(obj).filter((k) => !aceitos.has(k));
  if (fora.length) {
    erro(
      ctx,
      caminho,
      "campo_desconhecido",
      `Campo(s) não reconhecido(s): ${fora.join(", ")}. Aceitos: ${[...aceitos].join(", ")}.`,
    );
  }
}

function lerNome(ctx: Ctx, v: unknown, caminho: string): string | null {
  if (typeof v !== "string" || !v.trim()) {
    erro(ctx, `${caminho}.nome`, "nome_ausente", "Falta o nome (ou está vazio).");
    return null;
  }
  const nome = v.trim().replace(/\s+/g, " ");
  if (nome.length > 120) {
    erro(ctx, `${caminho}.nome`, "nome_longo", "Nome com mais de 120 caracteres.");
    return null;
  }
  return nome;
}

function lerTexto(ctx: Ctx, v: unknown, caminho: string): string | null {
  if (v === undefined || v === null || v === "") return null;
  if (typeof v !== "string") {
    erro(ctx, caminho, "tipo_invalido", "Precisa ser texto.");
    return null;
  }
  const t = v.trim();
  if (t.length > MAX_TEXTO) {
    erro(ctx, caminho, "texto_longo", `Texto com mais de ${MAX_TEXTO} caracteres.`);
    return null;
  }
  return t || null;
}

function lerRef(ctx: Ctx, v: unknown, caminho: string): string | null {
  if (v === undefined || v === null || v === "") return null;
  if (typeof v !== "string" || !FORMATO_REF.test(v)) {
    erro(
      ctx,
      `${caminho}.ref`,
      "ref_invalida",
      'A "ref" usa só letras minúsculas, números, ponto, traço e sublinhado (até 80).',
    );
    return null;
  }
  return v;
}

/** Foto só por endereço https. Arquivo do computador ou http quebraria no celular do cliente. */
export function lerImagem(ctx: Ctx, v: unknown, caminho: string): string | null {
  if (v === undefined || v === null || v === "") return null;
  if (typeof v !== "string" || v.length > 2048) {
    erro(
      ctx,
      caminho,
      "imagem_invalida",
      "A imagem precisa ser um endereço https:// (até 2048 caracteres).",
    );
    return null;
  }
  try {
    const u = new URL(v.trim());
    if (u.protocol === "https:") return u.toString();
  } catch {
    /* cai no erro */
  }
  erro(ctx, caminho, "imagem_invalida", `"${v}" não é um endereço https:// válido.`);
  return null;
}

function lerOrdem(ctx: Ctx, v: unknown, caminho: string): number | null {
  if (v === undefined || v === null) return null;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > 10000) {
    erro(ctx, caminho, "ordem_invalida", "A ordem precisa ser um número inteiro de 0 a 10000.");
    return null;
  }
  return v;
}

function lerItem(ctx: Ctx, raw: unknown, caminho: string): ItemNormalizado | null {
  if (!ehObjeto(raw)) {
    erro(ctx, caminho, "item_invalido", 'Deveria ser um item com "nome" e preço.');
    return null;
  }
  camposDesconhecidos(ctx, raw, CAMPOS_ITEM, caminho);
  const antes = ctx.erros.length;
  const nome = lerNome(ctx, raw.nome, caminho);
  const rotulo = nome ?? undefined;

  if (raw.preco_ilegivel === true) {
    erro(
      ctx,
      `${caminho}.preco_centavos`,
      "preco_ilegivel",
      "O preço não pôde ser lido no material original. Confirme com o lojista — o item NÃO foi incluído com preço zero.",
      rotulo,
    );
  }

  const preco = lerPrecoDoItem(raw);
  let precoCentavos: number | null = null;
  if (preco && !preco.ok) {
    erro(ctx, `${caminho}.preco_centavos`, "preco_invalido", preco.motivo, rotulo);
  } else if (preco?.ok) {
    precoCentavos = preco.centavos;
  }

  let porTamanho: Record<string, number> | null = null;
  if (raw.precos_por_tamanho_centavos !== undefined && raw.precos_por_tamanho_centavos !== null) {
    if (!ehObjeto(raw.precos_por_tamanho_centavos)) {
      erro(
        ctx,
        `${caminho}.precos_por_tamanho_centavos`,
        "tamanhos_invalidos",
        'Use { "Média": 4590, "Grande": 5490 } (centavos).',
        rotulo,
      );
    } else {
      porTamanho = {};
      for (const [tam, valor] of Object.entries(raw.precos_por_tamanho_centavos)) {
        const l = lerCentavos(valor);
        if (!tam.trim()) {
          erro(
            ctx,
            `${caminho}.precos_por_tamanho_centavos`,
            "tamanho_sem_nome",
            "Tamanho sem nome.",
            rotulo,
          );
        } else if (!l.ok) {
          erro(
            ctx,
            `${caminho}.precos_por_tamanho_centavos.${tam}`,
            "preco_invalido",
            l.motivo,
            rotulo,
          );
        } else {
          porTamanho[tam.trim()] = l.centavos;
        }
      }
      if (Object.keys(porTamanho).length === 0) porTamanho = null;
    }
  }

  if (
    precoCentavos === null &&
    !porTamanho &&
    raw.preco_ilegivel !== true &&
    !(preco && !preco.ok)
  ) {
    erro(
      ctx,
      `${caminho}.preco_centavos`,
      "preco_ausente",
      "Falta o preço. Informe preco_centavos (ou preços por tamanho). Se o preço não estiver no material, marque preco_ilegivel: true.",
      rotulo,
    );
  }

  let ingredientes: string[] | null = null;
  if (raw.ingredientes !== undefined && raw.ingredientes !== null) {
    if (!Array.isArray(raw.ingredientes) || raw.ingredientes.some((i) => typeof i !== "string")) {
      erro(ctx, `${caminho}.ingredientes`, "ingredientes_invalidos", "Lista de textos.", rotulo);
    } else if (raw.ingredientes.length > 40) {
      erro(
        ctx,
        `${caminho}.ingredientes`,
        "ingredientes_demais",
        "No máximo 40 ingredientes.",
        rotulo,
      );
    } else {
      ingredientes = (raw.ingredientes as string[]).map((i) => i.trim()).filter(Boolean);
    }
  }

  if (raw.disponivel !== undefined && typeof raw.disponivel !== "boolean") {
    erro(ctx, `${caminho}.disponivel`, "tipo_invalido", "Use true ou false.", rotulo);
  }

  const ref = lerRef(ctx, raw.ref, caminho);
  const descricao = lerTexto(ctx, raw.descricao, `${caminho}.descricao`);
  const imagemUrl = lerImagem(ctx, raw.imagem_url, `${caminho}.imagem_url`);
  const ordem = lerOrdem(ctx, raw.ordem, `${caminho}.ordem`);

  if (ctx.erros.length > antes || !nome) return null;
  return {
    ref,
    nome,
    descricao,
    precoCentavos,
    precosPorTamanhoCentavos: porTamanho,
    ingredientes,
    imagemUrl,
    disponivel: typeof raw.disponivel === "boolean" ? raw.disponivel : null,
    ordem,
  };
}

function lerLista(ctx: Ctx, raw: unknown, caminho: string): ItemNormalizado[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    erro(ctx, caminho, "lista_invalida", "Deveria ser uma lista [ ].");
    return [];
  }
  const itens: ItemNormalizado[] = [];
  raw.forEach((r, i) => {
    const item = lerItem(ctx, r, `${caminho}[${i}]`);
    if (item) itens.push(item);
  });
  repetidos(ctx, itens, caminho);
  return itens;
}

function repetidos(ctx: Ctx, itens: { nome: string; ref: string | null }[], caminho: string) {
  const nomes = new Set<string>();
  const refs = new Set<string>();
  for (const it of itens) {
    const k = chaveDoNome(it.nome);
    if (nomes.has(k)) {
      erro(
        ctx,
        caminho,
        "nome_repetido",
        `"${it.nome}" aparece mais de uma vez na mesma lista.`,
        it.nome,
      );
    }
    nomes.add(k);
    if (it.ref) {
      if (refs.has(it.ref))
        erro(ctx, caminho, "ref_repetida", `ref "${it.ref}" repetida.`, it.nome);
      refs.add(it.ref);
    }
  }
}

function lerTamanhos(ctx: Ctx, raw: unknown): TamanhoNormalizado[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    erro(ctx, "tamanhos", "lista_invalida", "Deveria ser uma lista [ ].");
    return [];
  }
  const saida: TamanhoNormalizado[] = [];
  raw.forEach((r, i) => {
    const caminho = `tamanhos[${i}]`;
    if (!ehObjeto(r)) {
      erro(ctx, caminho, "item_invalido", "Deveria ser um tamanho com nome e preço.");
      return;
    }
    camposDesconhecidos(ctx, r, CAMPOS_TAMANHO, caminho);
    const antes = ctx.erros.length;
    const nome = lerNome(ctx, r.nome, caminho);
    const preco = lerPrecoDoItem(r);
    if (!preco)
      erro(
        ctx,
        `${caminho}.preco_centavos`,
        "preco_ausente",
        "Falta o preço do tamanho.",
        nome ?? undefined,
      );
    else if (!preco.ok)
      erro(ctx, `${caminho}.preco_centavos`, "preco_invalido", preco.motivo, nome ?? undefined);
    const inteiro = (v: unknown, campo: string, min: number, max: number) => {
      if (v === undefined || v === null) return null;
      if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) {
        erro(ctx, `${caminho}.${campo}`, "valor_invalido", `Inteiro de ${min} a ${max}.`);
        return null;
      }
      return v;
    };
    const fatias = inteiro(r.fatias, "fatias", 1, 64);
    const maxSabores = inteiro(r.max_sabores, "max_sabores", 1, 8) ?? 1;
    const ref = lerRef(ctx, r.ref, caminho);
    const ordem = lerOrdem(ctx, r.ordem, `${caminho}.ordem`);
    if (ctx.erros.length > antes || !nome || !preco?.ok) return;
    saida.push({ ref, nome, precoCentavos: preco.centavos, fatias, maxSabores, ordem });
  });
  repetidos(ctx, saida, "tamanhos");
  return saida;
}

export function contarRegistros(c: CardapioNormalizado): number {
  return (
    c.tamanhos.length +
    c.categorias.length +
    c.categorias.reduce((s, cat) => s + cat.itens.length, 0) +
    c.bebidas.length +
    c.bordas.length +
    c.adicionais.length
  );
}

/** Confere o cardápio enviado pelo Muse. Não grava nada. */
export function conferirCardapio(raw: unknown): ConferenciaDoCardapio {
  const ctx: Ctx = { erros: [], avisos: [] };
  const vazio: CardapioNormalizado = {
    categorias: [],
    bebidas: [],
    bordas: [],
    adicionais: [],
    tamanhos: [],
  };
  if (!ehObjeto(raw)) {
    erro(ctx, "", "cardapio_invalido", "O cardápio precisa ser um objeto JSON.");
    return { ok: false, cardapio: vazio, erros: ctx.erros, avisos: [], total: 0 };
  }
  camposDesconhecidos(ctx, raw, CAMPOS_RAIZ, "cardapio");

  const tamanhos = lerTamanhos(ctx, raw.tamanhos);
  const categorias: CategoriaNormalizada[] = [];
  if (raw.categorias !== undefined && raw.categorias !== null) {
    if (!Array.isArray(raw.categorias)) {
      erro(ctx, "categorias", "lista_invalida", "Deveria ser uma lista [ ].");
    } else {
      raw.categorias.forEach((c, i) => {
        const caminho = `categorias[${i}]`;
        if (!ehObjeto(c)) {
          erro(
            ctx,
            caminho,
            "categoria_invalida",
            'Deveria ser uma categoria com "nome" e "itens".',
          );
          return;
        }
        camposDesconhecidos(ctx, c, CAMPOS_CATEGORIA, caminho);
        const nome = lerNome(ctx, c.nome, caminho);
        const itens = lerLista(ctx, c.itens, `${caminho}.itens`);
        if (c.pizza !== undefined && typeof c.pizza !== "boolean") {
          erro(ctx, `${caminho}.pizza`, "tipo_invalido", "Use true ou false.");
        }
        const ref = lerRef(ctx, c.ref, caminho);
        const descricao = lerTexto(ctx, c.descricao, `${caminho}.descricao`);
        const imagemUrl = lerImagem(ctx, c.imagem_url, `${caminho}.imagem_url`);
        const ordem = lerOrdem(ctx, c.ordem, `${caminho}.ordem`);
        if (!nome) return;
        categorias.push({ ref, nome, descricao, imagemUrl, pizza: c.pizza === true, ordem, itens });
      });
      repetidos(ctx, categorias, "categorias");
    }
  }

  const cardapio: CardapioNormalizado = {
    tamanhos,
    categorias,
    bebidas: lerLista(ctx, raw.bebidas, "bebidas"),
    bordas: lerLista(ctx, raw.bordas, "bordas"),
    adicionais: lerLista(ctx, raw.adicionais, "adicionais"),
  };

  // Preço por tamanho precisa apontar para um tamanho que existe.
  const nomesDeTamanho = new Set(tamanhos.map((t) => chaveDoNome(t.nome)));
  if (tamanhos.length > 0) {
    for (const [i, cat] of cardapio.categorias.entries()) {
      for (const [j, item] of cat.itens.entries()) {
        for (const tam of Object.keys(item.precosPorTamanhoCentavos ?? {})) {
          if (!nomesDeTamanho.has(chaveDoNome(tam))) {
            erro(
              ctx,
              `categorias[${i}].itens[${j}].precos_por_tamanho_centavos.${tam}`,
              "tamanho_inexistente",
              `O tamanho "${tam}" não está na lista "tamanhos" (${tamanhos.map((t) => t.nome).join(", ")}).`,
              item.nome,
            );
          }
        }
      }
    }
  }

  const total = contarRegistros(cardapio);
  if (total > MAX_REGISTROS) {
    erro(
      ctx,
      "",
      "limite_excedido",
      `${total} registros; o limite por envio é ${MAX_REGISTROS}. Divida em partes.`,
    );
  }
  if (total === 0 && ctx.erros.length === 0) {
    erro(
      ctx,
      "",
      "cardapio_vazio",
      "Nenhuma categoria, item, bebida, borda, adicional ou tamanho.",
    );
  }
  const gratis = [...cardapio.categorias.flatMap((c) => c.itens), ...cardapio.bebidas].filter(
    (i) => i.precoCentavos === 0,
  );
  if (gratis.length) {
    ctx.avisos.push(
      `Itens com preço R$ 0,00 (aparecerão de graça): ${gratis.map((g) => g.nome).join(", ")}.`,
    );
  }
  return { ok: ctx.erros.length === 0, cardapio, erros: ctx.erros, avisos: ctx.avisos, total };
}

/** Confere um item avulso (usado pela ação "criar"). */
export function conferirItemAvulso(
  raw: unknown,
  caminho: string,
): { item: ItemNormalizado | null; erros: ErroDeItem[] } {
  const ctx: Ctx = { erros: [], avisos: [] };
  const item = lerItem(ctx, raw, caminho);
  return { item, erros: ctx.erros };
}
