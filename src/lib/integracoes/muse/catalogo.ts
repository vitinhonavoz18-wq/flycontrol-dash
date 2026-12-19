/**
 * O cardápio de UMA loja, do jeito que a integração trabalha.
 *
 * Funções puras: recebem as linhas já lidas do banco e montam a "foto" do
 * cardápio — com o identificador, a referência estável (`ref`) e a versão
 * (`updated_at`) de cada item. A versão é o que permite perceber que o
 * lojista mexeu no mesmo item enquanto o Muse também mexia.
 */

import { chaveDeNome } from "@/lib/pizza/motorDePreco";
import { reaisParaCentavos } from "./dinheiro";

export type Entidade = "category" | "product" | "extra" | "pizza_size" | "combo";
export type Tipo = "categoria" | "produto" | "bebida" | "borda" | "adicional" | "tamanho" | "combo";

export const TABELA_DA_ENTIDADE: Record<Entidade, string> = {
  category: "menu_categories",
  product: "menu_products",
  extra: "menu_extras",
  pizza_size: "pizzeria_pizza_sizes",
  combo: "combos",
};

export type ItemDoCatalogo = {
  id: string;
  entidade: Entidade;
  tipo: Tipo;
  ref: string | null;
  nome: string;
  categoriaId: string | null;
  categoriaNome: string | null;
  /** Centavos. Nulo só em categoria. */
  precoCentavos: number | null;
  /** Chave = nome normalizado do tamanho ("grande"); valor em centavos. */
  precosPorTamanhoCentavos: Record<string, number> | null;
  ativo: boolean;
  disponivel: boolean;
  descricao: string | null;
  imagemUrl: string | null;
  ingredientes: string[] | null;
  ordem: number | null;
  pizza: boolean;
  externalId: string | null;
  versao: string | null;
  /** Linha original (para montar o envio ao site sem perder campo). */
  linha: Record<string, unknown>;
};

export type Catalogo = { lojaId: string; itens: ItemDoCatalogo[] };

export type LinhasDoCardapio = {
  categorias: Record<string, unknown>[];
  produtos: Record<string, unknown>[];
  extras: Record<string, unknown>[];
  tamanhos: Record<string, unknown>[];
  combos: Record<string, unknown>[];
  refs: { entity: string; ref: string; entity_id: string }[];
};

function lerMapa(v: unknown): Record<string, number> | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const saida: Record<string, number> = {};
  for (const [k, n] of Object.entries(v as Record<string, unknown>)) {
    if (typeof n === "number" && Number.isFinite(n)) saida[k] = Math.round(n);
  }
  return Object.keys(saida).length ? saida : null;
}

const s = (v: unknown) => (typeof v === "string" && v ? v : null);

export function montarCatalogo(lojaId: string, l: LinhasDoCardapio): Catalogo {
  const refDe = new Map<string, string>();
  for (const r of l.refs) refDe.set(`${r.entity}:${r.entity_id}`, r.ref);
  const nomeCat = new Map<string, string>();
  for (const c of l.categorias) nomeCat.set(String(c.id), String(c.name ?? ""));

  const base = (row: Record<string, unknown>, entidade: Entidade) => ({
    id: String(row.id),
    entidade,
    ref: refDe.get(`${entidade}:${row.id}`) ?? null,
    nome: String(row.name ?? ""),
    descricao: s(row.description),
    imagemUrl: s(row.image_url),
    externalId: s(row.external_id),
    versao: s(row.updated_at),
    linha: row,
  });

  const itens: ItemDoCatalogo[] = [];
  for (const c of l.categorias) {
    itens.push({
      ...base(c, "category"),
      tipo: "categoria",
      categoriaId: null,
      categoriaNome: null,
      precoCentavos: null,
      precosPorTamanhoCentavos: null,
      ativo: c.active !== false,
      disponivel: true,
      ingredientes: null,
      ordem: typeof c.order_index === "number" ? c.order_index : null,
      pizza: c.is_pizza === true,
    });
  }
  for (const t of l.tamanhos) {
    itens.push({
      ...base(t, "pizza_size"),
      tipo: "tamanho",
      categoriaId: null,
      categoriaNome: null,
      precoCentavos: reaisParaCentavos(t.price),
      precosPorTamanhoCentavos: null,
      ativo: t.active !== false,
      disponivel: true,
      ingredientes: null,
      ordem: typeof t.sort_order === "number" ? t.sort_order : null,
      pizza: false,
    });
  }
  for (const p of l.produtos) {
    const catId = s(p.category_id);
    itens.push({
      ...base(p, "product"),
      tipo: p.product_type === "beverage" ? "bebida" : "produto",
      categoriaId: catId,
      categoriaNome: catId ? (nomeCat.get(catId) ?? null) : null,
      precoCentavos: reaisParaCentavos(p.price),
      precosPorTamanhoCentavos: lerMapa(p.pizza_size_prices_cents),
      ativo: p.active !== false,
      disponivel: p.available !== false,
      ingredientes: Array.isArray(p.ingredients) ? (p.ingredients as string[]) : null,
      ordem: null,
      pizza: false,
    });
  }
  for (const e of l.extras) {
    itens.push({
      ...base(e, "extra"),
      tipo: e.extra_type === "borda" ? "borda" : "adicional",
      categoriaId: null,
      categoriaNome: null,
      precoCentavos: reaisParaCentavos(e.price),
      precosPorTamanhoCentavos: lerMapa(e.pizza_size_prices_cents),
      ativo: e.active !== false,
      disponivel: true,
      ingredientes: null,
      ordem: null,
      pizza: false,
    });
  }
  for (const c of l.combos) {
    itens.push({
      ...base(c, "combo"),
      tipo: "combo",
      categoriaId: null,
      categoriaNome: null,
      precoCentavos: reaisParaCentavos(c.combo_price),
      precosPorTamanhoCentavos: null,
      ativo: c.active !== false,
      disponivel: true,
      ingredientes: null,
      ordem: null,
      pizza: false,
    });
  }
  return { lojaId, itens };
}

/** Visível para o cliente? (produto pausado ou arquivado não aparece) */
export function visivel(item: Pick<ItemDoCatalogo, "ativo" | "disponivel">): boolean {
  return item.ativo && item.disponivel;
}

/** Resumo da versão do cardápio inteiro: muda se QUALQUER item mudar. */
export async function impressaoDoCatalogo(c: Catalogo): Promise<string> {
  const base = c.itens
    .map((i) => `${i.entidade}:${i.id}:${i.versao ?? ""}`)
    .sort()
    .join("|");
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`${c.lojaId}|${base}`),
  );
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** O que a API devolve sobre um item (sem campos internos). */
export function itemParaApi(i: ItemDoCatalogo, tamanhos: ItemDoCatalogo[]) {
  const nomeDoTamanho = new Map(tamanhos.map((t) => [chaveDeNome(t.nome), t.nome]));
  return {
    id: i.id,
    ref: i.ref,
    tipo: i.tipo,
    nome: i.nome,
    categoria: i.categoriaId ? { id: i.categoriaId, nome: i.categoriaNome } : null,
    preco_centavos: i.precoCentavos,
    precos_por_tamanho_centavos: i.precosPorTamanhoCentavos
      ? Object.fromEntries(
          Object.entries(i.precosPorTamanhoCentavos).map(([k, v]) => [
            nomeDoTamanho.get(k) ?? k,
            v,
          ]),
        )
      : null,
    ativo: i.ativo,
    disponivel: i.disponivel,
    visivel_no_cardapio: visivel(i),
    descricao: i.descricao,
    imagem_url: i.imagemUrl,
    ingredientes: i.ingredientes,
    ordem: i.ordem,
    ...(i.tipo === "categoria" ? { pizza: i.pizza } : {}),
    publicado_no_site: !!i.externalId,
    versao: i.versao,
  };
}
