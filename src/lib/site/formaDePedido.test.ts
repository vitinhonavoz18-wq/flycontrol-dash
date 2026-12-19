import { describe, expect, it } from "vitest";
import {
  catalogoDasLinhas,
  conferirFormaDePedido,
  conferirRegistroDaMontagem,
  etapasEfetivas,
  fichaDoItem,
  formaDoPlano,
  lerFormaDePedido,
  MODELOS,
  montarItem,
  nichoDaCategoria,
  NICHOS,
  registrarMontagem,
  sugerirMapeamento,
  type CatalogoDaLoja,
  type FormaDePedido,
  type Nicho,
} from "./formaDePedido";

// ---------------------------------------------------------------------------
// Uma loja de mentira com um pouco de tudo (fixture; nenhuma loja real)
// ---------------------------------------------------------------------------

const catalogo: CatalogoDaLoja = catalogoDasLinhas({
  categorias: [
    { id: "c-pizza", name: "Pizzas Salgadas" },
    { id: "c-acai", name: "Açaí" },
    { id: "c-lanche", name: "Lanches" },
    { id: "c-beb", name: "Bebidas" },
    { id: "c-doce", name: "Bolos" },
    { id: "c-horti", name: "Hortifruti" },
    { id: "c-outros", name: "Diversos" },
  ],
  produtos: [
    {
      id: "p-calab",
      name: "Calabresa",
      category_id: "c-pizza",
      price: 0,
      product_type: "flavor",
      pizza_size_prices_cents: { grande: 5000, broto: 3000 },
    },
    {
      id: "p-camarao",
      name: "Camarão",
      category_id: "c-pizza",
      price: 0,
      product_type: "flavor",
      pizza_size_prices_cents: { grande: 7000, broto: 4500 },
    },
    { id: "p-mussa", name: "Muçarela", category_id: "c-pizza", price: 0, product_type: "flavor" },
    {
      id: "p-esgot",
      name: "Portuguesa",
      category_id: "c-pizza",
      price: 0,
      product_type: "flavor",
      active: false,
    },
    {
      id: "p-acai",
      name: "Açaí tradicional",
      category_id: "c-acai",
      price: 15,
      product_type: "standard",
    },
    {
      id: "p-xbacon",
      name: "X-Bacon",
      category_id: "c-lanche",
      price: 25.9,
      product_type: "standard",
      ingredients: ["Cebola", "Tomate", "Alface"],
    },
    {
      id: "p-coca",
      name: "Coca-Cola lata",
      category_id: "c-beb",
      price: 6,
      product_type: "beverage",
    },
    {
      id: "p-bolo",
      name: "Bolo de chocolate (kg)",
      category_id: "c-doce",
      price: 80,
      product_type: "standard",
    },
    {
      id: "p-banana",
      name: "Banana prata kg",
      category_id: "c-horti",
      price: 6.99,
      product_type: "standard",
    },
    { id: "p-avulso", name: "Produto sem categoria", category_id: null, price: 10 },
    { id: "p-div", name: "Chaveiro", category_id: "c-outros", price: 5 },
  ],
  tamanhos: [
    { id: "t-broto", name: "Broto", price: 30, max_flavors: 1, sort_order: 1 },
    { id: "t-grande", name: "Grande", price: 50, max_flavors: 2, sort_order: 2 },
    { id: "t-gig", name: "Gigante", price: 80, max_flavors: 4, sort_order: 3, active: false },
  ],
  complementos: [
    { id: "e-cat", name: "Catupiry", extra_type: "borda", price: 10 },
    { id: "e-ched", name: "Cheddar", extra_type: "borda", price: 12, active: false },
    { id: "e-bacon", name: "Bacon", extra_type: "adicional", price: 5, max_quantity: 2 },
    { id: "e-granola", name: "Granola", extra_type: "adicional", price: 0 },
    { id: "e-banana", name: "Banana", extra_type: "adicional", price: 0 },
    { id: "e-pacoca", name: "Paçoca", extra_type: "adicional", price: 0 },
    { id: "e-leite", name: "Leite em pó", extra_type: "adicional", price: 0 },
    { id: "e-nutella", name: "Nutella", extra_type: "adicional", price: 6 },
  ],
});

const produto = (id: string) => catalogo.produtos.find((p) => p.id === id)!;
const AGORA = new Date(Date.UTC(2026, 11, 19, 12, 0));

function forma(nicho: Nicho, extra: Partial<FormaDePedido> = {}): FormaDePedido {
  const plano = sugerirMapeamento(nicho, catalogo);
  return { ...formaDoPlano(plano, { agora: AGORA, origem: "painel" }), ...extra };
}

function ficha(f: FormaDePedido | null, nicho: Nicho, produtoId: string) {
  return fichaDoItem(f, nicho, produto(produtoId), catalogo);
}

// ---------------------------------------------------------------------------

describe("modelos", () => {
  it("existem os 12 nichos pedidos, todos com observação e sem preço inventado", () => {
    expect(NICHOS).toHaveLength(12);
    for (const n of NICHOS) {
      const m = MODELOS[n];
      expect(m.nicho).toBe(n);
      expect(m.etapas.some((e) => e.tipo === "observacao")).toBe(true);
      for (const e of m.etapas) for (const o of e.opcoes ?? []) expect(o.precoCentavos).toBe(0);
    }
  });

  it("receita/foto da farmácia nunca é obrigatória, nem se o lojista tentar", () => {
    const { problemas } = conferirFormaDePedido({
      nicho: "farmacia",
      ajustes: { farmacia: { receita: { obrigatoria: true } } },
    });
    expect(problemas.some((p) => p.campo === "ajustes.farmacia.receita.obrigatoria")).toBe(true);
    expect(etapasEfetivas(null, "farmacia").find((e) => e.id === "receita")!.obrigatoria).toBe(
      false,
    );
  });
});

describe("loja que nunca escolheu", () => {
  it("sem order_flow tudo é genérico (exatamente como hoje)", () => {
    expect(lerFormaDePedido({})).toBeNull();
    expect(lerFormaDePedido(null)).toBeNull();
    expect(lerFormaDePedido({ order_flow: { nicho: "inventado" } })).toBeNull();
    expect(nichoDaCategoria(null, "c-pizza")).toBe("generico");
    const r = montarItem(ficha(null, "generico", "p-div"), {});
    expect(r.ok).toBe(true);
    expect(r.precoUnitarioCentavos).toBe(500);
  });
});

describe("pizzaria", () => {
  const f = forma("pizzaria");
  const fp = ficha(f, "pizzaria", "p-calab");

  it("monta meio a meio com preço do sabor mais caro, borda e adicionais", () => {
    const r = montarItem(fp, {
      selecoes: {
        tamanho: [{ id: "t-grande" }],
        borda: [{ id: "e-cat" }],
        adicionais: [{ id: "e-bacon", quantidade: 2 }],
      },
      sabores: [{ id: "p-calab" }, { id: "p-camarao" }],
      observacao: "bem assada",
    });
    expect(r.erros).toEqual([]);
    expect(r.precoBaseCentavos).toBe(7000); // maior: camarão
    expect(r.precoUnitarioCentavos).toBe(7000 + 1000 + 1000);
    expect(r.descricao).toContain("1/2 Calabresa + 1/2 Camarão");
    expect(r.descricao).toContain("Borda recheada: Catupiry");
    expect(r.descricao).toContain("2x Bacon");
    expect(r.descricao).toContain("Observação: bem assada");
  });

  it("preço pela média quando o lojista escolhe a média", () => {
    const media = ficha(
      forma("pizzaria", { regras: { regra_preco_sabores: "media_ponderada" } }),
      "pizzaria",
      "p-calab",
    );
    const r = montarItem(media, {
      selecoes: { tamanho: [{ id: "t-grande" }] },
      sabores: [{ id: "p-calab" }, { id: "p-camarao" }],
    });
    expect(r.ok).toBe(true);
    expect(r.precoBaseCentavos).toBe(6000);
  });

  it("sabor sem preço próprio usa o preço do tamanho", () => {
    const r = montarItem(fp, {
      selecoes: { tamanho: [{ id: "t-broto" }] },
      sabores: [{ id: "p-mussa" }],
    });
    expect(r.precoUnitarioCentavos).toBe(3000);
  });

  it("recusa sem tamanho, acima do limite e sabor indisponível — sem apagar as escolhas", () => {
    const semTamanho = montarItem(fp, { sabores: [{ id: "p-calab" }] });
    expect(semTamanho.ok).toBe(false);
    expect(semTamanho.erros.map((e) => e.codigo)).toContain("sem_tamanho");

    const demais = montarItem(fp, {
      selecoes: { tamanho: [{ id: "t-broto" }] },
      sabores: [{ id: "p-calab" }, { id: "p-camarao" }],
    });
    expect(demais.erros.map((e) => e.codigo)).toContain("sabores_demais");

    const esgotado = montarItem(fp, {
      selecoes: { tamanho: [{ id: "t-grande" }] },
      sabores: [{ id: "p-esgot" }],
    });
    expect(esgotado.erros.map((e) => e.codigo)).toContain("sabor_indisponivel");

    const bordaOff = montarItem(fp, {
      selecoes: { tamanho: [{ id: "t-grande" }], borda: [{ id: "e-ched" }] },
      sabores: [{ id: "p-calab" }],
    });
    expect(bordaOff.erros.map((e) => e.codigo)).toContain("opcao_indisponivel");
  });

  it("frações máximas configuráveis (1 a 4) e tamanho inativo não selecionável", () => {
    const uma = ficha(forma("pizzaria", { regras: { max_fracoes: 1 } }), "pizzaria", "p-calab");
    const r = montarItem(uma, {
      selecoes: { tamanho: [{ id: "t-grande" }] },
      sabores: [{ id: "p-calab" }, { id: "p-camarao" }],
    });
    expect(r.erros.map((e) => e.codigo)).toContain("sabores_demais");
    const gig = montarItem(fp, {
      selecoes: { tamanho: [{ id: "t-gig" }] },
      sabores: [{ id: "p-calab" }],
    });
    expect(gig.erros.map((e) => e.codigo)).toContain("opcao_indisponivel");
  });
});

describe("açaí", () => {
  const fa = ficha(forma("acai"), "acai", "p-acai");

  it("até 3 acompanhamentos incluídos, adicionais pagos somam", () => {
    const r = montarItem(fa, {
      selecoes: {
        tamanho: [{ id: "t-grande" }],
        base: [{ id: "e-cat" }],
        acompanhamentos: [{ id: "e-granola" }, { id: "e-banana" }, { id: "e-pacoca" }],
        adicionais: [{ id: "e-nutella" }],
      },
    });
    expect(r.erros).toEqual([]);
    // Tamanho da loja com preço: vale o preço do tamanho (R$ 50) + Nutella.
    expect(r.precoUnitarioCentavos).toBe(5000 + 600);
  });

  it("recusa o 4º acompanhamento e base faltando, mantendo o resto", () => {
    const r = montarItem(fa, {
      selecoes: {
        tamanho: [{ id: "t-grande" }],
        acompanhamentos: [
          { id: "e-granola" },
          { id: "e-banana" },
          { id: "e-pacoca" },
          { id: "e-leite" },
        ],
      },
    });
    const codigos = r.erros.map((e) => e.codigo);
    expect(codigos).toContain("maximo");
    expect(codigos).toContain("obrigatoria");
    expect(r.linhas.find((l) => l.etapa === "acompanhamentos")!.texto).toContain("Leite em pó");
  });

  it("lojista muda o limite para 4 e passa", () => {
    const f4 = ficha(
      forma("acai", { ajustes: { acai: { acompanhamentos: { max: 4 } } } }),
      "acai",
      "p-acai",
    );
    const r = montarItem(f4, {
      selecoes: {
        tamanho: [{ id: "t-grande" }],
        base: [{ id: "e-cat" }],
        acompanhamentos: [
          { id: "e-granola" },
          { id: "e-banana" },
          { id: "e-pacoca" },
          { id: "e-leite" },
        ],
      },
    });
    expect(r.ok).toBe(true);
  });
});

describe("hamburgueria", () => {
  const fh = ficha(forma("hamburgueria"), "hamburgueria", "p-xbacon");
  it("ponto, adicionais, retirar ingredientes e combo com bebida", () => {
    const ponto = fh.etapas.find((e) => e.id === "ponto")!.opcoes_resolvidas[1];
    const r = montarItem(fh, {
      selecoes: {
        ponto: [{ id: ponto.id }],
        adicionais: [{ id: "e-bacon" }],
        retirar: [{ id: "ingrediente:cebola" }],
        combo: [{ id: "p-coca" }],
      },
    });
    expect(r.erros).toEqual([]);
    expect(r.precoUnitarioCentavos).toBe(2590 + 500 + 600);
    expect(r.descricao).toContain("sem Cebola");
    expect(r.descricao).toContain("Ao ponto");
  });
  it("adicional acima da quantidade permitida é recusado", () => {
    const r = montarItem(fh, { selecoes: { adicionais: [{ id: "e-bacon", quantidade: 3 }] } });
    expect(r.erros.map((e) => e.codigo)).toContain("quantidade_da_opcao");
  });
});

describe("japonês, restaurante, pastelaria, bebidas, cafeteria", () => {
  it.each<[Nicho, string]>([
    ["japones", "p-div"],
    ["restaurante", "p-div"],
    ["pastelaria", "p-div"],
    ["bebidas", "p-coca"],
    ["cafeteria", "p-div"],
  ])("%s: item sem escolhas obrigatórias é válido e o preço é o do produto", (nicho, id) => {
    const r = montarItem(ficha(forma(nicho), nicho, id), {});
    expect(r.erros).toEqual([]);
    expect(r.precoUnitarioCentavos).toBe(produto(id).precoCentavos);
  });

  it("opção fixa com preço definido pelo lojista soma (dose extra / leite vegetal)", () => {
    const f = forma("cafeteria", {
      ajustes: { cafeteria: { leite: { opcoes: [{ nome: "Vegetal", precoCentavos: 300 }] } } },
    });
    const fc = ficha(f, "cafeteria", "p-div");
    const leite = fc.etapas.find((e) => e.id === "leite")!;
    expect(leite.opcoes_resolvidas.map((o) => o.nome)).toEqual(["Vegetal"]);
    const r = montarItem(fc, { selecoes: { leite: [{ id: leite.opcoes_resolvidas[0].id }] } });
    expect(r.precoUnitarioCentavos).toBe(500 + 300);
  });

  it("restaurante: guarnições com limite", () => {
    const fr = ficha(forma("restaurante"), "restaurante", "p-div");
    const g = fr.etapas.find((e) => e.id === "guarnicoes")!.opcoes_resolvidas;
    const r = montarItem(fr, {
      selecoes: { guarnicoes: g.slice(0, 4).map((o) => ({ id: o.id })) },
    });
    expect(r.erros.map((e) => e.codigo)).toContain("maximo");
  });
});

describe("doceria e mercado (peso, mensagem, data)", () => {
  it("bolo por kg: preço proporcional ao peso, aproximado, com mensagem e data", () => {
    const f = forma("doceria");
    expect(f.regras.produtos_por_peso).toContain("p-bolo");
    const fd = ficha(f, "doceria", "p-bolo");
    const r = montarItem(
      fd,
      {
        pesoGramas: 1500,
        textos: { mensagem: "Parabéns, Ana!" },
        agendamento: "2026-12-21T15:00",
      },
      { agora: AGORA },
    );
    expect(r.erros).toEqual([]);
    expect(r.precoUnitarioCentavos).toBe(12000);
    expect(r.pesoAproximado).toBe(true);
    expect(r.descricao).toContain("21/12/2026 às 15:00");
    expect(r.descricao).toContain("pode variar na pesagem");
  });

  it("recusa mensagem longa, data em cima da hora e peso fora do passo", () => {
    const fd = ficha(forma("doceria"), "doceria", "p-bolo");
    const r = montarItem(
      fd,
      { pesoGramas: 1200, textos: { mensagem: "x".repeat(41) }, agendamento: "2026-12-19T18:00" },
      { agora: AGORA },
    );
    const c = r.erros.map((e) => e.codigo);
    expect(c).toEqual(expect.arrayContaining(["peso_invalido", "texto_longo", "data_cedo_demais"]));
    const invalida = montarItem(
      fd,
      { pesoGramas: 1000, agendamento: "2026-02-31T10:00" },
      { agora: AGORA },
    );
    expect(invalida.erros.map((e) => e.codigo)).toContain("data_invalida");
  });

  it("mercado: banana por peso arredonda em centavos inteiros, com observação por item", () => {
    const fm = ficha(forma("mercado"), "mercado", "p-banana");
    expect(fm.porPeso).toBe(true);
    const r = montarItem(fm, { pesoGramas: 700, observacao: "mais verde" });
    expect(r.ok).toBe(true);
    expect(r.precoUnitarioCentavos).toBe(489); // 6,99 x 0,7 = 4,893
    expect(Number.isInteger(r.totalCentavos)).toBe(true);
    expect(r.descricao).toContain("mais verde");
  });

  it("produto de mercado vendido por unidade não pergunta peso", () => {
    const fm = ficha(forma("mercado"), "mercado", "p-div");
    expect(fm.porPeso).toBe(false);
    expect(montarItem(fm, {}).ok).toBe(true);
  });
});

describe("farmácia", () => {
  it("sem receita o pedido segue, com o aviso para a entrega", () => {
    const ff = ficha(forma("farmacia"), "farmacia", "p-div");
    const r = montarItem(ff, {});
    expect(r.ok).toBe(true);
    expect(r.descricao).toContain("apresentar na entrega");
    const com = montarItem(ff, { anexos: ["https://arquivos.exemplo/receita.jpg"] });
    expect(com.ok).toBe(true);
    expect(montarItem(ff, { anexos: ["javascript:alert(1)"] }).ok).toBe(false);
  });
});

describe("mapeamento com consentimento", () => {
  it("pizzaria: pizzas viram sabores, bebidas e açaí ficam nos seus fluxos, nada some", () => {
    const plano = sugerirMapeamento("pizzaria", catalogo);
    const d = Object.fromEntries(plano.categorias.map((c) => [c.categoriaId, c.destino]));
    expect(d["c-pizza"]).toBe("pizzaria");
    expect(d["c-beb"]).toBe("generico");
    expect(d["c-acai"]).toBe("acai");
    expect(d["c-outros"]).toBe("generico");
    expect(plano.removidos).toBe(0);
    expect(plano.noFluxo + plano.noGenerico).toBe(catalogo.produtos.length);
    expect(plano.explicacoes.join(" ")).toMatch(/SABORES/);
  });

  it("as trocas do lojista na revisão valem; categoria nova cai no genérico", () => {
    const plano = sugerirMapeamento("pizzaria", catalogo);
    const f = formaDoPlano(plano, {
      agora: AGORA,
      origem: "painel",
      trocas: { "c-acai": "generico" },
    });
    expect(f.categorias["c-acai"]).toBeUndefined();
    expect(nichoDaCategoria(f, "c-pizza")).toBe("pizzaria");
    expect(nichoDaCategoria(f, "categoria-criada-depois")).toBe("generico");
  });

  it("trocar de nicho mantém os ajustes anteriores; voltar ao genérico = sem forma", () => {
    const antes = forma("acai", { ajustes: { acai: { acompanhamentos: { max: 5 } } } });
    const depois = formaDoPlano(sugerirMapeamento("pizzaria", catalogo), {
      agora: AGORA,
      origem: "painel",
      anterior: antes,
    });
    expect(depois.ajustes.acai?.acompanhamentos?.max).toBe(5);
    expect(lerFormaDePedido({ order_flow: null })).toBeNull();
  });
});

describe("configuração", () => {
  it("guarda só o que conhece e aponta cada erro pelo campo", () => {
    const { forma: f, problemas } = conferirFormaDePedido({
      nicho: "acai",
      ajustes: { acai: { acompanhamentos: { min: 5, max: 2, x: 1 }, inexistente: {} } },
      regras: { max_fracoes: 9, regra_preco_sabores: "metade" },
      categorias: { "c-1": "acai", "c 2": "acai", "c-3": "marte" },
      lixo: true,
    });
    const campos = problemas.map((p) => p.campo);
    expect(campos).toEqual(
      expect.arrayContaining([
        "ajustes.acai.acompanhamentos.x",
        "ajustes.acai.acompanhamentos.min",
        "ajustes.acai.inexistente",
        "regras.max_fracoes",
        "regras.regra_preco_sabores",
        "categorias.c 2",
        "categorias.c-3",
      ]),
    );
    expect(f!.categorias).toEqual({ "c-1": "acai" });
  });

  it("etapa desativada some do fluxo", () => {
    const f = forma("hamburgueria", { ajustes: { hamburgueria: { ponto: { ativa: false } } } });
    expect(ficha(f, "hamburgueria", "p-xbacon").etapas.map((e) => e.id)).not.toContain("ponto");
  });
});

describe("registro gravado no pedido e carrinho misto", () => {
  it("pizza + açaí + bebida no mesmo carrinho: cada item com suas regras, contas fecham", () => {
    const f = forma("pizzaria");
    const pizza = ficha(f, nichoDaCategoria(f, "c-pizza"), "p-calab");
    const acai = ficha(f, nichoDaCategoria(f, "c-acai"), "p-acai");
    const bebida = ficha(f, nichoDaCategoria(f, "c-beb"), "p-coca");
    expect([pizza.nicho, acai.nicho, bebida.nicho]).toEqual(["pizzaria", "acai", "generico"]);

    const itens = [
      montarItem(pizza, {
        selecoes: { tamanho: [{ id: "t-grande" }] },
        sabores: [{ id: "p-calab" }],
        quantidade: 2,
      }),
      montarItem(acai, {
        selecoes: {
          tamanho: [{ id: "t-broto" }],
          base: [{ id: "e-cat" }],
          acompanhamentos: [{ id: "e-granola" }],
        },
      }),
      montarItem(bebida, { quantidade: 3 }),
    ];
    for (const i of itens) expect(i.erros).toEqual([]);
    const total = itens.reduce((s, i) => s + i.totalCentavos, 0);
    expect(total).toBe(5000 * 2 + 3000 + 600 * 3);

    const registros = [registrarMontagem(pizza, itens[0]), registrarMontagem(acai, itens[1])];
    for (const r of registros) expect(conferirRegistroDaMontagem(r)).toEqual([]);
    const adulterado = { ...registros[1], preco_unitario_centavos: 100, total_centavos: 100 };
    expect(conferirRegistroDaMontagem(adulterado)).toContain(
      "as escolhas não somam o preço unitário",
    );
  });
});
