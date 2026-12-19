/**
 * Forma de pedido por nicho do estabelecimento.
 *
 * ATENÇÃO — ESTE ARQUIVO É O CONTRATO COM O SITE
 *
 * Quem mostra o cardápio ao cliente final é o SiteCreatorFly. Este arquivo
 * precisa ter uma cópia idêntica lá (sugestão: `src/lib/site/formaDePedido.ts`,
 * trocando só o caminho do `import` do motor de pizza, que lá fica em
 * `src/lib/site/pizza/motorDePreco.ts`). Os IDENTIFICADORES (`pizzaria`,
 * `acai`, `tamanho`, `escolha`...) e a chave `order_flow` dentro de
 * `site_settings` são o que viaja pela internet: nome e descrição podem
 * divergir, identificador não. Ver `docs/FORMA-DE-PEDIDO-POR-NICHO.md`.
 *
 * O QUE ISTO RESOLVE
 *
 * Pedir pizza não é igual a pedir açaí. Na pizzaria o cliente escolhe o
 * tamanho, depois os sabores (meio a meio), a borda e os adicionais. No açaí
 * ele escolhe o copo e monta com o que quiser, com limite por grupo. Antes,
 * todo mundo usava o mesmo caminho genérico — como um garçom que só sabe
 * perguntar "mais alguma coisa?", sem perguntar o ponto da carne.
 *
 * Aqui ficam:
 *   1. os 12 MODELOS de fluxo (as etapas típicas de cada nicho);
 *   2. a CONFIGURAÇÃO da loja (o nicho escolhido, os ajustes do lojista e a
 *      categoria → fluxo), gravada em `site_settings.order_flow`;
 *   3. o MOTOR que monta um item: confere as escolhas, calcula o preço em
 *      CENTAVOS INTEIROS e escreve a descrição legível para a cozinha;
 *   4. a SUGESTÃO de mapeamento das categorias existentes para o fluxo.
 *
 * REGRA DE OURO: loja sem `order_flow` = exatamente o comportamento de hoje.
 * Nada aqui é aplicado sozinho; a gravação só acontece quando o lojista
 * confirma na tela (ou quando a integração confirma depois de simular).
 *
 * Não lê banco, não lê tela e não guarda nada: só regra e conta. Por isso o
 * mesmo código serve à prévia do painel, ao site e ao servidor que recebe o
 * pedido.
 */

import {
  calcularPizza,
  chaveDeNome,
  formatarCentavos,
  CONFIG_PADRAO,
  type CatalogoDePizza,
} from "@/lib/pizza/motorDePreco";

export type Centavos = number;

/** Onde a configuração fica dentro de `site_settings`, nos dois sistemas. */
export const CHAVE_DA_FORMA = "order_flow";
/** Mudou o formato gravado, muda o número. */
export const VERSAO_DA_FORMA = 1;

export const LIMITES_DA_FORMA = {
  observacao: 280,
  quantidade: 50,
  textoLivre: 200,
  anexos: 3,
  opcoesFixas: 30,
  nomeDeOpcao: 60,
  precoMaximoCentavos: 1_000_000,
  maxPorGrupo: 50,
  pesoMinimoGramas: 50,
  pesoMaximoGramas: 50_000,
  antecedenciaMaximaHoras: 24 * 30,
} as const;

// ---------------------------------------------------------------------------
// Nichos e modelos
// ---------------------------------------------------------------------------

export const NICHOS = [
  "pizzaria",
  "acai",
  "hamburgueria",
  "japones",
  "restaurante",
  "pastelaria",
  "doceria",
  "bebidas",
  "mercado",
  "farmacia",
  "cafeteria",
  "generico",
] as const;

export type Nicho = (typeof NICHOS)[number];

export function ehNicho(v: unknown): v is Nicho {
  return typeof v === "string" && (NICHOS as readonly string[]).includes(v);
}

/**
 * - `tamanho`: escolhe UM tamanho (copo, marmita P/M/G, peças, peso do bolo).
 * - `sabores`: frações da pizza (meio a meio), preço pelo maior ou pela média.
 * - `escolha`: um grupo de opções com mínimo e máximo (base, ponto da carne,
 *   acompanhamentos, adicionais, caldas, molhos, leite, combo...).
 * - `remover`: tirar ingredientes, sem custo.
 * - `peso`: produto vendido por quilo, com peso aproximado.
 * - `texto`: texto livre com limite (mensagem no bolo).
 * - `agendamento`: data e horário de retirada ou entrega.
 * - `anexo`: receita ou foto. NUNCA trava o pedido.
 * - `observacao`: a observação do item.
 */
export type TipoDeEtapa =
  | "tamanho"
  | "sabores"
  | "escolha"
  | "remover"
  | "peso"
  | "texto"
  | "agendamento"
  | "anexo"
  | "observacao";

/**
 * De onde vêm as opções de uma etapa. Reaproveita o que a loja JÁ cadastra
 * no painel, em vez de criar um cadastro paralelo:
 * - `tamanhos`: Cardápio → Tamanhos (`pizzeria_pizza_sizes`);
 * - `variacoes`: os complementos do tipo "borda" (no vocabulário neutro,
 *   "Variações"): borda recheada, base do açaí, tipo de massa;
 * - `adicionais`: os complementos do tipo "adicional";
 * - `adicionais_gratis` / `adicionais_pagos`: os mesmos, separados pelo preço
 *   (zero = incluído no açaí; com preço = adicional pago);
 * - `bebidas`: os produtos do tipo bebida (o "vira combo");
 * - `ingredientes`: os ingredientes do próprio produto (para retirar);
 * - `fixas`: uma lista do próprio modelo, que o lojista edita (ponto da
 *   carne, tipo de leite, caldas...).
 */
export type FonteDeOpcoes =
  | "tamanhos"
  | "variacoes"
  | "adicionais"
  | "adicionais_gratis"
  | "adicionais_pagos"
  | "bebidas"
  | "ingredientes"
  | "fixas";

/** `incluido`: não soma no preço. `pago`: cada escolha soma o preço da opção. */
export type Cobranca = "incluido" | "pago";

export type OpcaoFixa = { nome: string; precoCentavos: Centavos };

export type EtapaDoModelo = {
  id: string;
  tipo: TipoDeEtapa;
  titulo: string;
  /** Frase curta que o cliente lê na etapa. */
  ajuda: string;
  obrigatoria: boolean;
  min: number;
  /** Nulo = sem limite (até `LIMITES_DA_FORMA.maxPorGrupo`). */
  max: number | null;
  cobranca: Cobranca;
  fonte?: FonteDeOpcoes;
  /** Quando a fonte é `fixas` (ou a fonte da loja está vazia): a lista sugerida. */
  opcoes?: OpcaoFixa[];
  /** A mesma opção pode entrar mais de uma vez (ex.: 2x bacon). */
  permiteRepetir?: boolean;
  /** Etapa `texto`. */
  maxCaracteres?: number;
  /** Etapa `agendamento`: antecedência mínima, em horas. */
  antecedenciaHoras?: number;
};

export type RegraDePrecoDeSabores = "maior_preco" | "media_ponderada";

export type RegrasDoModelo = {
  /** Pizzaria/esfiharia: frações e regra de preço. */
  sabores?: { maxFracoes: number; regraDePreco: RegraDePrecoDeSabores };
  /** Mercado/doceria: venda por peso. */
  peso?: { minimoGramas: number; maximoGramas: number; passoGramas: number };
  /** Mercado: faixa de "itens frequentes" no topo do cardápio. */
  listaRapida?: boolean;
};

/**
 * - `palavras`: o fluxo vale só para as categorias com as palavras do nicho
 *   (a pizzaria usa o fluxo de pizza nas pizzas, não nos refrigerantes).
 * - `loja`: o fluxo vale para todas as categorias que não forem de bebida.
 */
export type Alcance = "palavras" | "loja";

export type ModeloDeFluxo = {
  nicho: Nicho;
  nome: string;
  /** Nome de um ícone (lucide), para o painel. */
  icone: string;
  /** Como o cliente vai pedir, numa frase. */
  resumo: string;
  /** O layout de cardápio que combina (ver `lib/menu/layouts.ts`). */
  layoutSugerido: string;
  alcance: Alcance;
  /** Palavras (sem acento, minúsculas) que reconhecem categorias deste nicho. */
  palavras: readonly string[];
  etapas: readonly EtapaDoModelo[];
  regras: RegrasDoModelo;
};

const OBS: EtapaDoModelo = {
  id: "observacao",
  tipo: "observacao",
  titulo: "Observação",
  ajuda: "Algum pedido especial? Escreva aqui.",
  obrigatoria: false,
  min: 0,
  max: null,
  cobranca: "incluido",
};

const fixas = (...nomes: string[]): OpcaoFixa[] =>
  nomes.map((nome) => ({ nome, precoCentavos: 0 }));

/**
 * Os modelos. Preço de opção fixa sugerida é SEMPRE zero: o modelo nunca
 * inventa preço. Quem decide quanto custa a dose extra é o lojista, na tela
 * de ajustes.
 */
export const MODELOS: Readonly<Record<Nicho, ModeloDeFluxo>> = {
  pizzaria: {
    nicho: "pizzaria",
    nome: "Pizzaria / Esfiharia",
    icone: "Pizza",
    resumo:
      "O cliente escolhe o tamanho, depois os sabores (meio a meio), a borda recheada e os adicionais.",
    layoutSugerido: "pizza",
    alcance: "palavras",
    palavras: ["pizza", "pizzas", "esfiha", "esfiha", "esfirra", "esfiharia", "calzone"],
    etapas: [
      {
        id: "tamanho",
        tipo: "tamanho",
        titulo: "Tamanho",
        ajuda: "Escolha o tamanho da pizza.",
        obrigatoria: true,
        min: 1,
        max: 1,
        cobranca: "pago",
        fonte: "tamanhos",
      },
      {
        id: "sabores",
        tipo: "sabores",
        titulo: "Sabores",
        ajuda: "Escolha até o máximo de sabores do tamanho.",
        obrigatoria: true,
        min: 1,
        max: 2,
        cobranca: "pago",
      },
      {
        id: "borda",
        tipo: "escolha",
        titulo: "Borda recheada",
        ajuda: "Quer borda recheada?",
        obrigatoria: false,
        min: 0,
        max: 1,
        cobranca: "pago",
        fonte: "variacoes",
      },
      {
        id: "adicionais",
        tipo: "escolha",
        titulo: "Adicionais",
        ajuda: "Turbine sua pizza.",
        obrigatoria: false,
        min: 0,
        max: null,
        cobranca: "pago",
        fonte: "adicionais",
        permiteRepetir: true,
      },
      OBS,
    ],
    regras: { sabores: { maxFracoes: 2, regraDePreco: "maior_preco" } },
  },
  acai: {
    nicho: "acai",
    nome: "Açaí / Sorveteria / Gelateria",
    icone: "IceCreamCone",
    resumo:
      "O cliente escolhe o copo, a base e monta com os acompanhamentos incluídos, adicionais pagos e caldas.",
    layoutSugerido: "acai",
    alcance: "palavras",
    palavras: [
      "acai",
      "sorvete",
      "sorvetes",
      "gelato",
      "gelatos",
      "milkshake",
      "cupuacu",
      "sundae",
    ],
    etapas: [
      {
        id: "tamanho",
        tipo: "tamanho",
        titulo: "Tamanho do copo",
        ajuda: "Escolha o tamanho.",
        obrigatoria: true,
        min: 1,
        max: 1,
        cobranca: "pago",
        fonte: "tamanhos",
        opcoes: fixas("300 ml", "500 ml", "700 ml"),
      },
      {
        id: "base",
        tipo: "escolha",
        titulo: "Base / creme",
        ajuda: "Escolha a base.",
        obrigatoria: true,
        min: 1,
        max: 1,
        cobranca: "incluido",
        fonte: "variacoes",
        opcoes: fixas("Açaí puro", "Açaí com banana", "Cupuaçu"),
      },
      {
        id: "acompanhamentos",
        tipo: "escolha",
        titulo: "Acompanhamentos incluídos",
        ajuda: "Escolha até 3, sem custo.",
        obrigatoria: false,
        min: 0,
        max: 3,
        cobranca: "incluido",
        fonte: "adicionais_gratis",
        opcoes: fixas("Granola", "Banana", "Leite em pó", "Paçoca", "Morango", "Leite condensado"),
      },
      {
        id: "adicionais",
        tipo: "escolha",
        titulo: "Adicionais pagos",
        ajuda: "Quer turbinar?",
        obrigatoria: false,
        min: 0,
        max: null,
        cobranca: "pago",
        fonte: "adicionais_pagos",
        permiteRepetir: true,
      },
      {
        id: "caldas",
        tipo: "escolha",
        titulo: "Caldas e coberturas",
        ajuda: "Escolha até 2.",
        obrigatoria: false,
        min: 0,
        max: 2,
        cobranca: "incluido",
        fonte: "fixas",
        opcoes: fixas("Chocolate", "Morango", "Caramelo", "Mel"),
      },
      OBS,
    ],
    regras: {},
  },
  hamburgueria: {
    nicho: "hamburgueria",
    nome: "Hamburgueria / Lanchonete",
    icone: "Beef",
    resumo:
      "O cliente escolhe o lanche, o ponto da carne, os adicionais, o que retirar e se quer virar combo.",
    layoutSugerido: "burger",
    alcance: "palavras",
    palavras: [
      "burger",
      "burguer",
      "hamburguer",
      "hamburgueres",
      "hamburgers",
      "lanche",
      "lanches",
      "sanduiche",
      "sanduiches",
      "artesanal",
      "artesanais",
      "smash",
      "x-",
      "hot dog",
      "cachorro quente",
    ],
    etapas: [
      {
        id: "ponto",
        tipo: "escolha",
        titulo: "Ponto da carne",
        ajuda: "Como você prefere a carne?",
        obrigatoria: false,
        min: 0,
        max: 1,
        cobranca: "incluido",
        fonte: "fixas",
        opcoes: fixas("Mal passado", "Ao ponto", "Bem passado"),
      },
      {
        id: "adicionais",
        tipo: "escolha",
        titulo: "Adicionais",
        ajuda: "Bacon, queijo, ovo...",
        obrigatoria: false,
        min: 0,
        max: null,
        cobranca: "pago",
        fonte: "adicionais",
        permiteRepetir: true,
      },
      {
        id: "retirar",
        tipo: "remover",
        titulo: "Retirar ingredientes",
        ajuda: "Toque no que você NÃO quer.",
        obrigatoria: false,
        min: 0,
        max: null,
        cobranca: "incluido",
        fonte: "ingredientes",
      },
      {
        id: "combo",
        tipo: "escolha",
        titulo: "Transformar em combo",
        ajuda: "Adicione uma bebida.",
        obrigatoria: false,
        min: 0,
        max: 1,
        cobranca: "pago",
        fonte: "bebidas",
      },
      OBS,
    ],
    regras: {},
  },
  japones: {
    nicho: "japones",
    nome: "Japonês / Sushi / Temakeria",
    icone: "Fish",
    resumo:
      "O cliente escolhe o combinado, a quantidade de peças, os adicionais e os acompanhamentos (shoyu, hashi).",
    layoutSugerido: "japanese",
    alcance: "palavras",
    palavras: [
      "sushi",
      "sushis",
      "temaki",
      "temakis",
      "combinado",
      "combinados",
      "uramaki",
      "hossomaki",
      "sashimi",
      "niguiri",
      "hot roll",
      "japones",
      "japonesa",
      "oriental",
      "poke",
    ],
    etapas: [
      {
        id: "pecas",
        tipo: "tamanho",
        titulo: "Quantidade de peças",
        ajuda: "Quantas peças?",
        obrigatoria: false,
        min: 0,
        max: 1,
        cobranca: "pago",
        fonte: "fixas",
        opcoes: fixas("8 peças", "12 peças", "16 peças"),
      },
      {
        id: "adicionais",
        tipo: "escolha",
        titulo: "Adicionais",
        ajuda: "Cream cheese, cebolinha, tarê...",
        obrigatoria: false,
        min: 0,
        max: null,
        cobranca: "pago",
        fonte: "adicionais",
        permiteRepetir: true,
      },
      {
        id: "acompanhamentos",
        tipo: "escolha",
        titulo: "Acompanhamentos",
        ajuda: "O que vai junto?",
        obrigatoria: false,
        min: 0,
        max: null,
        cobranca: "incluido",
        fonte: "fixas",
        opcoes: fixas("Shoyu", "Hashi", "Gengibre", "Wasabi"),
      },
      OBS,
    ],
    regras: {},
  },
  restaurante: {
    nicho: "restaurante",
    nome: "Restaurante / Marmita / PF",
    icone: "UtensilsCrossed",
    resumo:
      "O cliente escolhe o prato, o tamanho (P/M/G), as guarnições com limite, a proteína e os adicionais.",
    layoutSugerido: "restaurant",
    alcance: "loja",
    palavras: [
      "marmita",
      "marmitas",
      "marmitex",
      "prato",
      "pratos",
      "pf",
      "executivo",
      "executivos",
      "almoco",
      "refeicao",
      "refeicoes",
      "self service",
    ],
    etapas: [
      {
        id: "tamanho",
        tipo: "tamanho",
        titulo: "Tamanho",
        ajuda: "Escolha o tamanho.",
        obrigatoria: false,
        min: 0,
        max: 1,
        cobranca: "pago",
        fonte: "tamanhos",
        opcoes: fixas("P", "M", "G"),
      },
      {
        id: "guarnicoes",
        tipo: "escolha",
        titulo: "Acompanhamentos / guarnições",
        ajuda: "Escolha até 3.",
        obrigatoria: false,
        min: 0,
        max: 3,
        cobranca: "incluido",
        fonte: "fixas",
        opcoes: fixas("Arroz", "Feijão", "Farofa", "Salada", "Batata frita", "Macarrão"),
      },
      {
        id: "proteina",
        tipo: "escolha",
        titulo: "Proteína",
        ajuda: "Escolha a carne.",
        obrigatoria: false,
        min: 0,
        max: 1,
        cobranca: "incluido",
        fonte: "fixas",
        opcoes: fixas("Frango grelhado", "Bife", "Carne de panela", "Peixe", "Ovo"),
      },
      {
        id: "adicionais",
        tipo: "escolha",
        titulo: "Adicionais",
        ajuda: "Algo a mais?",
        obrigatoria: false,
        min: 0,
        max: null,
        cobranca: "pago",
        fonte: "adicionais",
        permiteRepetir: true,
      },
      OBS,
    ],
    regras: {},
  },
  pastelaria: {
    nicho: "pastelaria",
    nome: "Pastelaria / Salgados",
    icone: "Sandwich",
    resumo: "O cliente escolhe o sabor, reforça o recheio, escolhe os molhos e pode levar bebida.",
    layoutSugerido: "burger",
    alcance: "palavras",
    palavras: [
      "pastel",
      "pasteis",
      "salgado",
      "salgados",
      "coxinha",
      "coxinhas",
      "kibe",
      "empada",
      "empadas",
      "esfiha frita",
    ],
    etapas: [
      {
        id: "recheio",
        tipo: "escolha",
        titulo: "Adicionais de recheio",
        ajuda: "Reforce o recheio.",
        obrigatoria: false,
        min: 0,
        max: null,
        cobranca: "pago",
        fonte: "adicionais",
        permiteRepetir: true,
      },
      {
        id: "molhos",
        tipo: "escolha",
        titulo: "Molhos",
        ajuda: "Escolha até 3.",
        obrigatoria: false,
        min: 0,
        max: 3,
        cobranca: "incluido",
        fonte: "fixas",
        opcoes: fixas("Ketchup", "Mostarda", "Maionese", "Pimenta", "Vinagrete"),
      },
      {
        id: "combo",
        tipo: "escolha",
        titulo: "Combo com bebida",
        ajuda: "Leve uma bebida junto.",
        obrigatoria: false,
        min: 0,
        max: 1,
        cobranca: "pago",
        fonte: "bebidas",
      },
      OBS,
    ],
    regras: {},
  },
  doceria: {
    nicho: "doceria",
    nome: "Doceria / Confeitaria",
    icone: "CakeSlice",
    resumo:
      "O cliente escolhe o doce, o tamanho ou peso, o sabor/recheio/cobertura, a mensagem no bolo e a data.",
    layoutSugerido: "bakery",
    alcance: "loja",
    palavras: [
      "bolo",
      "bolos",
      "doce",
      "doces",
      "torta",
      "tortas",
      "confeitaria",
      "brigadeiro",
      "brigadeiros",
      "cupcake",
      "sobremesa",
      "sobremesas",
    ],
    etapas: [
      {
        id: "tamanho",
        tipo: "tamanho",
        titulo: "Tamanho",
        ajuda: "Fatia, inteiro ou por peso.",
        obrigatoria: false,
        min: 0,
        max: 1,
        cobranca: "pago",
        fonte: "tamanhos",
        opcoes: fixas("Fatia", "Inteiro"),
      },
      {
        id: "peso",
        tipo: "peso",
        titulo: "Peso",
        ajuda: "Peso aproximado do bolo.",
        obrigatoria: true,
        min: 0,
        max: null,
        cobranca: "pago",
      },
      {
        id: "sabor",
        tipo: "escolha",
        titulo: "Sabor / recheio / cobertura",
        ajuda: "Escolha até 2.",
        obrigatoria: false,
        min: 0,
        max: 2,
        cobranca: "incluido",
        fonte: "variacoes",
        opcoes: fixas("Chocolate", "Ninho", "Morango", "Doce de leite", "Prestígio"),
      },
      {
        id: "mensagem",
        tipo: "texto",
        titulo: "Mensagem no bolo",
        ajuda: "O que escrever no bolo?",
        obrigatoria: false,
        min: 0,
        max: null,
        cobranca: "incluido",
        maxCaracteres: 40,
      },
      {
        id: "quando",
        tipo: "agendamento",
        titulo: "Data e horário",
        ajuda: "Para quando é a encomenda?",
        obrigatoria: false,
        min: 0,
        max: null,
        cobranca: "incluido",
        antecedenciaHoras: 24,
      },
      OBS,
    ],
    regras: { peso: { minimoGramas: 500, maximoGramas: 10_000, passoGramas: 500 } },
  },
  bebidas: {
    nicho: "bebidas",
    nome: "Bebidas / Depósito / Adega",
    icone: "Wine",
    resumo:
      "O cliente escolhe a bebida, se quer gelada ou natural, gelo e copos, e pode levar kits ou caixa fechada.",
    layoutSugerido: "beverage",
    alcance: "loja",
    palavras: [
      "bebida",
      "bebidas",
      "cerveja",
      "cervejas",
      "vinho",
      "vinhos",
      "destilado",
      "destilados",
      "refrigerante",
      "refrigerantes",
      "agua",
      "drinks",
      "energetico",
      "whisky",
      "vodka",
      "gin",
    ],
    etapas: [
      {
        id: "temperatura",
        tipo: "escolha",
        titulo: "Gelada ou natural",
        ajuda: "Como você quer?",
        obrigatoria: false,
        min: 0,
        max: 1,
        cobranca: "incluido",
        fonte: "fixas",
        opcoes: fixas("Gelada", "Natural"),
      },
      {
        id: "extras",
        tipo: "escolha",
        titulo: "Gelo e copos",
        ajuda: "Precisa de gelo ou copos?",
        obrigatoria: false,
        min: 0,
        max: null,
        cobranca: "pago",
        fonte: "adicionais",
        opcoes: fixas("Gelo (saco)", "Copos descartáveis"),
        permiteRepetir: true,
      },
      {
        id: "kit",
        tipo: "escolha",
        titulo: "Kits e caixa fechada",
        ajuda: "Leve mais por menos.",
        obrigatoria: false,
        min: 0,
        max: 1,
        cobranca: "pago",
        fonte: "fixas",
        opcoes: [],
      },
      OBS,
    ],
    regras: {},
  },
  mercado: {
    nicho: "mercado",
    nome: "Mercado / Mercearia / Hortifruti",
    icone: "ShoppingBasket",
    resumo:
      "O cliente compra por unidade ou por peso (aproximado, com ajuste na pesagem) e pode deixar uma observação por item.",
    layoutSugerido: "market",
    alcance: "loja",
    palavras: [
      "mercado",
      "mercearia",
      "hortifruti",
      "frutas",
      "verduras",
      "legumes",
      "acougue",
      "padaria",
      "frios",
      "limpeza",
      "higiene",
    ],
    etapas: [
      {
        id: "peso",
        tipo: "peso",
        titulo: "Peso",
        ajuda: "Peso aproximado. O valor final pode variar na pesagem.",
        obrigatoria: true,
        min: 0,
        max: null,
        cobranca: "pago",
      },
      {
        ...OBS,
        ajuda: "Ex.: banana mais verde, tomate maduro.",
      },
    ],
    regras: {
      peso: { minimoGramas: 100, maximoGramas: 10_000, passoGramas: 100 },
      listaRapida: true,
    },
  },
  farmacia: {
    nicho: "farmacia",
    nome: "Farmácia / Petshop",
    icone: "Pill",
    resumo:
      "O cliente escolhe o produto e a variação (tamanho, dosagem, sabor) e pode enviar a receita ou uma foto, sem travar o pedido.",
    layoutSugerido: "pharmacy",
    alcance: "loja",
    palavras: [
      "farmacia",
      "medicamento",
      "medicamentos",
      "remedio",
      "remedios",
      "higiene",
      "petshop",
      "racao",
      "racoes",
      "pet",
      "vitaminas",
    ],
    etapas: [
      {
        id: "variacao",
        tipo: "escolha",
        titulo: "Variação",
        ajuda: "Tamanho, dosagem ou sabor.",
        obrigatoria: false,
        min: 0,
        max: 1,
        cobranca: "pago",
        fonte: "variacoes",
      },
      {
        id: "receita",
        tipo: "anexo",
        titulo: "Receita ou foto",
        ajuda: "Se o produto pede receita, envie a foto. Você também pode apresentar na entrega.",
        obrigatoria: false,
        min: 0,
        max: 3,
        cobranca: "incluido",
      },
      OBS,
    ],
    regras: {},
  },
  cafeteria: {
    nicho: "cafeteria",
    nome: "Cafeteria / Padaria",
    icone: "Coffee",
    resumo:
      "O cliente escolhe o produto, o tamanho do copo, o tipo de leite, os adicionais e a temperatura.",
    layoutSugerido: "bakery",
    alcance: "loja",
    palavras: [
      "cafe",
      "cafes",
      "cafeteria",
      "padaria",
      "capuccino",
      "cappuccino",
      "expresso",
      "espresso",
      "latte",
      "paes",
      "salgados de padaria",
    ],
    etapas: [
      {
        id: "tamanho",
        tipo: "tamanho",
        titulo: "Tamanho do copo",
        ajuda: "Pequeno, médio ou grande.",
        obrigatoria: false,
        min: 0,
        max: 1,
        cobranca: "pago",
        fonte: "tamanhos",
        opcoes: fixas("Pequeno", "Médio", "Grande"),
      },
      {
        id: "leite",
        tipo: "escolha",
        titulo: "Tipo de leite",
        ajuda: "Escolha o leite.",
        obrigatoria: false,
        min: 0,
        max: 1,
        cobranca: "pago",
        fonte: "fixas",
        opcoes: fixas("Integral", "Desnatado", "Sem lactose", "Vegetal"),
      },
      {
        id: "adicionais",
        tipo: "escolha",
        titulo: "Adicionais",
        ajuda: "Chantilly, dose extra...",
        obrigatoria: false,
        min: 0,
        max: null,
        cobranca: "pago",
        fonte: "adicionais",
        permiteRepetir: true,
      },
      {
        id: "temperatura",
        tipo: "escolha",
        titulo: "Ponto / temperatura",
        ajuda: "Como você prefere?",
        obrigatoria: false,
        min: 0,
        max: 1,
        cobranca: "incluido",
        fonte: "fixas",
        opcoes: fixas("Quente", "Morno", "Gelado"),
      },
      OBS,
    ],
    regras: {},
  },
  generico: {
    nicho: "generico",
    nome: "Genérico (padrão atual)",
    icone: "Store",
    resumo: "O cliente escolhe o produto, os adicionais simples e deixa uma observação.",
    layoutSugerido: "generic",
    alcance: "loja",
    palavras: [],
    etapas: [
      {
        id: "adicionais",
        tipo: "escolha",
        titulo: "Adicionais",
        ajuda: "Algo a mais?",
        obrigatoria: false,
        min: 0,
        max: null,
        cobranca: "pago",
        fonte: "adicionais",
        permiteRepetir: true,
      },
      OBS,
    ],
    regras: {},
  },
};

export function modeloDe(nicho: unknown): ModeloDeFluxo {
  return ehNicho(nicho) ? MODELOS[nicho] : MODELOS.generico;
}

// ---------------------------------------------------------------------------
// A configuração gravada na loja
// ---------------------------------------------------------------------------

/** O que o lojista ajustou numa etapa. O que não veio, vale o do modelo. */
export type AjusteDeEtapa = {
  ativa?: boolean;
  obrigatoria?: boolean;
  min?: number;
  max?: number | null;
  opcoes?: OpcaoFixa[];
  maxCaracteres?: number;
  antecedenciaHoras?: number;
};

export type AjustesDeRegras = {
  /** Pizzaria: frações máximas (1 a 4). */
  max_fracoes?: number;
  regra_preco_sabores?: RegraDePrecoDeSabores;
  peso_minimo_g?: number;
  peso_maximo_g?: number;
  peso_passo_g?: number;
  /** Produtos vendidos por peso (o preço cadastrado é o preço do quilo). */
  produtos_por_peso?: string[];
  lista_rapida?: boolean;
};

/**
 * O que fica gravado em `site_settings.order_flow`.
 *
 * `categorias` diz qual fluxo cada categoria usa. Categoria fora da lista
 * (inclusive uma criada depois) usa o fluxo GENÉRICO: produto nunca some do
 * cardápio por não se encaixar.
 */
export type FormaDePedido = {
  versao: typeof VERSAO_DA_FORMA;
  nicho: Nicho;
  /** Quando o lojista confirmou (ISO). */
  aplicado_em: string;
  /** Por onde foi confirmado: tela do painel ou integração. */
  origem: "painel" | "integracao";
  ajustes: Record<string, Record<string, AjusteDeEtapa>>;
  regras: AjustesDeRegras;
  categorias: Record<string, Nicho>;
};

export type ProblemaNaForma = { campo: string; mensagem: string };

const ID_SEGURO = /^[A-Za-z0-9_-]{1,64}$/;

function inteiroEntre(v: unknown, min: number, max: number): number | null {
  const n = typeof v === "number" ? v : Number.NaN;
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
}

function lerOpcoesFixas(
  bruto: unknown,
  campo: string,
  problemas: ProblemaNaForma[],
): OpcaoFixa[] | undefined {
  if (bruto === undefined) return undefined;
  if (!Array.isArray(bruto)) {
    problemas.push({ campo, mensagem: "Envie uma lista de opções." });
    return undefined;
  }
  if (bruto.length > LIMITES_DA_FORMA.opcoesFixas)
    problemas.push({ campo, mensagem: `No máximo ${LIMITES_DA_FORMA.opcoesFixas} opções.` });
  const saida: OpcaoFixa[] = [];
  const vistos = new Set<string>();
  bruto.slice(0, LIMITES_DA_FORMA.opcoesFixas).forEach((o, i) => {
    const nome = typeof o?.nome === "string" ? o.nome.trim() : "";
    const preco = o?.precoCentavos ?? o?.preco_centavos ?? 0;
    if (!nome || nome.length > LIMITES_DA_FORMA.nomeDeOpcao) {
      problemas.push({
        campo: `${campo}[${i}].nome`,
        mensagem: `Nome de 1 a ${LIMITES_DA_FORMA.nomeDeOpcao} letras.`,
      });
      return;
    }
    const p = inteiroEntre(preco, 0, LIMITES_DA_FORMA.precoMaximoCentavos);
    if (p === null) {
      problemas.push({
        campo: `${campo}[${i}].preco_centavos`,
        mensagem: "Preço em centavos inteiros, zero ou mais.",
      });
      return;
    }
    const chave = chaveDeNome(nome);
    if (vistos.has(chave)) {
      problemas.push({ campo: `${campo}[${i}].nome`, mensagem: `"${nome}" repetido.` });
      return;
    }
    vistos.add(chave);
    saida.push({ nome, precoCentavos: p });
  });
  return saida;
}

/**
 * Lê e confere uma configuração. Devolve a forma LIMPA (só campos conhecidos)
 * e a lista do que está errado. Quem grava só grava com a lista vazia;
 * quem lê para mostrar o cardápio usa `lerFormaDePedido`, que nunca quebra.
 */
export function conferirFormaDePedido(bruto: unknown): {
  forma: FormaDePedido | null;
  problemas: ProblemaNaForma[];
} {
  const problemas: ProblemaNaForma[] = [];
  if (!bruto || typeof bruto !== "object" || Array.isArray(bruto))
    return { forma: null, problemas: [{ campo: "", mensagem: "Configuração ausente." }] };
  const b = bruto as Record<string, unknown>;
  if (!ehNicho(b.nicho)) {
    problemas.push({ campo: "nicho", mensagem: `Use um destes: ${NICHOS.join(", ")}.` });
    return { forma: null, problemas };
  }
  const nicho = b.nicho;
  const modelo = MODELOS[nicho];

  // Ajustes: por nicho (a loja pode ter categorias de nichos diferentes).
  const ajustes: FormaDePedido["ajustes"] = {};
  const ajBruto = b.ajustes;
  if (
    ajBruto !== undefined &&
    (typeof ajBruto !== "object" || ajBruto === null || Array.isArray(ajBruto))
  )
    problemas.push({ campo: "ajustes", mensagem: "Envie um objeto por nicho." });
  else if (ajBruto)
    for (const [n, porEtapa] of Object.entries(ajBruto as Record<string, unknown>)) {
      if (!ehNicho(n)) {
        problemas.push({ campo: `ajustes.${n}`, mensagem: "Nicho desconhecido." });
        continue;
      }
      if (!porEtapa || typeof porEtapa !== "object" || Array.isArray(porEtapa)) {
        problemas.push({ campo: `ajustes.${n}`, mensagem: "Envie um objeto por etapa." });
        continue;
      }
      const etapasDoNicho = new Map(MODELOS[n].etapas.map((e) => [e.id, e]));
      for (const [id, aj] of Object.entries(porEtapa as Record<string, unknown>)) {
        const base = etapasDoNicho.get(id);
        const campo = `ajustes.${n}.${id}`;
        if (!base) {
          problemas.push({ campo, mensagem: "Etapa desconhecida neste nicho." });
          continue;
        }
        if (!aj || typeof aj !== "object" || Array.isArray(aj)) {
          problemas.push({ campo, mensagem: "Envie um objeto." });
          continue;
        }
        const a = aj as Record<string, unknown>;
        const limpo: AjusteDeEtapa = {};
        const conhecidos = new Set([
          "ativa",
          "obrigatoria",
          "min",
          "max",
          "opcoes",
          "maxCaracteres",
          "antecedenciaHoras",
        ]);
        for (const k of Object.keys(a))
          if (!conhecidos.has(k))
            problemas.push({ campo: `${campo}.${k}`, mensagem: "Campo não aceito." });
        if (a.ativa !== undefined) {
          if (typeof a.ativa !== "boolean")
            problemas.push({ campo: `${campo}.ativa`, mensagem: "Use true ou false." });
          else limpo.ativa = a.ativa;
        }
        if (a.obrigatoria !== undefined) {
          if (typeof a.obrigatoria !== "boolean")
            problemas.push({ campo: `${campo}.obrigatoria`, mensagem: "Use true ou false." });
          else if (a.obrigatoria && base.tipo === "anexo")
            problemas.push({
              campo: `${campo}.obrigatoria`,
              mensagem: "A receita/foto nunca trava o pedido: ela não pode ser obrigatória.",
            });
          else limpo.obrigatoria = a.obrigatoria;
        }
        if (a.min !== undefined) {
          const v = inteiroEntre(a.min, 0, LIMITES_DA_FORMA.maxPorGrupo);
          if (v === null)
            problemas.push({ campo: `${campo}.min`, mensagem: "Número inteiro de 0 a 50." });
          else limpo.min = v;
        }
        if (a.max !== undefined) {
          if (a.max === null) limpo.max = null;
          else {
            const v = inteiroEntre(a.max, 1, LIMITES_DA_FORMA.maxPorGrupo);
            if (v === null)
              problemas.push({
                campo: `${campo}.max`,
                mensagem: "Número inteiro de 1 a 50, ou null.",
              });
            else limpo.max = v;
          }
        }
        const min = limpo.min ?? base.min;
        const max = limpo.max !== undefined ? limpo.max : base.max;
        if (max !== null && min > max)
          problemas.push({ campo: `${campo}.min`, mensagem: "O mínimo é maior que o máximo." });
        if ((base.tipo === "tamanho" || base.tipo === "sabores") && max !== null && max < 1)
          problemas.push({ campo: `${campo}.max`, mensagem: "Precisa aceitar ao menos 1." });
        const ops = lerOpcoesFixas(a.opcoes, `${campo}.opcoes`, problemas);
        if (ops) limpo.opcoes = ops;
        if (a.maxCaracteres !== undefined) {
          const v = inteiroEntre(a.maxCaracteres, 1, LIMITES_DA_FORMA.textoLivre);
          if (v === null || base.tipo !== "texto")
            problemas.push({
              campo: `${campo}.maxCaracteres`,
              mensagem: "De 1 a 200, só em etapa de texto.",
            });
          else limpo.maxCaracteres = v;
        }
        if (a.antecedenciaHoras !== undefined) {
          const v = inteiroEntre(a.antecedenciaHoras, 0, LIMITES_DA_FORMA.antecedenciaMaximaHoras);
          if (v === null || base.tipo !== "agendamento")
            problemas.push({
              campo: `${campo}.antecedenciaHoras`,
              mensagem: "De 0 a 720 horas, só em etapa de agendamento.",
            });
          else limpo.antecedenciaHoras = v;
        }
        if (Object.keys(limpo).length) (ajustes[n] ??= {})[id] = limpo;
      }
    }

  // Regras.
  const regras: AjustesDeRegras = {};
  const rb = b.regras;
  if (rb !== undefined && (typeof rb !== "object" || rb === null || Array.isArray(rb)))
    problemas.push({ campo: "regras", mensagem: "Envie um objeto." });
  else if (rb) {
    const r = rb as Record<string, unknown>;
    const conhecidos = new Set([
      "max_fracoes",
      "regra_preco_sabores",
      "peso_minimo_g",
      "peso_maximo_g",
      "peso_passo_g",
      "produtos_por_peso",
      "lista_rapida",
    ]);
    for (const k of Object.keys(r))
      if (!conhecidos.has(k))
        problemas.push({ campo: `regras.${k}`, mensagem: "Campo não aceito." });
    if (r.max_fracoes !== undefined) {
      const v = inteiroEntre(r.max_fracoes, 1, 4);
      if (v === null) problemas.push({ campo: "regras.max_fracoes", mensagem: "De 1 a 4." });
      else regras.max_fracoes = v;
    }
    if (r.regra_preco_sabores !== undefined) {
      if (r.regra_preco_sabores !== "maior_preco" && r.regra_preco_sabores !== "media_ponderada")
        problemas.push({
          campo: "regras.regra_preco_sabores",
          mensagem: 'Use "maior_preco" ou "media_ponderada".',
        });
      else regras.regra_preco_sabores = r.regra_preco_sabores;
    }
    for (const k of ["peso_minimo_g", "peso_maximo_g", "peso_passo_g"] as const) {
      if (r[k] === undefined) continue;
      const v = inteiroEntre(r[k], 1, LIMITES_DA_FORMA.pesoMaximoGramas);
      if (v === null)
        problemas.push({ campo: `regras.${k}`, mensagem: "Gramas inteiras, de 1 a 50000." });
      else regras[k] = v;
    }
    if (
      regras.peso_minimo_g !== undefined &&
      regras.peso_maximo_g !== undefined &&
      regras.peso_minimo_g > regras.peso_maximo_g
    )
      problemas.push({ campo: "regras.peso_minimo_g", mensagem: "O mínimo é maior que o máximo." });
    if (r.produtos_por_peso !== undefined) {
      if (
        !Array.isArray(r.produtos_por_peso) ||
        r.produtos_por_peso.length > 500 ||
        r.produtos_por_peso.some((x) => typeof x !== "string" || !x.trim() || x.length > 64)
      )
        problemas.push({
          campo: "regras.produtos_por_peso",
          mensagem: "Lista de códigos de produto.",
        });
      else
        regras.produtos_por_peso = [...new Set(r.produtos_por_peso.map((x) => String(x).trim()))];
    }
    if (r.lista_rapida !== undefined) {
      if (typeof r.lista_rapida !== "boolean")
        problemas.push({ campo: "regras.lista_rapida", mensagem: "Use true ou false." });
      else regras.lista_rapida = r.lista_rapida;
    }
  }

  // Categorias → fluxo.
  const categorias: Record<string, Nicho> = {};
  const cb = b.categorias;
  if (cb !== undefined && (typeof cb !== "object" || cb === null || Array.isArray(cb)))
    problemas.push({ campo: "categorias", mensagem: "Envie um objeto { categoria: nicho }." });
  else if (cb) {
    const entradas = Object.entries(cb as Record<string, unknown>);
    if (entradas.length > 500)
      problemas.push({ campo: "categorias", mensagem: "No máximo 500 categorias." });
    for (const [id, n] of entradas.slice(0, 500)) {
      if (!ID_SEGURO.test(id)) {
        problemas.push({ campo: `categorias.${id}`, mensagem: "Código de categoria inválido." });
        continue;
      }
      if (!ehNicho(n)) {
        problemas.push({ campo: `categorias.${id}`, mensagem: "Nicho desconhecido." });
        continue;
      }
      categorias[id] = n;
    }
  }

  const aplicado =
    typeof b.aplicado_em === "string" && !Number.isNaN(Date.parse(b.aplicado_em))
      ? new Date(b.aplicado_em).toISOString()
      : new Date(0).toISOString();
  const origem = b.origem === "integracao" ? "integracao" : "painel";

  void modelo;
  return {
    forma: {
      versao: VERSAO_DA_FORMA,
      nicho,
      aplicado_em: aplicado,
      origem,
      ajustes,
      regras,
      categorias,
    },
    problemas,
  };
}

/**
 * A forma de pedido da loja, lida das configurações — ou `null`.
 *
 * `null` quer dizer: a loja nunca escolheu (ou voltou ao genérico) e o
 * cardápio funciona EXATAMENTE como antes desta funcionalidade existir.
 * Configuração estragada também vira `null`: cardápio no ar não pode cair
 * porque alguém gravou lixo na mão.
 */
export function lerFormaDePedido(siteSettings: unknown): FormaDePedido | null {
  if (!siteSettings || typeof siteSettings !== "object") return null;
  const bruto = (siteSettings as Record<string, unknown>)[CHAVE_DA_FORMA];
  if (!bruto) return null;
  const { forma } = conferirFormaDePedido(bruto);
  return forma;
}

/** O nicho que vale para uma categoria. Sem forma, ou sem mapeamento: genérico. */
export function nichoDaCategoria(
  forma: FormaDePedido | null,
  categoriaId: string | null | undefined,
): Nicho {
  if (!forma || !categoriaId) return "generico";
  return forma.categorias[categoriaId] ?? "generico";
}

/** As etapas de um nicho já com os ajustes do lojista (só as ativas). */
export function etapasEfetivas(forma: FormaDePedido | null, nicho: Nicho): EtapaDoModelo[] {
  const modelo = MODELOS[nicho];
  const ajustes = forma?.ajustes?.[nicho] ?? {};
  const regras = forma?.regras ?? {};
  const saida: EtapaDoModelo[] = [];
  for (const base of modelo.etapas) {
    const a = ajustes[base.id] ?? {};
    if (a.ativa === false) continue;
    const etapa: EtapaDoModelo = {
      ...base,
      obrigatoria: base.tipo === "anexo" ? false : (a.obrigatoria ?? base.obrigatoria),
      min: a.min ?? base.min,
      max: a.max !== undefined ? a.max : base.max,
      opcoes: a.opcoes ?? base.opcoes,
      maxCaracteres: a.maxCaracteres ?? base.maxCaracteres,
      antecedenciaHoras: a.antecedenciaHoras ?? base.antecedenciaHoras,
    };
    if (etapa.tipo === "sabores") {
      const fr = regras.max_fracoes ?? modelo.regras.sabores?.maxFracoes ?? 2;
      etapa.max = a.max !== undefined && a.max !== null ? Math.min(a.max, fr) : fr;
    }
    // Etapa obrigatória precisa de ao menos 1 escolha.
    if (etapa.obrigatoria && etapa.min < 1 && etapa.tipo !== "peso") etapa.min = 1;
    saida.push(etapa);
  }
  return saida;
}

export function regraDeSaboresEfetiva(forma: FormaDePedido | null): RegraDePrecoDeSabores {
  return forma?.regras?.regra_preco_sabores ?? MODELOS.pizzaria.regras.sabores!.regraDePreco;
}

export function regrasDePesoEfetivas(forma: FormaDePedido | null, nicho: Nicho) {
  const base = MODELOS[nicho].regras.peso ?? {
    minimoGramas: 100,
    maximoGramas: 10_000,
    passoGramas: 100,
  };
  const r = forma?.regras ?? {};
  return {
    minimoGramas: r.peso_minimo_g ?? base.minimoGramas,
    maximoGramas: r.peso_maximo_g ?? base.maximoGramas,
    passoGramas: r.peso_passo_g ?? base.passoGramas,
  };
}

// ---------------------------------------------------------------------------
// O catálogo da loja, no formato que o motor entende
// ---------------------------------------------------------------------------

export type CategoriaDoCatalogo = { id: string; nome: string; ativa: boolean };

export type ProdutoDoCatalogo = {
  id: string;
  nome: string;
  categoriaId: string | null;
  precoCentavos: Centavos;
  /** `beverage`, `flavor`, `standard`... como o painel grava. */
  tipo: string | null;
  disponivel: boolean;
  /** Preço por tamanho (chave = nome do tamanho normalizado). */
  precosPorTamanho: Record<string, Centavos>;
  ingredientes: string[];
};

export type TamanhoDaLoja = {
  id: string;
  nome: string;
  precoCentavos: Centavos;
  maxSabores: number;
  ativo: boolean;
};

export type ComplementoDaLoja = {
  id: string;
  nome: string;
  /** `borda` ou `adicional`, como o painel grava em `menu_extras.extra_type`. */
  tipo: string;
  precoCentavos: Centavos;
  ativo: boolean;
  precosPorTamanho: Record<string, Centavos>;
  maxQuantidade: number;
};

export type CatalogoDaLoja = {
  categorias: CategoriaDoCatalogo[];
  produtos: ProdutoDoCatalogo[];
  tamanhos: TamanhoDaLoja[];
  complementos: ComplementoDaLoja[];
};

function centavosDeReais(v: unknown): Centavos {
  const n = typeof v === "number" ? v : Number(String(v ?? "").replace(",", "."));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : 0;
}

function precosPorTamanho(bruto: unknown): Record<string, Centavos> {
  const saida: Record<string, Centavos> = {};
  if (!bruto || typeof bruto !== "object" || Array.isArray(bruto)) return saida;
  for (const [k, v] of Object.entries(bruto as Record<string, unknown>)) {
    if (typeof v === "number" && Number.isInteger(v) && v >= 0) saida[chaveDeNome(k)] = v;
  }
  return saida;
}

/** Converte as linhas do banco do PAINEL (reais com casas decimais) em centavos. */
export function catalogoDasLinhas(linhas: {
  categorias: Record<string, unknown>[];
  produtos: Record<string, unknown>[];
  tamanhos: Record<string, unknown>[];
  complementos: Record<string, unknown>[];
}): CatalogoDaLoja {
  const str = (v: unknown) => String(v ?? "").trim();
  return {
    categorias: linhas.categorias.map((c) => ({
      id: str(c.id),
      nome: str(c.name),
      ativa: c.active !== false,
    })),
    produtos: linhas.produtos.map((p) => ({
      id: str(p.id),
      nome: str(p.name),
      categoriaId: p.category_id ? str(p.category_id) : null,
      precoCentavos: centavosDeReais(p.price),
      tipo: p.product_type ? str(p.product_type) : null,
      disponivel: p.active !== false && p.available !== false,
      precosPorTamanho: precosPorTamanho(p.pizza_size_prices_cents),
      ingredientes: Array.isArray(p.ingredients)
        ? (p.ingredients as unknown[]).map(str).filter(Boolean).slice(0, 40)
        : [],
    })),
    tamanhos: [...linhas.tamanhos]
      .sort((a, b) => Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0))
      .map((t) => ({
        id: str(t.id),
        nome: str(t.name),
        precoCentavos: centavosDeReais(t.price),
        maxSabores: Math.max(1, Math.round(Number(t.max_flavors) || 1)),
        ativo: t.active !== false,
      })),
    complementos: linhas.complementos.map((c) => {
      const max = Number(c.max_quantity);
      return {
        id: str(c.id),
        nome: str(c.name),
        tipo: str(c.extra_type) || "adicional",
        precoCentavos: centavosDeReais(c.price),
        ativo: c.active !== false,
        precosPorTamanho: precosPorTamanho(c.pizza_size_prices_cents),
        maxQuantidade: Number.isInteger(max) && max >= 1 ? max : 1,
      };
    }),
  };
}

// ---------------------------------------------------------------------------
// A ficha de um item: as etapas com as opções já resolvidas
// ---------------------------------------------------------------------------

export type OpcaoResolvida = {
  id: string;
  nome: string;
  precoCentavos: Centavos;
  disponivel: boolean;
  precosPorTamanho: Record<string, Centavos>;
  maxQuantidade: number;
  /** Tamanhos: até quantos sabores. */
  maxSabores?: number;
  /** De onde veio: o cadastro da loja ou a lista do modelo. */
  origem: "loja" | "modelo";
};

export type EtapaResolvida = EtapaDoModelo & { opcoes_resolvidas: OpcaoResolvida[] };

export type FichaDoItem = {
  nicho: Nicho;
  produto: ProdutoDoCatalogo;
  etapas: EtapaResolvida[];
  /** Vendido por peso: o preço do produto é o preço do quilo. */
  porPeso: boolean;
  peso: { minimoGramas: number; maximoGramas: number; passoGramas: number };
  regraDeSabores: RegraDePrecoDeSabores;
  /** Pizzaria: os sabores que podem entrar (os produtos das categorias de pizza). */
  sabores: ProdutoDoCatalogo[];
};

function idDeFixa(etapa: string, nome: string) {
  return `fixa:${etapa}:${chaveDeNome(nome)}`;
}

function opcaoDaLoja(c: ComplementoDaLoja | TamanhoDaLoja | ProdutoDoCatalogo): OpcaoResolvida {
  const ativo = "ativo" in c ? c.ativo : (c as ProdutoDoCatalogo).disponivel;
  return {
    id: c.id,
    nome: c.nome,
    precoCentavos: c.precoCentavos,
    disponivel: ativo,
    precosPorTamanho: "precosPorTamanho" in c ? c.precosPorTamanho : {},
    maxQuantidade: "maxQuantidade" in c ? c.maxQuantidade : 1,
    ...("maxSabores" in c ? { maxSabores: c.maxSabores } : {}),
    origem: "loja",
  };
}

function ehBebida(p: ProdutoDoCatalogo) {
  return p.tipo === "beverage";
}

/**
 * Monta a ficha de um produto no fluxo de um nicho: cada etapa com as opções
 * de verdade da loja. Quando a loja não tem o cadastro daquela fonte (ex.:
 * nenhum tamanho cadastrado), usa a lista do modelo/ajuste; se nem isso
 * existir, a etapa sai da ficha — melhor pular a pergunta do que perguntar
 * sem dar opção.
 */
export function fichaDoItem(
  forma: FormaDePedido | null,
  nicho: Nicho,
  produto: ProdutoDoCatalogo,
  catalogo: CatalogoDaLoja,
): FichaDoItem {
  const etapas: EtapaResolvida[] = [];
  const porPeso = (forma?.regras?.produtos_por_peso ?? []).includes(produto.id);
  const categoriasDoNicho = new Set(
    Object.entries(forma?.categorias ?? {})
      .filter(([, n]) => n === nicho)
      .map(([id]) => id),
  );
  if (produto.categoriaId) categoriasDoNicho.add(produto.categoriaId);
  const sabores = catalogo.produtos.filter(
    (p) => !ehBebida(p) && p.categoriaId !== null && categoriasDoNicho.has(p.categoriaId),
  );

  for (const etapa of etapasEfetivas(forma, nicho)) {
    if (etapa.tipo === "peso" && !porPeso) continue;
    let opcoes: OpcaoResolvida[] = [];
    const daLoja = (): OpcaoResolvida[] => {
      switch (etapa.fonte) {
        case "tamanhos":
          return catalogo.tamanhos.map(opcaoDaLoja);
        case "variacoes":
          return catalogo.complementos.filter((c) => c.tipo === "borda").map(opcaoDaLoja);
        case "adicionais":
          return catalogo.complementos.filter((c) => c.tipo !== "borda").map(opcaoDaLoja);
        case "adicionais_gratis":
          return catalogo.complementos
            .filter((c) => c.tipo !== "borda" && c.precoCentavos === 0)
            .map(opcaoDaLoja);
        case "adicionais_pagos":
          return catalogo.complementos
            .filter((c) => c.tipo !== "borda" && c.precoCentavos > 0)
            .map(opcaoDaLoja);
        case "bebidas":
          return catalogo.produtos.filter(ehBebida).map(opcaoDaLoja);
        case "ingredientes":
          return produto.ingredientes.map((nome) => ({
            id: `ingrediente:${chaveDeNome(nome)}`,
            nome,
            precoCentavos: 0,
            disponivel: true,
            precosPorTamanho: {},
            maxQuantidade: 1,
            origem: "loja" as const,
          }));
        default:
          return [];
      }
    };
    if (etapa.tipo === "tamanho" || etapa.tipo === "escolha" || etapa.tipo === "remover") {
      // Ajuste do lojista com lista própria ganha de tudo; senão, o cadastro
      // da loja; senão, a sugestão do modelo.
      const ajustouLista = !!forma?.ajustes?.[nicho]?.[etapa.id]?.opcoes;
      opcoes = ajustouLista ? [] : etapa.fonte && etapa.fonte !== "fixas" ? daLoja() : [];
      if (!opcoes.length && etapa.opcoes?.length)
        opcoes = etapa.opcoes.map((o) => ({
          id: idDeFixa(etapa.id, o.nome),
          nome: o.nome,
          precoCentavos: o.precoCentavos,
          disponivel: true,
          precosPorTamanho: {},
          maxQuantidade: etapa.permiteRepetir ? 5 : 1,
          origem: "modelo",
        }));
      if (!opcoes.length) continue;
    }
    if (etapa.tipo === "sabores" && !sabores.length) continue;
    etapas.push({ ...etapa, opcoes_resolvidas: opcoes });
  }

  return {
    nicho,
    produto,
    etapas,
    porPeso,
    peso: regrasDePesoEfetivas(forma, nicho),
    regraDeSabores: regraDeSaboresEfetiva(forma),
    sabores,
  };
}

// ---------------------------------------------------------------------------
// O motor: escolhas → preço, pendências e descrição
// ---------------------------------------------------------------------------

export type Escolhas = {
  /** Por etapa: opções escolhidas (id e quantidade). Tamanho também entra aqui. */
  selecoes?: Record<string, { id: string; quantidade?: number }[]>;
  /** Pizzaria: sabores com a fração (partes). Sem partes, divide igual. */
  sabores?: { id: string; partes?: number }[];
  /** Etapas `texto`. */
  textos?: Record<string, string>;
  /** Etapa `agendamento`: "AAAA-MM-DDTHH:MM" (horário da loja). */
  agendamento?: string | null;
  /** Etapa `anexo`: endereços dos arquivos enviados. */
  anexos?: string[];
  pesoGramas?: number | null;
  observacao?: string | null;
  quantidade?: number;
};

export type CodigoDaMontagem =
  | "obrigatoria"
  | "minimo"
  | "maximo"
  | "opcao_inexistente"
  | "opcao_indisponivel"
  | "repetida"
  | "quantidade_da_opcao"
  | "sabores_demais"
  | "sabor_inexistente"
  | "sabor_indisponivel"
  | "partes_invalidas"
  | "sem_tamanho"
  | "peso_invalido"
  | "texto_longo"
  | "data_invalida"
  | "data_cedo_demais"
  | "anexos_demais"
  | "anexo_invalido"
  | "observacao_longa"
  | "quantidade_invalida"
  | "produto_indisponivel";

export type ErroDaMontagem = {
  etapa: string;
  codigo: CodigoDaMontagem;
  /** Em português, para o cliente ler. */
  mensagem: string;
};

export type LinhaDaMontagem = {
  etapa: string;
  titulo: string;
  texto: string;
  precoCentavos: Centavos;
};

export type ResultadoDaMontagem = {
  ok: boolean;
  erros: ErroDaMontagem[];
  /** Preço do produto antes das escolhas (ou dos sabores, na pizza; ou do peso). */
  precoBaseCentavos: Centavos;
  linhas: LinhaDaMontagem[];
  precoUnitarioCentavos: Centavos;
  quantidade: number;
  totalCentavos: Centavos;
  pesoAproximado: boolean;
  /** Para o resumo na tela e para a cozinha. */
  descricao: string;
};

function dividirArredondando(numerador: number, denominador: number): number {
  return Math.floor((2 * numerador + denominador) / (2 * denominador));
}

function nomeComPreco(nome: string, centavos: number, qtd = 1) {
  const prefixo = qtd > 1 ? `${qtd}x ` : "";
  return centavos > 0 ? `${prefixo}${nome} (+${formatarCentavos(centavos)})` : `${prefixo}${nome}`;
}

/** Valida "AAAA-MM-DDTHH:MM" de verdade (sem 31 de fevereiro). */
function lerDataHora(texto: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(texto);
  if (!m) return null;
  const [a, me, d, h, mi] = m.slice(1).map(Number);
  const dt = new Date(Date.UTC(a, me - 1, d, h, mi));
  if (
    dt.getUTCFullYear() !== a ||
    dt.getUTCMonth() !== me - 1 ||
    dt.getUTCDate() !== d ||
    h > 23 ||
    mi > 59
  )
    return null;
  return dt;
}

/**
 * Monta um item. SEMPRE devolve o preço do que já foi escolhido (para a tela
 * atualizar a cada toque) e a lista do que falta ou está errado — sem apagar
 * nada do que o cliente já escolheu. `ok` só é verdadeiro sem nenhum erro.
 *
 * `agora` é o relógio da loja no mesmo formato do agendamento (horário local
 * tratado como UTC), para a conta de antecedência não depender do fuso de
 * quem executa.
 */
export function montarItem(
  ficha: FichaDoItem,
  escolhas: Escolhas,
  opcoes: { agora?: Date } = {},
): ResultadoDaMontagem {
  const erros: ErroDaMontagem[] = [];
  const linhas: LinhaDaMontagem[] = [];
  const sel = escolhas.selecoes ?? {};
  const erro = (etapa: string, codigo: CodigoDaMontagem, mensagem: string) =>
    erros.push({ etapa, codigo, mensagem });

  if (!ficha.produto.disponivel)
    erro("produto", "produto_indisponivel", `${ficha.produto.nome} está indisponível no momento.`);

  const quantidade = escolhas.quantidade ?? 1;
  if (!Number.isInteger(quantidade) || quantidade < 1 || quantidade > LIMITES_DA_FORMA.quantidade)
    erro("quantidade", "quantidade_invalida", `Quantidade de 1 a ${LIMITES_DA_FORMA.quantidade}.`);

  let precoBase = ficha.produto.precoCentavos;
  let pesoAproximado = false;

  // Tamanho primeiro: ele muda o preço do produto, dos sabores e das opções.
  const etapaTamanho = ficha.etapas.find((e) => e.tipo === "tamanho");
  let tamanho: OpcaoResolvida | null = null;
  if (etapaTamanho) {
    const escolhido = sel[etapaTamanho.id] ?? [];
    if (escolhido.length > 1)
      erro(etapaTamanho.id, "maximo", `Escolha só 1 opção em "${etapaTamanho.titulo}".`);
    if (escolhido[0]) {
      const op = etapaTamanho.opcoes_resolvidas.find((o) => o.id === escolhido[0].id);
      if (!op)
        erro(etapaTamanho.id, "opcao_inexistente", "Esse tamanho não existe mais no cardápio.");
      else if (!op.disponivel)
        erro(etapaTamanho.id, "opcao_indisponivel", `O tamanho ${op.nome} está indisponível.`);
      else tamanho = op;
    }
    if (!tamanho && etapaTamanho.obrigatoria)
      erro(etapaTamanho.id, "sem_tamanho", `Escolha ${etapaTamanho.titulo.toLowerCase()}.`);
  }
  const chaveDoTamanho = tamanho ? chaveDeNome(tamanho.nome) : null;

  // O preço do produto no tamanho escolhido:
  //  - preço próprio do produto naquele tamanho, se cadastrado;
  //  - tamanho do cadastro da loja com preço: o preço do tamanho;
  //  - tamanho da lista do modelo: o preço do produto + o acréscimo da opção.
  if (tamanho && etapaTamanho) {
    const proprio = chaveDoTamanho ? ficha.produto.precosPorTamanho[chaveDoTamanho] : undefined;
    let preco: number;
    let acrescimo = 0;
    if (typeof proprio === "number") preco = proprio;
    else if (tamanho.origem === "loja" && tamanho.precoCentavos > 0) preco = tamanho.precoCentavos;
    else {
      preco = ficha.produto.precoCentavos;
      acrescimo = tamanho.precoCentavos;
    }
    precoBase = preco;
    linhas.push({
      etapa: etapaTamanho.id,
      titulo: etapaTamanho.titulo,
      texto: nomeComPreco(tamanho.nome, acrescimo),
      precoCentavos: acrescimo,
    });
  }

  // Sabores (pizza): o motor da Pizzaria Premium faz a conta, para o preço
  // ser o mesmo do configurador que já existe.
  const etapaSabores = ficha.etapas.find((e) => e.tipo === "sabores");
  if (etapaSabores) {
    const escolhidos = escolhas.sabores ?? [];
    const maxDoTamanho = tamanho?.maxSabores ?? etapaSabores.max ?? 1;
    const max = Math.min(etapaSabores.max ?? maxDoTamanho, maxDoTamanho);
    if (!escolhidos.length) {
      if (etapaSabores.obrigatoria) erro(etapaSabores.id, "minimo", "Escolha pelo menos 1 sabor.");
    } else if (escolhidos.length > max) {
      erro(
        etapaSabores.id,
        "sabores_demais",
        `Este tamanho aceita até ${max} sabor${max > 1 ? "es" : ""}.`,
      );
    } else if (tamanho) {
      const catalogo: CatalogoDePizza = {
        config: {
          ...CONFIG_PADRAO,
          regra: ficha.regraDeSabores,
        },
        tamanhos: [
          {
            chave: chaveDoTamanho!,
            nome: tamanho.nome,
            precoBaseCentavos: tamanho.precoCentavos,
            maxSabores: max,
            fatias: null,
            ativo: true,
          },
        ],
        sabores: ficha.sabores.map((s) => ({
          id: s.id,
          nome: s.nome,
          ativo: s.disponivel,
          precosPorTamanho: s.precosPorTamanho,
          extraEspecialCentavos: 0,
          ingredientes: s.ingredientes,
        })),
        bordas: [],
        adicionais: [],
      };
      const r = calcularPizza(catalogo, {
        tamanho: chaveDoTamanho!,
        sabores: escolhidos.map((s) => ({ id: s.id, ...(s.partes ? { partes: s.partes } : {}) })),
        quantidade: 1,
      });
      if (!r.ok) {
        for (const e of r.erros) {
          const codigo: CodigoDaMontagem =
            e.codigo === "sabor_inexistente"
              ? "sabor_inexistente"
              : e.codigo === "sabor_indisponivel"
                ? "sabor_indisponivel"
                : e.codigo === "sabores_demais"
                  ? "sabores_demais"
                  : e.codigo === "partes_invalidas"
                    ? "partes_invalidas"
                    : "opcao_inexistente";
          erro(etapaSabores.id, codigo, e.mensagem);
        }
      } else {
        precoBase = r.pizza.precoSaboresCentavos;
        const texto =
          r.pizza.sabores.length === 1
            ? `${r.pizza.sabores[0].nome} (inteira)`
            : r.pizza.sabores.map((s) => `${s.fracao} ${s.nome}`).join(" + ");
        linhas.push({
          etapa: etapaSabores.id,
          titulo: etapaSabores.titulo,
          texto:
            r.pizza.sabores.length > 1
              ? `${texto} — ${ficha.regraDeSabores === "maior_preco" ? "preço do sabor mais caro" : "preço pela média"}`
              : texto,
          precoCentavos: 0,
        });
      }
    } else {
      // Sem tamanho ainda: só confere se os sabores existem.
      for (const s of escolhidos) {
        const p = ficha.sabores.find((x) => x.id === s.id);
        if (!p)
          erro(etapaSabores.id, "sabor_inexistente", "Esse sabor não existe mais no cardápio.");
        else if (!p.disponivel)
          erro(etapaSabores.id, "sabor_indisponivel", `O sabor ${p.nome} está indisponível.`);
      }
    }
  }

  // Peso: o preço cadastrado é o do quilo.
  if (ficha.porPeso) {
    const etapaPeso = ficha.etapas.find((e) => e.tipo === "peso");
    const g = escolhas.pesoGramas;
    const { minimoGramas, maximoGramas, passoGramas } = ficha.peso;
    if (g === undefined || g === null) {
      erro(
        etapaPeso?.id ?? "peso",
        "peso_invalido",
        `Informe o peso (de ${minimoGramas} g a ${maximoGramas} g).`,
      );
    } else if (
      !Number.isInteger(g) ||
      g < minimoGramas ||
      g > maximoGramas ||
      (g - minimoGramas) % passoGramas !== 0
    ) {
      erro(
        etapaPeso?.id ?? "peso",
        "peso_invalido",
        `Peso de ${minimoGramas} g a ${maximoGramas} g, de ${passoGramas} em ${passoGramas} g.`,
      );
    } else {
      const porKg = precoBase;
      precoBase = dividirArredondando(porKg * g, 1000);
      pesoAproximado = true;
      linhas.push({
        etapa: etapaPeso?.id ?? "peso",
        titulo: etapaPeso?.titulo ?? "Peso",
        texto: `${g >= 1000 ? `${(g / 1000).toLocaleString("pt-BR")} kg` : `${g} g`} aprox. (${formatarCentavos(porKg)}/kg)`,
        precoCentavos: 0,
      });
    }
  }

  // Grupos de escolha e "retirar".
  for (const etapa of ficha.etapas) {
    if (etapa.tipo !== "escolha" && etapa.tipo !== "remover") continue;
    const escolhido = sel[etapa.id] ?? [];
    const vistos = new Set<string>();
    let soma = 0;
    const partesTexto: string[] = [];
    let total = 0;
    for (const e of escolhido) {
      const op = etapa.opcoes_resolvidas.find((o) => o.id === e.id);
      if (!op) {
        erro(etapa.id, "opcao_inexistente", `Uma opção de "${etapa.titulo}" não existe mais.`);
        continue;
      }
      if (!op.disponivel) {
        erro(etapa.id, "opcao_indisponivel", `${op.nome} está indisponível.`);
        continue;
      }
      if (vistos.has(op.id)) {
        erro(etapa.id, "repetida", `${op.nome} apareceu duas vezes.`);
        continue;
      }
      vistos.add(op.id);
      const qtd = e.quantidade ?? 1;
      const maxQtd = etapa.permiteRepetir ? op.maxQuantidade : 1;
      if (!Number.isInteger(qtd) || qtd < 1 || qtd > maxQtd) {
        erro(
          etapa.id,
          "quantidade_da_opcao",
          maxQtd > 1 ? `${op.nome}: no máximo ${maxQtd}.` : `${op.nome} entra só uma vez.`,
        );
        continue;
      }
      total += qtd;
      const unit =
        etapa.cobranca === "pago" && etapa.tipo !== "remover"
          ? chaveDoTamanho && typeof op.precosPorTamanho[chaveDoTamanho] === "number"
            ? op.precosPorTamanho[chaveDoTamanho]
            : op.precoCentavos
          : 0;
      soma += unit * qtd;
      partesTexto.push(
        etapa.tipo === "remover" ? `sem ${op.nome}` : nomeComPreco(op.nome, unit * qtd, qtd),
      );
    }
    const max = etapa.max ?? LIMITES_DA_FORMA.maxPorGrupo;
    if (total > max) erro(etapa.id, "maximo", `Em "${etapa.titulo}" escolha no máximo ${max}.`);
    if (total < etapa.min)
      erro(
        etapa.id,
        etapa.obrigatoria && total === 0 ? "obrigatoria" : "minimo",
        etapa.min === 1
          ? `Escolha uma opção em "${etapa.titulo}".`
          : `Em "${etapa.titulo}" escolha pelo menos ${etapa.min}.`,
      );
    if (partesTexto.length)
      linhas.push({
        etapa: etapa.id,
        titulo: etapa.titulo,
        texto: partesTexto.join(", "),
        precoCentavos: soma,
      });
  }

  // Texto livre (mensagem no bolo).
  for (const etapa of ficha.etapas.filter((e) => e.tipo === "texto")) {
    const t = (escolhas.textos?.[etapa.id] ?? "").trim();
    const max = etapa.maxCaracteres ?? LIMITES_DA_FORMA.textoLivre;
    if (t.length > max) erro(etapa.id, "texto_longo", `"${etapa.titulo}": até ${max} letras.`);
    else if (!t && etapa.obrigatoria) erro(etapa.id, "obrigatoria", `Preencha "${etapa.titulo}".`);
    if (t)
      linhas.push({
        etapa: etapa.id,
        titulo: etapa.titulo,
        texto: `"${t.slice(0, max)}"`,
        precoCentavos: 0,
      });
  }

  // Data e horário.
  const etapaData = ficha.etapas.find((e) => e.tipo === "agendamento");
  if (etapaData) {
    const t = (escolhas.agendamento ?? "").trim();
    if (!t) {
      if (etapaData.obrigatoria) erro(etapaData.id, "obrigatoria", "Escolha a data e o horário.");
    } else {
      const dt = lerDataHora(t);
      if (!dt) erro(etapaData.id, "data_invalida", "Data ou horário inválido.");
      else {
        const agora = opcoes.agora ?? new Date();
        const horas = etapaData.antecedenciaHoras ?? 0;
        if (dt.getTime() < agora.getTime() + horas * 3_600_000)
          erro(
            etapaData.id,
            "data_cedo_demais",
            horas > 0
              ? `Encomendas com pelo menos ${horas} h de antecedência.`
              : "Escolha um horário a partir de agora.",
          );
        else {
          const [d, h] = t.split("T");
          const [a, m, dia] = d.split("-");
          linhas.push({
            etapa: etapaData.id,
            titulo: etapaData.titulo,
            texto: `${dia}/${m}/${a} às ${h}`,
            precoCentavos: 0,
          });
        }
      }
    }
  }

  // Receita / foto: nunca trava; só confere o formato do que veio.
  const etapaAnexo = ficha.etapas.find((e) => e.tipo === "anexo");
  if (etapaAnexo) {
    const anexos = escolhas.anexos ?? [];
    if (anexos.length > LIMITES_DA_FORMA.anexos)
      erro(etapaAnexo.id, "anexos_demais", `Envie até ${LIMITES_DA_FORMA.anexos} arquivos.`);
    else if (
      anexos.some((a) => typeof a !== "string" || !/^https:\/\/\S+$/.test(a) || a.length > 2048)
    )
      erro(etapaAnexo.id, "anexo_invalido", "Um dos arquivos enviados não é válido.");
    linhas.push({
      etapa: etapaAnexo.id,
      titulo: etapaAnexo.titulo,
      texto: anexos.length
        ? `${anexos.length} arquivo${anexos.length > 1 ? "s" : ""} enviado${anexos.length > 1 ? "s" : ""}`
        : "não enviada — apresentar na entrega, se o produto exigir",
      precoCentavos: 0,
    });
  }

  // Observação.
  const obs = (escolhas.observacao ?? "").trim();
  const temEtapaObs = ficha.etapas.some((e) => e.tipo === "observacao");
  if (obs.length > LIMITES_DA_FORMA.observacao)
    erro(
      "observacao",
      "observacao_longa",
      `Observação de até ${LIMITES_DA_FORMA.observacao} letras.`,
    );
  else if (obs && temEtapaObs)
    linhas.push({ etapa: "observacao", titulo: "Observação", texto: obs, precoCentavos: 0 });

  const precoUnitario = precoBase + linhas.reduce((s, l) => s + l.precoCentavos, 0);
  const qtdValida = Number.isInteger(quantidade) && quantidade >= 1 ? quantidade : 1;
  const resultado: ResultadoDaMontagem = {
    ok: erros.length === 0,
    erros,
    precoBaseCentavos: precoBase,
    linhas,
    precoUnitarioCentavos: precoUnitario,
    quantidade: qtdValida,
    totalCentavos: precoUnitario * qtdValida,
    pesoAproximado,
    descricao: "",
  };
  resultado.descricao = descreverMontagem(ficha.nicho, ficha.produto.nome, resultado);
  return resultado;
}

/**
 * O texto que a cozinha lê (painel, impressão, notificação). Uma linha por
 * decisão, na ordem em que o cliente montou.
 */
export function descreverMontagem(
  nicho: Nicho,
  produto: string,
  r: Pick<ResultadoDaMontagem, "linhas" | "pesoAproximado">,
): string {
  const cabeca =
    nicho === "generico"
      ? produto.toUpperCase()
      : `${produto.toUpperCase()} (${MODELOS[nicho].nome.split(" /")[0]})`;
  const linhas = [cabeca, ...r.linhas.map((l) => `• ${l.titulo}: ${l.texto}`)];
  if (r.pesoAproximado) linhas.push("• Valor aproximado: pode variar na pesagem.");
  return linhas.join("\n");
}

// ---------------------------------------------------------------------------
// O registro que viaja com o pedido
// ---------------------------------------------------------------------------

export const VERSAO_DO_REGISTRO_DA_MONTAGEM = 1;

/**
 * A FOTOGRAFIA do item montado, gravada no pedido (`items[].montagem_nicho`):
 * nomes, escolhas e preços como estavam na hora da compra. Se o cardápio
 * mudar amanhã, o pedido de hoje continua dizendo o que foi vendido.
 */
export type RegistroDaMontagem = {
  versao: typeof VERSAO_DO_REGISTRO_DA_MONTAGEM;
  nicho: Nicho;
  produto_id: string;
  produto: string;
  linhas: { etapa: string; titulo: string; texto: string; preco_centavos: number }[];
  preco_base_centavos: number;
  preco_unitario_centavos: number;
  quantidade: number;
  total_centavos: number;
  peso_aproximado: boolean;
  descricao: string;
};

export function registrarMontagem(ficha: FichaDoItem, r: ResultadoDaMontagem): RegistroDaMontagem {
  return {
    versao: VERSAO_DO_REGISTRO_DA_MONTAGEM,
    nicho: ficha.nicho,
    produto_id: ficha.produto.id,
    produto: ficha.produto.nome,
    linhas: r.linhas.map((l) => ({
      etapa: l.etapa,
      titulo: l.titulo,
      texto: l.texto,
      preco_centavos: l.precoCentavos,
    })),
    preco_base_centavos: r.precoBaseCentavos,
    preco_unitario_centavos: r.precoUnitarioCentavos,
    quantidade: r.quantidade,
    total_centavos: r.totalCentavos,
    peso_aproximado: r.pesoAproximado,
    descricao: r.descricao,
  };
}

/**
 * Confere se um registro que chegou num pedido FECHA A CONTA: base + linhas =
 * unitário, unitário × quantidade = total, tudo em centavos inteiros. Quem
 * recebe o pedido não refaz o cardápio do site; confere a aritmética, como já
 * se faz com a pizza (`conferirRegistroDaPizza`).
 */
export function conferirRegistroDaMontagem(registro: unknown): string[] {
  const erros: string[] = [];
  if (!registro || typeof registro !== "object") return ["registro ausente"];
  const r = registro as RegistroDaMontagem;
  const inteiro = (v: unknown) => typeof v === "number" && Number.isInteger(v) && v >= 0;
  if (r.versao !== VERSAO_DO_REGISTRO_DA_MONTAGEM) erros.push("versão do registro desconhecida");
  if (!ehNicho(r.nicho)) erros.push("nicho desconhecido");
  if (!Array.isArray(r.linhas)) erros.push("linhas inválidas");
  for (const c of ["preco_base_centavos", "preco_unitario_centavos", "total_centavos"] as const)
    if (!inteiro(r[c])) erros.push(`${c} inválido`);
  if (
    !Number.isInteger(r.quantidade) ||
    r.quantidade < 1 ||
    r.quantidade > LIMITES_DA_FORMA.quantidade
  )
    erros.push("quantidade inválida");
  if (typeof r.descricao !== "string" || r.descricao.length > 4000)
    erros.push("descrição inválida");
  if (erros.length) return erros;
  let soma = r.preco_base_centavos;
  for (const l of r.linhas) {
    if (!l || !inteiro(l.preco_centavos) || typeof l.texto !== "string") {
      erros.push("linha inválida");
      return erros;
    }
    soma += l.preco_centavos;
  }
  if (soma !== r.preco_unitario_centavos) erros.push("as escolhas não somam o preço unitário");
  if (r.preco_unitario_centavos * r.quantidade !== r.total_centavos)
    erros.push("preço unitário x quantidade não dá o total");
  return erros;
}

// ---------------------------------------------------------------------------
// Mapeamento das categorias existentes
// ---------------------------------------------------------------------------

function simplificar(t: string) {
  return t
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function casaPalavra(nome: string, palavras: readonly string[]) {
  const alvo = ` ${simplificar(nome).replace(/[^a-z0-9-]+/g, " ")} `;
  return palavras.some((p) => {
    const limpa = simplificar(p);
    return limpa.endsWith("-") ? alvo.includes(` ${limpa}`) : alvo.includes(` ${limpa} `);
  });
}

export type DestinoDaCategoria = {
  categoriaId: string;
  nome: string;
  destino: Nicho;
  motivo: string;
  produtos: number;
  /** Nomes de alguns produtos, para o lojista reconhecer. */
  exemplos: string[];
};

export type PlanoDeMapeamento = {
  nicho: Nicho;
  categorias: DestinoDaCategoria[];
  noFluxo: number;
  noGenerico: number;
  semCategoria: number;
  /** Sempre zero: o mapeamento nunca apaga nem esconde produto. Fica aqui para a tela e os testes provarem. */
  removidos: 0;
  /** Produtos que o mapeamento sugere vender por peso (mercado/doceria). */
  sugeridosPorPeso: string[];
  explicacoes: string[];
};

const PALAVRAS_DE_BEBIDA = MODELOS.bebidas.palavras;

/**
 * Sugere qual fluxo cada categoria vai usar. É só sugestão: o lojista vê,
 * troca o que quiser e só então confirma. Nunca apaga nem esconde produto —
 * o que não se encaixa continua no fluxo genérico.
 */
export function sugerirMapeamento(nicho: Nicho, catalogo: CatalogoDaLoja): PlanoDeMapeamento {
  const modelo = MODELOS[nicho];
  const porCategoria = new Map<string, ProdutoDoCatalogo[]>();
  let semCategoria = 0;
  for (const p of catalogo.produtos) {
    if (!p.categoriaId || !catalogo.categorias.some((c) => c.id === p.categoriaId)) {
      semCategoria += 1;
      continue;
    }
    porCategoria.set(p.categoriaId, [...(porCategoria.get(p.categoriaId) ?? []), p]);
  }

  const categorias: DestinoDaCategoria[] = catalogo.categorias.map((c) => {
    const produtos = porCategoria.get(c.id) ?? [];
    const base = {
      categoriaId: c.id,
      nome: c.nome,
      produtos: produtos.length,
      exemplos: produtos.slice(0, 3).map((p) => p.nome),
    };
    const soBebida = produtos.length > 0 && produtos.every(ehBebida);
    const nomeDeBebida = casaPalavra(c.nome, PALAVRAS_DE_BEBIDA);
    if (nicho === "generico")
      return { ...base, destino: "generico" as Nicho, motivo: "Fluxo genérico (o de hoje)." };
    if (nicho !== "bebidas" && (soBebida || nomeDeBebida))
      return { ...base, destino: "generico" as Nicho, motivo: "Bebidas seguem no fluxo simples." };
    if (casaPalavra(c.nome, modelo.palavras))
      return { ...base, destino: nicho, motivo: `O nome combina com ${modelo.nome}.` };
    if (nicho === "pizzaria" && produtos.some((p) => p.tipo === "flavor"))
      return { ...base, destino: nicho, motivo: "Tem produtos cadastrados como sabor." };
    // Outro nicho reconhecido pelo nome (ex.: "Açaí" dentro de uma pizzaria).
    const outro = NICHOS.find(
      (n) =>
        n !== nicho &&
        n !== "generico" &&
        MODELOS[n].alcance === "palavras" &&
        casaPalavra(c.nome, MODELOS[n].palavras),
    );
    if (outro)
      return {
        ...base,
        destino: outro,
        motivo: `O nome combina com ${MODELOS[outro].nome}: usa o fluxo próprio, no mesmo carrinho.`,
      };
    if (modelo.alcance === "loja")
      return { ...base, destino: nicho, motivo: `Toda a loja usa o fluxo de ${modelo.nome}.` };
    return {
      ...base,
      destino: "generico" as Nicho,
      motivo: "Não se encaixa no fluxo do nicho: continua no genérico.",
    };
  });

  const noFluxo = categorias
    .filter((c) => c.destino !== "generico")
    .reduce((s, c) => s + c.produtos, 0);
  const noGenerico =
    categorias.filter((c) => c.destino === "generico").reduce((s, c) => s + c.produtos, 0) +
    semCategoria;

  const sugeridosPorPeso =
    nicho === "mercado" || nicho === "doceria"
      ? catalogo.produtos
          .filter((p) => /(\bkg\b|\/\s*kg|por quilo|\bquilo\b|a granel)/i.test(p.nome))
          .map((p) => p.id)
      : [];

  const explicacoes: string[] = [];
  if (nicho === "pizzaria") {
    const pizzas = categorias.filter((c) => c.destino === "pizzaria");
    if (pizzas.length)
      explicacoes.push(
        `Os produtos de ${pizzas.map((c) => `"${c.nome}"`).join(", ")} passam a ser escolhidos como SABORES, com o preço de cada tamanho (o preço por tamanho do produto, ou o preço do tamanho).`,
      );
    if (!catalogo.tamanhos.some((t) => t.ativo))
      explicacoes.push(
        "Atenção: não há tamanho cadastrado. Cadastre os tamanhos em Cardápio → Tamanhos para o cliente conseguir escolher.",
      );
  }
  if (sugeridosPorPeso.length)
    explicacoes.push(
      `${sugeridosPorPeso.length} produto(s) com "kg" no nome vão ser vendidos por peso (o preço cadastrado vira o preço do quilo).`,
    );
  explicacoes.push("Nenhum produto é apagado, escondido ou tem o preço alterado.");
  if (noGenerico)
    explicacoes.push(
      `${noGenerico} produto(s) continuam no fluxo genérico, do jeito que estão hoje.`,
    );

  return {
    nicho,
    categorias,
    noFluxo,
    noGenerico,
    semCategoria,
    removidos: 0,
    sugeridosPorPeso,
    explicacoes,
  };
}

/** A forma pronta para gravar, a partir do plano revisado pelo lojista. */
export function formaDoPlano(
  plano: PlanoDeMapeamento,
  opcoes: {
    agora: Date;
    origem: FormaDePedido["origem"];
    anterior?: FormaDePedido | null;
    /** Trocas que o lojista fez na revisão: categoria → nicho. */
    trocas?: Record<string, Nicho>;
  },
): FormaDePedido {
  const categorias: Record<string, Nicho> = {};
  for (const c of plano.categorias) {
    const destino = opcoes.trocas?.[c.categoriaId] ?? c.destino;
    if (destino !== "generico") categorias[c.categoriaId] = destino;
  }
  // Ajustes e regras anteriores continuam valendo (o lojista não perde o que
  // ajustou ao trocar de nicho e voltar).
  const anteriores = opcoes.anterior?.regras ?? {};
  const regras: AjustesDeRegras = { ...anteriores };
  if (plano.sugeridosPorPeso.length)
    regras.produtos_por_peso = [
      ...new Set([...(anteriores.produtos_por_peso ?? []), ...plano.sugeridosPorPeso]),
    ];
  return {
    versao: VERSAO_DA_FORMA,
    nicho: plano.nicho,
    aplicado_em: opcoes.agora.toISOString(),
    origem: opcoes.origem,
    ajustes: opcoes.anterior?.ajustes ?? {},
    regras,
    categorias,
  };
}

/** Resumo curto, para listas e para a integração. */
export function resumoDaForma(forma: FormaDePedido | null) {
  if (!forma)
    return {
      nicho: "generico" as Nicho,
      nome: MODELOS.generico.nome,
      escolhido: false,
      aplicado_em: null as string | null,
      categorias_no_fluxo: 0,
    };
  return {
    nicho: forma.nicho,
    nome: MODELOS[forma.nicho].nome,
    escolhido: true,
    aplicado_em: forma.aplicado_em,
    categorias_no_fluxo: Object.keys(forma.categorias).length,
  };
}
