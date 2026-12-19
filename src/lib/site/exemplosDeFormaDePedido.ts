/**
 * Produtos de EXEMPLO para a prévia da forma de pedido.
 *
 * Só aparecem na prévia do painel quando a loja ainda não tem produto que se
 * encaixe no nicho escolhido — e sempre com o selo "Exemplo". Nunca são
 * gravados, nunca vão para o site e nunca viram pedido. É o cardápio de
 * plástico na vitrine: mostra como fica, mas ninguém come.
 */
import {
  catalogoDasLinhas,
  formaDoPlano,
  MODELOS,
  sugerirMapeamento,
  type CatalogoDaLoja,
  type FormaDePedido,
  type Nicho,
  type PlanoDeMapeamento,
} from "./formaDePedido";

const PRODUTOS: Record<Nicho, [string, number][]> = {
  pizzaria: [
    ["Calabresa", 0],
    ["Muçarela", 0],
    ["Frango com Catupiry", 0],
  ],
  acai: [["Açaí na tigela", 14]],
  hamburgueria: [
    ["X-Burger", 22],
    ["X-Bacon", 27],
  ],
  japones: [
    ["Combinado salmão", 49],
    ["Temaki filadélfia", 28],
  ],
  restaurante: [
    ["Marmita do dia", 22],
    ["Prato executivo", 29],
  ],
  pastelaria: [
    ["Pastel de carne", 9],
    ["Coxinha", 7],
  ],
  doceria: [["Bolo de chocolate (kg)", 90]],
  bebidas: [
    ["Cerveja lata 350 ml", 5],
    ["Refrigerante 2 L", 12],
  ],
  mercado: [
    ["Banana prata kg", 6.99],
    ["Arroz 5 kg", 28],
  ],
  farmacia: [
    ["Dipirona 500 mg", 9],
    ["Ração para cães 3 kg", 49],
  ],
  cafeteria: [
    ["Cappuccino", 9],
    ["Pão de queijo", 5],
  ],
  generico: [["Produto exemplo", 20]],
};

/** Prefixo dos códigos de exemplo: nada com ele pode ser gravado. */
export const PREFIXO_DE_EXEMPLO = "exemplo-";

export function ehExemplo(id: string): boolean {
  return id.startsWith(PREFIXO_DE_EXEMPLO);
}

export function catalogoDeExemplo(nicho: Nicho): CatalogoDaLoja {
  const cat = `${PREFIXO_DE_EXEMPLO}cat-${nicho}`;
  const ehPizza = nicho === "pizzaria";
  return catalogoDasLinhas({
    categorias: [{ id: cat, name: `${MODELOS[nicho].nome.split(" /")[0]} (exemplo)` }],
    produtos: PRODUTOS[nicho].map(([name, price], i) => ({
      id: `${PREFIXO_DE_EXEMPLO}p-${nicho}-${i}`,
      name,
      price,
      category_id: cat,
      product_type: ehPizza ? "flavor" : "standard",
      ingredients: nicho === "hamburgueria" ? ["Cebola", "Tomate", "Alface", "Picles"] : [],
      pizza_size_prices_cents: ehPizza && i === 2 ? { broto: 3500, grande: 6200 } : undefined,
    })),
    tamanhos: ehPizza
      ? [
          { id: `${PREFIXO_DE_EXEMPLO}t-broto`, name: "Broto", price: 32, max_flavors: 1 },
          { id: `${PREFIXO_DE_EXEMPLO}t-grande`, name: "Grande", price: 55, max_flavors: 2 },
        ]
      : [],
    complementos: ehPizza
      ? [
          { id: `${PREFIXO_DE_EXEMPLO}e-cat`, name: "Catupiry", extra_type: "borda", price: 10 },
          { id: `${PREFIXO_DE_EXEMPLO}e-bacon`, name: "Bacon", extra_type: "adicional", price: 6 },
        ]
      : [
          {
            id: `${PREFIXO_DE_EXEMPLO}e-1`,
            name: "Adicional exemplo",
            extra_type: "adicional",
            price: 3,
          },
        ],
  });
}

export type PreviaPreparada = {
  /** O catálogo mostrado na prévia (o real, mais exemplos se faltar produto). */
  catalogo: CatalogoDaLoja;
  /** A forma proposta (ainda NÃO gravada). */
  forma: FormaDePedido;
  /** O plano de mapeamento das categorias REAIS (o que será gravado). */
  plano: PlanoDeMapeamento;
  usaExemplos: boolean;
};

/**
 * Monta a prévia de um nicho: a forma proposta com as trocas que o lojista
 * fez na revisão, sobre o cardápio real. Se nenhum produto real cai no fluxo
 * do nicho, entra um cardápio de exemplo marcado — só na prévia. A forma
 * devolvida para GRAVAR é a do plano real (`formaParaGravar`), sem exemplos.
 */
export function prepararPrevia(
  nicho: Nicho,
  catalogoReal: CatalogoDaLoja,
  opcoes: { agora: Date; trocas?: Record<string, Nicho>; anterior?: FormaDePedido | null },
): PreviaPreparada {
  const plano = sugerirMapeamento(nicho, catalogoReal);
  const forma = formaDoPlano(plano, {
    agora: opcoes.agora,
    origem: "painel",
    trocas: opcoes.trocas,
    anterior: opcoes.anterior,
  });
  const temNoFluxo =
    nicho === "generico" ||
    catalogoReal.produtos.some((p) => p.categoriaId && forma.categorias[p.categoriaId] === nicho);
  if (temNoFluxo) return { catalogo: catalogoReal, forma, plano, usaExemplos: false };
  const ex = catalogoDeExemplo(nicho);
  const categoriasDeExemplo = Object.fromEntries(ex.categorias.map((c) => [c.id, nicho]));
  const porPeso = ex.produtos.filter((p) => /kg/i.test(p.nome)).map((p) => p.id);
  return {
    catalogo: {
      categorias: [...ex.categorias, ...catalogoReal.categorias],
      produtos: [...ex.produtos, ...catalogoReal.produtos],
      tamanhos: catalogoReal.tamanhos.length ? catalogoReal.tamanhos : ex.tamanhos,
      complementos: catalogoReal.complementos.length ? catalogoReal.complementos : ex.complementos,
    },
    forma: {
      ...forma,
      categorias: { ...forma.categorias, ...categoriasDeExemplo },
      regras: {
        ...forma.regras,
        produtos_por_peso: [...(forma.regras.produtos_por_peso ?? []), ...porPeso],
      },
    },
    plano,
    usaExemplos: true,
  };
}

/** A forma que vai para o banco: sem nenhum código de exemplo. */
export function formaParaGravar(previa: PreviaPreparada): FormaDePedido {
  const f = previa.forma;
  return {
    ...f,
    categorias: Object.fromEntries(Object.entries(f.categorias).filter(([id]) => !ehExemplo(id))),
    regras: {
      ...f.regras,
      ...(f.regras.produtos_por_peso
        ? { produtos_por_peso: f.regras.produtos_por_peso.filter((id) => !ehExemplo(id)) }
        : {}),
    },
  };
}
