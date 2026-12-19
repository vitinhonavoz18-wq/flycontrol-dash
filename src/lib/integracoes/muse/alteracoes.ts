/**
 * Planejamento das alterações pedidas pelo Muse. NÃO grava nada.
 *
 * Recebe a foto do cardápio da loja e a lista de pedidos ("Calabresa grande
 * para R$ 49,90", "pausar Coca-Cola 2 L") e devolve, item por item:
 *   - qual item do cardápio foi encontrado (ou por que não foi);
 *   - o antes e o depois de cada campo;
 *   - o pacote exato a gravar.
 *
 * A mesma função serve para a simulação (dry_run) e para a gravação de
 * verdade — assim o que o Muse mostra na prévia é exatamente o que será feito.
 *
 * PRINCÍPIOS
 *  - Só muda o campo pedido. Preço da Calabresa GRANDE não toca na MÉDIA.
 *  - Dúvida não vira chute: dois itens com o mesmo nome = "ambíguo", com as
 *    opções, e nada é gravado para aquele pedido.
 *  - Um item de outra loja simplesmente não existe aqui (a foto é só desta).
 */

import { chaveDeNome } from "@/lib/pizza/motorDePreco";
import { conferirItemAvulso, chaveDoNome, lerImagem } from "./cardapioMuse";
import { centavosParaReais, formatarReais, lerPrecoDoItem } from "./dinheiro";
import {
  TABELA_DA_ENTIDADE,
  visivel,
  type Catalogo,
  type ItemDoCatalogo,
  type Tipo,
} from "./catalogo";

export const ACOES = [
  "alterar_preco",
  "pausar",
  "reativar",
  "arquivar",
  "alterar",
  "criar",
] as const;
export type Acao = (typeof ACOES)[number];

/** Arquivar mais do que isto num envio exige autorização com prévia. */
export const LIMITE_DE_ARQUIVAMENTO_SEM_CONFIRMACAO = 5;

export type Alvo = {
  id?: string;
  ref?: string;
  nome?: string;
  tipo?: Tipo;
  categoria?: string;
};

export type PedidoDeAlteracao = {
  acao: Acao;
  alvo?: Alvo;
  tamanho?: string;
  preco_centavos?: number;
  preco_texto?: string;
  campos?: Record<string, unknown>;
  versao_esperada?: string;
  /** Para "criar": tipo do item novo e os dados dele. */
  tipo?: Tipo;
  categoria?: Alvo;
  item?: Record<string, unknown>;
};

export type Diferenca = { campo: string; antes: unknown; depois: unknown };

export type Gravacao =
  | {
      tipo: "update";
      tabela: string;
      entidade: ItemDoCatalogo["entidade"];
      id: string;
      versao: string | null;
      campos: Record<string, unknown>;
      sync: "update" | "status";
    }
  | {
      tipo: "insert";
      tabela: string;
      entidade: ItemDoCatalogo["entidade"];
      valores: Record<string, unknown>;
      ref: string | null;
      /** Índice do pedido de criação de categoria de que este item depende. */
      dependeDe?: number;
    };

export type ResultadoDoPedido = {
  indice: number;
  acao: string;
  status: "ok" | "sem_mudanca" | "erro" | "conflito";
  alvo?: { id: string | null; ref: string | null; nome: string; tipo: Tipo };
  diferencas: Diferenca[];
  codigo?: string;
  erro?: string;
  opcoes?: { id: string; nome: string; tipo: Tipo; categoria: string | null; ref: string | null }[];
};

export type Plano = {
  resultados: ResultadoDoPedido[];
  gravacoes: Gravacao[];
  /** Quantos itens o plano arquiva (para a regra de remoção em massa). */
  arquivamentos: number;
  temErro: boolean;
};

const TIPOS: Tipo[] = ["categoria", "produto", "bebida", "borda", "adicional", "tamanho", "combo"];

function opcao(i: ItemDoCatalogo) {
  return { id: i.id, nome: i.nome, tipo: i.tipo, categoria: i.categoriaNome, ref: i.ref };
}

type Encontro =
  | { ok: true; item: ItemDoCatalogo; tamanho?: string | null }
  | { ok: false; codigo: string; erro: string; opcoes?: ResultadoDoPedido["opcoes"] };

function filtrar(itens: ItemDoCatalogo[], alvo: Alvo): ItemDoCatalogo[] {
  let lista = itens;
  if (alvo.tipo) lista = lista.filter((i) => i.tipo === alvo.tipo);
  if (alvo.categoria) {
    const k = chaveDoNome(alvo.categoria);
    lista = lista.filter((i) => i.categoriaNome && chaveDoNome(i.categoriaNome) === k);
  }
  return lista;
}

/** Acha o item. `tamanho` só vale para preço por tamanho. */
export function localizar(cat: Catalogo, alvo: Alvo | undefined, tamanho?: string): Encontro {
  if (!alvo || typeof alvo !== "object") {
    return { ok: false, codigo: "alvo_ausente", erro: 'Informe o "alvo" (id, ref ou nome).' };
  }
  if (alvo.tipo && !TIPOS.includes(alvo.tipo)) {
    return {
      ok: false,
      codigo: "tipo_invalido",
      erro: `Tipo "${alvo.tipo}" desconhecido. Use: ${TIPOS.join(", ")}.`,
    };
  }
  if (alvo.id) {
    const item = cat.itens.find((i) => i.id === alvo.id);
    // Item de outra loja e item inexistente respondem igual.
    return item
      ? { ok: true, item, tamanho }
      : { ok: false, codigo: "nao_encontrado", erro: "Nenhum item com este id nesta loja." };
  }
  if (alvo.ref) {
    const lista = filtrar(cat.itens, { tipo: alvo.tipo }).filter((i) => i.ref === alvo.ref);
    if (lista.length === 1) return { ok: true, item: lista[0], tamanho };
    if (lista.length > 1) {
      return {
        ok: false,
        codigo: "ambiguo",
        erro: `A ref "${alvo.ref}" existe em mais de um tipo. Informe o tipo.`,
        opcoes: lista.map(opcao),
      };
    }
    return {
      ok: false,
      codigo: "nao_encontrado",
      erro: `Nenhum item com ref "${alvo.ref}" nesta loja.`,
    };
  }
  if (!alvo.nome || typeof alvo.nome !== "string") {
    return { ok: false, codigo: "alvo_ausente", erro: 'Informe "id", "ref" ou "nome" no alvo.' };
  }

  const base = filtrar(cat.itens, alvo);
  const k = chaveDoNome(alvo.nome);
  const exatos = base.filter((i) => chaveDoNome(i.nome) === k);

  if (tamanho) {
    // "Calabresa" + tamanho "Grande": pode ser a Calabresa com preço por
    // tamanho OU um produto separado chamado "Calabresa Grande".
    const variante = base.filter((i) => chaveDoNome(i.nome) === k + chaveDoNome(tamanho));
    if (exatos.length && variante.length) {
      return {
        ok: false,
        codigo: "ambiguo",
        erro: `Existe "${alvo.nome}" com tamanhos e também um item "${variante[0].nome}". Diga qual.`,
        opcoes: [...exatos, ...variante].map(opcao),
      };
    }
    if (!exatos.length && variante.length === 1)
      return { ok: true, item: variante[0], tamanho: null };
    if (!exatos.length && variante.length > 1) {
      return {
        ok: false,
        codigo: "ambiguo",
        erro: "Mais de um item com este nome.",
        opcoes: variante.map(opcao),
      };
    }
  } else if (!exatos.length) {
    // "Calabresa Grande" sem tamanho informado: tenta separar o tamanho do nome.
    const tamanhos = cat.itens.filter((i) => i.tipo === "tamanho");
    for (const t of tamanhos) {
      const kt = chaveDoNome(t.nome);
      if (kt && k.endsWith(kt) && k.length > kt.length) {
        const raiz = k.slice(0, -kt.length);
        const achados = base.filter(
          (i) => chaveDoNome(i.nome) === raiz && i.precosPorTamanhoCentavos,
        );
        if (achados.length === 1) return { ok: true, item: achados[0], tamanho: t.nome };
      }
    }
  }

  if (exatos.length === 1) return { ok: true, item: exatos[0], tamanho };
  if (exatos.length > 1) {
    return {
      ok: false,
      codigo: "ambiguo",
      erro: `Há ${exatos.length} itens chamados "${alvo.nome}". Informe o tipo, a categoria, o id ou a ref.`,
      opcoes: exatos.map(opcao),
    };
  }
  const parecidos = base.filter((i) => k && chaveDoNome(i.nome).includes(k)).slice(0, 10);
  return {
    ok: false,
    codigo: "nao_encontrado",
    erro: `Nenhum item chamado "${alvo.nome}" nesta loja.`,
    ...(parecidos.length ? { opcoes: parecidos.map(opcao) } : {}),
  };
}

/** Campos que a ação "alterar" aceita, por tipo. Nada de finanças, dono ou loja. */
const CAMPOS_EDITAVEIS: Record<string, Tipo[]> = {
  nome: TIPOS,
  descricao: ["categoria", "produto", "bebida", "combo"],
  // Adicional com foto: a coluna `menu_extras.image_url` vem da migração
  // 20261222120000. Borda fica de fora: o site não mostra foto de borda.
  imagem_url: ["categoria", "produto", "bebida", "combo", "adicional"],
  ingredientes: ["produto"],
  ordem: ["categoria", "tamanho"],
};

type Trabalho = {
  item: ItemDoCatalogo;
  campos: Record<string, unknown>;
  sync: "update" | "status";
  versao: string | null;
};

export function planejar(cat: Catalogo, pedidos: PedidoDeAlteracao[]): Plano {
  const resultados: ResultadoDoPedido[] = [];
  const trabalhos = new Map<string, Trabalho>();
  const insercoes: Gravacao[] = [];
  let arquivamentos = 0;
  const tamanhosDaLoja = cat.itens.filter((i) => i.tipo === "tamanho");
  // Cópia de trabalho: dois pedidos no mesmo item somam, não se atropelam.
  const atual = new Map(cat.itens.map((i) => [i.id, { ...i }]));

  pedidos.forEach((p, indice) => {
    const r: ResultadoDoPedido = {
      indice,
      acao: String(p?.acao ?? ""),
      status: "ok",
      diferencas: [],
    };
    resultados.push(r);
    const falha = (codigo: string, erro: string, opcoes?: ResultadoDoPedido["opcoes"]) => {
      r.status = codigo === "conflito" ? "conflito" : "erro";
      r.codigo = codigo;
      r.erro = erro;
      if (opcoes?.length) r.opcoes = opcoes;
    };

    if (!p || typeof p !== "object" || !ACOES.includes(p.acao)) {
      falha("acao_invalida", `Ação desconhecida. Use: ${ACOES.join(", ")}.`);
      return;
    }

    // ---- criar ---------------------------------------------------------
    if (p.acao === "criar") {
      planejarCriacao(cat, p, r, insercoes, falha);
      return;
    }

    const achado = localizar(cat, p.alvo, p.tamanho);
    if (!achado.ok) {
      falha(achado.codigo, achado.erro, achado.opcoes);
      return;
    }
    const original = achado.item;
    const item = atual.get(original.id)!;
    r.alvo = { id: item.id, ref: item.ref, nome: item.nome, tipo: item.tipo };

    if (p.versao_esperada && p.versao_esperada !== original.versao) {
      falha(
        "conflito",
        `"${item.nome}" foi alterado depois da leitura (versão ${original.versao ?? "?"}). Leia o cardápio de novo antes de mudar.`,
      );
      return;
    }

    const t = trabalhos.get(item.id) ?? {
      item: original,
      campos: {},
      sync: "status" as const,
      versao: original.versao,
    };
    const mudancas: Diferenca[] = [];
    const muda = (
      campo: string,
      antes: unknown,
      depois: unknown,
      coluna: string,
      valor: unknown,
      sync: "update" | "status",
    ) => {
      if (JSON.stringify(antes) === JSON.stringify(depois)) return;
      mudancas.push({ campo, antes, depois });
      t.campos[coluna] = valor;
      if (sync === "update") t.sync = "update";
    };

    switch (p.acao) {
      case "alterar_preco": {
        const preco = lerPrecoDoItem(p);
        if (!preco)
          return falha("preco_ausente", "Informe preco_centavos (ex.: 4990 para R$ 49,90).");
        if (!preco.ok) return falha("preco_invalido", preco.motivo);
        if (item.tipo === "categoria") return falha("acao_invalida", "Categoria não tem preço.");
        if (item.tipo === "combo") {
          return falha(
            "nao_suportado",
            "Alterar preço de combo ainda não é feito pela integração (o site recebe o combo inteiro). Use o painel; pausar e reativar combo funcionam.",
          );
        }
        const tam = achado.tamanho;
        if (tam) {
          if (item.tipo !== "produto" && item.tipo !== "borda" && item.tipo !== "adicional") {
            return falha("acao_invalida", `"${item.nome}" não tem preço por tamanho.`);
          }
          const chave = chaveDeNome(tam);
          const existe =
            tamanhosDaLoja.some((x) => chaveDeNome(x.nome) === chave) ||
            Object.prototype.hasOwnProperty.call(item.precosPorTamanhoCentavos ?? {}, chave);
          if (!existe) {
            return falha(
              "tamanho_inexistente",
              `A loja não tem o tamanho "${tam}". Tamanhos: ${tamanhosDaLoja.map((x) => x.nome).join(", ") || "nenhum"}.`,
            );
          }
          const mapa = { ...(item.precosPorTamanhoCentavos ?? {}) };
          const antes = mapa[chave] ?? null;
          mapa[chave] = preco.centavos;
          muda(
            `preco_centavos[${tam}]`,
            antes === null ? null : formatarReais(antes),
            formatarReais(preco.centavos),
            "pizza_size_prices_cents",
            mapa,
            "update",
          );
          item.precosPorTamanhoCentavos = mapa;
        } else {
          if (item.precosPorTamanhoCentavos && item.tipo !== "tamanho") {
            return falha(
              "tamanho_necessario",
              `"${item.nome}" tem preço por tamanho (${Object.keys(item.precosPorTamanhoCentavos).join(", ")}). Informe "tamanho".`,
            );
          }
          const coluna = "price";
          muda(
            "preco_centavos",
            item.precoCentavos === null ? null : formatarReais(item.precoCentavos),
            formatarReais(preco.centavos),
            coluna,
            centavosParaReais(preco.centavos),
            "update",
          );
          item.precoCentavos = preco.centavos;
        }
        break;
      }
      case "pausar":
      case "reativar": {
        const ligar = p.acao === "reativar";
        if (item.entidade === "product") {
          muda("disponivel", item.disponivel, ligar, "available", ligar, "status");
          item.disponivel = ligar;
          if (ligar && !item.ativo) {
            muda("ativo", item.ativo, true, "active", true, "status");
            item.ativo = true;
          }
        } else {
          muda("ativo", item.ativo, ligar, "active", ligar, "status");
          item.ativo = ligar;
        }
        break;
      }
      case "arquivar": {
        muda("ativo", item.ativo, false, "active", false, "status");
        if (item.ativo) arquivamentos += 1;
        item.ativo = false;
        break;
      }
      case "alterar": {
        const campos = p.campos;
        if (
          !campos ||
          typeof campos !== "object" ||
          Array.isArray(campos) ||
          !Object.keys(campos).length
        ) {
          return falha(
            "campos_ausentes",
            'Informe "campos" com o que mudar (nome, descricao, imagem_url, ingredientes, ordem).',
          );
        }
        for (const [campo, valor] of Object.entries(campos)) {
          const permitidos = CAMPOS_EDITAVEIS[campo];
          if (!permitidos) {
            return falha(
              "campo_nao_permitido",
              `O campo "${campo}" não pode ser alterado por aqui. Permitidos: ${Object.keys(CAMPOS_EDITAVEIS).join(", ")}. Preço usa a ação alterar_preco.`,
            );
          }
          if (!permitidos.includes(item.tipo)) {
            return falha("campo_nao_permitido", `"${campo}" não se aplica a ${item.tipo}.`);
          }
        }
        if ("nome" in campos) {
          const nome =
            typeof campos.nome === "string" ? campos.nome.trim().replace(/\s+/g, " ") : "";
          if (!nome || nome.length > 120)
            return falha("nome_invalido", "Nome vazio ou com mais de 120 caracteres.");
          const colide = cat.itens.some(
            (o) =>
              o.id !== item.id &&
              o.tipo === item.tipo &&
              o.categoriaId === item.categoriaId &&
              chaveDoNome(o.nome) === chaveDoNome(nome),
          );
          if (colide) return falha("ja_existe", `Já existe outro ${item.tipo} chamado "${nome}".`);
          muda("nome", item.nome, nome, "name", nome, "update");
          item.nome = nome;
        }
        if ("descricao" in campos) {
          const v = campos.descricao;
          if (v !== null && (typeof v !== "string" || v.length > 1000))
            return falha("descricao_invalida", "Texto de até 1000 caracteres, ou null.");
          const d = v ? String(v).trim() || null : null;
          muda("descricao", item.descricao, d, "description", d, "update");
        }
        if ("imagem_url" in campos) {
          const errosImg: { caminho: string; codigo: string; erro: string }[] = [];
          const url =
            campos.imagem_url === null
              ? null
              : lerImagem({ erros: errosImg, avisos: [] }, campos.imagem_url, "imagem_url");
          if (errosImg.length) return falha("imagem_invalida", errosImg[0].erro);
          muda("imagem_url", item.imagemUrl, url, "image_url", url, "update");
        }
        if ("ingredientes" in campos) {
          const v = campos.ingredientes;
          if (
            v !== null &&
            (!Array.isArray(v) || v.length > 40 || v.some((x) => typeof x !== "string"))
          ) {
            return falha("ingredientes_invalidos", "Lista de até 40 textos, ou null.");
          }
          const lista = v ? (v as string[]).map((x) => x.trim()).filter(Boolean) : null;
          muda("ingredientes", item.ingredientes, lista, "ingredients", lista, "update");
        }
        if ("ordem" in campos) {
          const v = campos.ordem;
          if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > 10000)
            return falha("ordem_invalida", "Inteiro de 0 a 10000.");
          muda(
            "ordem",
            item.ordem,
            v,
            item.tipo === "categoria" ? "order_index" : "sort_order",
            v,
            "update",
          );
        }
        break;
      }
    }

    if (r.status !== "ok") return;
    if (!mudancas.length) {
      r.status = "sem_mudanca";
      return;
    }
    r.diferencas = mudancas;
    trabalhos.set(item.id, t);
  });

  const gravacoes: Gravacao[] = [...insercoes];
  for (const t of trabalhos.values()) {
    gravacoes.push({
      tipo: "update",
      tabela: TABELA_DA_ENTIDADE[t.item.entidade],
      entidade: t.item.entidade,
      id: t.item.id,
      versao: t.versao,
      campos: t.campos,
      sync: t.sync,
    });
  }
  return {
    resultados,
    gravacoes,
    arquivamentos,
    temErro: resultados.some((r) => r.status === "erro" || r.status === "conflito"),
  };
}

function planejarCriacao(
  cat: Catalogo,
  p: PedidoDeAlteracao,
  r: ResultadoDoPedido,
  insercoes: Gravacao[],
  falha: (codigo: string, erro: string, opcoes?: ResultadoDoPedido["opcoes"]) => void,
) {
  const tipo = p.tipo;
  if (!tipo || !["produto", "bebida", "borda", "adicional"].includes(tipo)) {
    return falha(
      "tipo_invalido",
      'Para "criar" informe tipo: produto, bebida, borda ou adicional (categorias e tamanhos entram pela importação).',
    );
  }
  const { item, erros } = conferirItemAvulso(p.item, `alteracoes[${r.indice}].item`);
  if (!item)
    return falha(
      erros[0]?.codigo ?? "item_invalido",
      erros.map((e) => `${e.caminho}: ${e.erro}`).join(" "),
    );

  let categoria: ItemDoCatalogo | null = null;
  if (tipo === "produto") {
    const achado = localizar(cat, { ...(p.categoria ?? {}), tipo: "categoria" });
    if (!achado.ok)
      return falha(
        achado.codigo === "alvo_ausente" ? "categoria_ausente" : achado.codigo,
        `Categoria: ${achado.erro}`,
        achado.opcoes,
      );
    categoria = achado.item;
  }
  if (
    item.precosPorTamanhoCentavos &&
    tipo !== "produto" &&
    tipo !== "borda" &&
    tipo !== "adicional"
  ) {
    return falha("acao_invalida", "Preço por tamanho só em produto, borda ou adicional.");
  }
  const tamanhos = cat.itens.filter((i) => i.tipo === "tamanho");
  for (const t of Object.keys(item.precosPorTamanhoCentavos ?? {})) {
    if (!tamanhos.some((x) => chaveDeNome(x.nome) === chaveDeNome(t))) {
      return falha("tamanho_inexistente", `A loja não tem o tamanho "${t}".`);
    }
  }
  const mesmoLugar = cat.itens.filter(
    (i) => i.tipo === tipo && (tipo !== "produto" || i.categoriaId === categoria?.id),
  );
  const repetido = mesmoLugar.find(
    (i) => chaveDoNome(i.nome) === chaveDoNome(item.nome) || (item.ref && i.ref === item.ref),
  );
  if (repetido) {
    return falha(
      "ja_existe",
      `Já existe "${repetido.nome}" (${tipo}). Use "alterar" ou "alterar_preco".`,
      [opcao(repetido)],
    );
  }
  const valores = valoresDeInsercao(cat.lojaId, tipo, item, categoria?.id ?? null);
  r.alvo = { id: null, ref: item.ref, nome: item.nome, tipo };
  r.diferencas = [{ campo: "novo", antes: null, depois: descreverNovo(item) }];
  insercoes.push({
    tipo: "insert",
    tabela: tipo === "borda" || tipo === "adicional" ? "menu_extras" : "menu_products",
    entidade: tipo === "borda" || tipo === "adicional" ? "extra" : "product",
    valores,
    ref: item.ref,
  });
}

function descreverNovo(item: ReturnType<typeof conferirItemAvulso>["item"] & object) {
  return {
    nome: item.nome,
    preco: item.precoCentavos !== null ? formatarReais(item.precoCentavos) : null,
    precos_por_tamanho: item.precosPorTamanhoCentavos
      ? Object.fromEntries(
          Object.entries(item.precosPorTamanhoCentavos).map(([k, v]) => [k, formatarReais(v)]),
        )
      : null,
  };
}

/** Linha a inserir no painel. Preço em REAIS na coluna `price`; por tamanho em centavos. */
export function valoresDeInsercao(
  lojaId: string,
  tipo: "produto" | "bebida" | "borda" | "adicional" | Tipo,
  item: NonNullable<ReturnType<typeof conferirItemAvulso>["item"]>,
  categoriaId: string | null,
): Record<string, unknown> {
  const mapa = item.precosPorTamanhoCentavos
    ? Object.fromEntries(
        Object.entries(item.precosPorTamanhoCentavos).map(([k, v]) => [chaveDeNome(k), v]),
      )
    : null;
  const precoBase = item.precoCentavos ?? (mapa ? Math.min(...Object.values(mapa)) : 0);
  if (tipo === "borda" || tipo === "adicional") {
    return {
      pizzeria_id: lojaId,
      name: item.nome,
      price: centavosParaReais(precoBase),
      extra_type: tipo === "borda" ? "borda" : "adicional",
      active: item.disponivel !== false,
      ...(mapa ? { pizza_size_prices_cents: mapa } : {}),
      ...(tipo === "adicional" && item.imagemUrl ? { image_url: item.imagemUrl } : {}),
    };
  }
  return {
    pizzeria_id: lojaId,
    name: item.nome,
    description: item.descricao,
    price: centavosParaReais(precoBase),
    image_url: item.imagemUrl,
    category_id: tipo === "bebida" ? null : categoriaId,
    product_type: tipo === "bebida" ? "beverage" : "standard",
    active: true,
    available: item.disponivel !== false,
    ...(mapa ? { pizza_size_prices_cents: mapa } : {}),
    ...(item.ingredientes ? { ingredients: item.ingredientes } : {}),
  };
}

export { visivel };
