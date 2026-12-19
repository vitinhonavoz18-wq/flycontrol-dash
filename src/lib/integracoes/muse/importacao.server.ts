/**
 * Importação em lote com ATUALIZAÇÃO por identificador estável.
 *
 * A importação manual do painel (MenuImportDialog) só ACRESCENTA: mandar o
 * mesmo arquivo duas vezes cria tudo em dobro. Aqui cada item é procurado
 * antes — primeiro pela `ref` estável que o Muse dá a ele, depois pelo nome
 * no mesmo lugar — e então:
 *   - não existe  → cria;
 *   - existe      → altera SÓ os campos enviados (o que não veio, fica);
 *   - igual       → não mexe.
 *
 * Modo "mesclar" (padrão) nunca tira nada do cardápio. Modo "substituir"
 * arquiva (não apaga) o que não veio no arquivo — e por isso exige uma
 * autorização obtida na simulação, presa à loja e à versão do cardápio.
 */
import { chaveDeNome } from "@/lib/pizza/motorDePreco";
import type { CardapioNormalizado, ItemNormalizado } from "./cardapioMuse";
import { chaveDoNome } from "./cardapioMuse";
import { centavosParaReais, formatarReais } from "./dinheiro";
import { valoresDeInsercao } from "./alteracoes";
import type { Catalogo, ItemDoCatalogo, Tipo } from "./catalogo";
import { atualizarComVersao, gravarRef } from "./aplicar.server";
import { enfileirar, type EntradaDaFila } from "./sincronizacao.server";
import { ou, type Db } from "./db";

export type ModoDeImportacao = "mesclar" | "substituir";

export type LinhaDeImportacao = {
  caminho: string;
  tipo: Tipo;
  nome: string;
  status:
    | "criar"
    | "alterar"
    | "sem_mudanca"
    | "arquivar"
    | "criado"
    | "alterado"
    | "arquivado"
    | "conflito"
    | "erro";
  id: string | null;
  diferencas: { campo: string; antes: unknown; depois: unknown }[];
  erro?: string;
};

export type ResultadoDaImportacao = {
  linhas: LinhaDeImportacao[];
  arquivamentos: number;
  fila: EntradaDaFila[];
};

type Passo =
  | {
      tipo: "insert";
      linha: LinhaDeImportacao;
      tabela: string;
      entidade: string;
      valores: Record<string, unknown>;
      ref: string | null;
      categoriaDe?: string;
    }
  | {
      tipo: "update";
      linha: LinhaDeImportacao;
      tabela: string;
      entidade: string;
      item: ItemDoCatalogo;
      campos: Record<string, unknown>;
      sync: "update" | "status";
    };

const TABELA: Record<string, string> = {
  category: "menu_categories",
  product: "menu_products",
  extra: "menu_extras",
  pizza_size: "pizzeria_pizza_sizes",
};

function achar(
  cat: Catalogo,
  tipo: Tipo,
  ref: string | null,
  nome: string,
  categoriaId?: string | null,
) {
  const candidatos = cat.itens.filter(
    (i) => i.tipo === tipo && (categoriaId === undefined || i.categoriaId === categoriaId),
  );
  if (ref) {
    const porRef = cat.itens.find((i) => i.tipo === tipo && i.ref === ref);
    if (porRef) return porRef;
  }
  return candidatos.find((i) => chaveDoNome(i.nome) === chaveDoNome(nome)) ?? null;
}

export function planejarImportacao(
  cat: Catalogo,
  c: CardapioNormalizado,
  modo: ModoDeImportacao,
): { passos: Passo[]; linhas: LinhaDeImportacao[]; arquivamentos: number } {
  const passos: Passo[] = [];
  const linhas: LinhaDeImportacao[] = [];
  const tocados = new Set<string>();

  const linha = (
    caminho: string,
    tipo: Tipo,
    nome: string,
    id: string | null,
  ): LinhaDeImportacao => {
    const l: LinhaDeImportacao = { caminho, tipo, nome, status: "sem_mudanca", id, diferencas: [] };
    linhas.push(l);
    return l;
  };
  const diff = (
    l: LinhaDeImportacao,
    campos: Record<string, unknown>,
    campo: string,
    antes: unknown,
    depois: unknown,
    coluna: string,
    valor: unknown,
  ) => {
    if (depois === null || depois === undefined) return; // não informado: mantém
    if (JSON.stringify(antes) === JSON.stringify(depois)) return;
    l.diferencas.push({ campo, antes, depois });
    campos[coluna] = valor;
  };

  // ---- tamanhos -------------------------------------------------------
  c.tamanhos.forEach((t, i) => {
    const existente = achar(cat, "tamanho", t.ref, t.nome);
    const l = linha(`tamanhos[${i}]`, "tamanho", t.nome, existente?.id ?? null);
    if (!existente) {
      l.status = "criar";
      l.diferencas.push({ campo: "novo", antes: null, depois: formatarReais(t.precoCentavos) });
      passos.push({
        tipo: "insert",
        linha: l,
        tabela: TABELA.pizza_size,
        entidade: "pizza_size",
        ref: t.ref,
        valores: {
          pizzeria_id: cat.lojaId,
          name: t.nome,
          price: centavosParaReais(t.precoCentavos),
          slices: t.fatias,
          max_flavors: t.maxSabores,
          sort_order: t.ordem ?? i,
          active: true,
        },
      });
      return;
    }
    tocados.add(existente.id);
    const campos: Record<string, unknown> = {};
    diff(
      l,
      campos,
      "preco_centavos",
      existente.precoCentavos,
      t.precoCentavos,
      "price",
      centavosParaReais(t.precoCentavos),
    );
    diff(l, campos, "fatias", existente.linha.slices ?? null, t.fatias, "slices", t.fatias);
    diff(
      l,
      campos,
      "max_sabores",
      existente.linha.max_flavors ?? null,
      t.maxSabores,
      "max_flavors",
      t.maxSabores,
    );
    if (Object.keys(campos).length) {
      l.status = "alterar";
      passos.push({
        tipo: "update",
        linha: l,
        tabela: TABELA.pizza_size,
        entidade: "pizza_size",
        item: existente,
        campos,
        sync: "update",
      });
    }
  });

  const planejarItem = (
    item: ItemNormalizado,
    caminho: string,
    tipo: "produto" | "bebida" | "borda" | "adicional",
    categoriaId: string | null | undefined,
    categoriaPasso?: string,
  ) => {
    const existente =
      categoriaId === undefined && tipo === "produto"
        ? null
        : achar(cat, tipo, item.ref, item.nome, tipo === "produto" ? categoriaId : undefined);
    const l = linha(caminho, tipo, item.nome, existente?.id ?? null);
    const entidade = tipo === "borda" || tipo === "adicional" ? "extra" : "product";
    if (!existente) {
      l.status = "criar";
      l.diferencas.push({
        campo: "novo",
        antes: null,
        depois:
          item.precoCentavos !== null ? formatarReais(item.precoCentavos) : "preço por tamanho",
      });
      passos.push({
        tipo: "insert",
        linha: l,
        tabela: TABELA[entidade],
        entidade,
        ref: item.ref,
        valores: valoresDeInsercao(cat.lojaId, tipo, item, categoriaId ?? null),
        categoriaDe: categoriaPasso,
      });
      return;
    }
    tocados.add(existente.id);
    const campos: Record<string, unknown> = {};
    let sync: "update" | "status" = "status";
    if (item.precoCentavos !== null) {
      diff(
        l,
        campos,
        "preco_centavos",
        existente.precoCentavos,
        item.precoCentavos,
        "price",
        centavosParaReais(item.precoCentavos),
      );
    }
    if (item.precosPorTamanhoCentavos) {
      const mapa = { ...(existente.precosPorTamanhoCentavos ?? {}) };
      for (const [k, v] of Object.entries(item.precosPorTamanhoCentavos)) mapa[chaveDeNome(k)] = v;
      diff(
        l,
        campos,
        "precos_por_tamanho_centavos",
        existente.precosPorTamanhoCentavos,
        mapa,
        "pizza_size_prices_cents",
        mapa,
      );
    }
    if (entidade === "product") {
      diff(
        l,
        campos,
        "descricao",
        existente.descricao,
        item.descricao,
        "description",
        item.descricao,
      );
      diff(
        l,
        campos,
        "imagem_url",
        existente.imagemUrl,
        item.imagemUrl,
        "image_url",
        item.imagemUrl,
      );
      diff(
        l,
        campos,
        "ingredientes",
        existente.ingredientes,
        item.ingredientes,
        "ingredients",
        item.ingredientes,
      );
    }
    if (Object.keys(campos).length) sync = "update";
    if (item.disponivel !== null) {
      if (entidade === "product")
        diff(
          l,
          campos,
          "disponivel",
          existente.disponivel,
          item.disponivel,
          "available",
          item.disponivel,
        );
      else diff(l, campos, "ativo", existente.ativo, item.disponivel, "active", item.disponivel);
    }
    if (Object.keys(campos).length) {
      l.status = "alterar";
      passos.push({
        tipo: "update",
        linha: l,
        tabela: TABELA[entidade],
        entidade,
        item: existente,
        campos,
        sync,
      });
    }
  };

  // ---- categorias e itens --------------------------------------------
  const categoriasExistentes = cat.itens.filter((i) => i.tipo === "categoria");
  let proximaOrdem = categoriasExistentes.reduce((m, i) => Math.max(m, (i.ordem ?? 0) + 1), 0);
  c.categorias.forEach((categoria, i) => {
    const existente = achar(cat, "categoria", categoria.ref, categoria.nome);
    const l = linha(`categorias[${i}]`, "categoria", categoria.nome, existente?.id ?? null);
    let chavePasso: string | undefined;
    if (!existente) {
      l.status = "criar";
      chavePasso = `categoria:${i}`;
      passos.push({
        tipo: "insert",
        linha: l,
        tabela: TABELA.category,
        entidade: "category",
        ref: categoria.ref,
        valores: {
          pizzeria_id: cat.lojaId,
          name: categoria.nome,
          description: categoria.descricao,
          image_url: categoria.imagemUrl,
          order_index: categoria.ordem ?? proximaOrdem++,
          active: true,
          is_pizza: categoria.pizza,
        },
      });
    } else {
      tocados.add(existente.id);
      const campos: Record<string, unknown> = {};
      diff(
        l,
        campos,
        "descricao",
        existente.descricao,
        categoria.descricao,
        "description",
        categoria.descricao,
      );
      diff(
        l,
        campos,
        "imagem_url",
        existente.imagemUrl,
        categoria.imagemUrl,
        "image_url",
        categoria.imagemUrl,
      );
      diff(l, campos, "ordem", existente.ordem, categoria.ordem, "order_index", categoria.ordem);
      if (categoria.pizza && !existente.pizza)
        diff(l, campos, "pizza", false, true, "is_pizza", true);
      if (Object.keys(campos).length) {
        l.status = "alterar";
        passos.push({
          tipo: "update",
          linha: l,
          tabela: TABELA.category,
          entidade: "category",
          item: existente,
          campos,
          sync: "update",
        });
      }
    }
    categoria.itens.forEach((item, j) =>
      planejarItem(
        item,
        `categorias[${i}].itens[${j}]`,
        "produto",
        existente ? existente.id : undefined,
        chavePasso,
      ),
    );
  });
  c.bebidas.forEach((b, i) => planejarItem(b, `bebidas[${i}]`, "bebida", null));
  c.bordas.forEach((b, i) => planejarItem(b, `bordas[${i}]`, "borda", null));
  c.adicionais.forEach((b, i) => planejarItem(b, `adicionais[${i}]`, "adicional", null));

  // ---- substituir: arquiva o que não veio ----------------------------
  let arquivamentos = 0;
  if (modo === "substituir") {
    const listas: Tipo[] = [];
    if (c.categorias.length) listas.push("categoria", "produto");
    if (c.bebidas.length) listas.push("bebida");
    if (c.bordas.length) listas.push("borda");
    if (c.adicionais.length) listas.push("adicional");
    if (c.tamanhos.length) listas.push("tamanho");
    for (const it of cat.itens) {
      if (!listas.includes(it.tipo) || tocados.has(it.id) || !it.ativo) continue;
      const l = linha(`(fora do arquivo)`, it.tipo, it.nome, it.id);
      l.status = "arquivar";
      l.diferencas.push({ campo: "ativo", antes: true, depois: false });
      arquivamentos += 1;
      passos.push({
        tipo: "update",
        linha: l,
        tabela: TABELA[it.entidade],
        entidade: it.entidade,
        item: it,
        campos: { active: false },
        sync: "status",
      });
    }
  }
  return { passos, linhas, arquivamentos };
}

/** Grava o plano de importação. Itens de categoria nova esperam a categoria existir. */
export async function aplicarImportacao(
  db: Db,
  lojaId: string,
  plano: ReturnType<typeof planejarImportacao>,
  operationId: string | null,
): Promise<ResultadoDaImportacao> {
  const fila: EntradaDaFila[] = [];
  const idDaCategoriaNova = new Map<string, string>();
  const FINAL: Record<string, LinhaDeImportacao["status"]> = {
    criar: "criado",
    alterar: "alterado",
    arquivar: "arquivado",
  };

  for (const p of plano.passos) {
    if (p.tipo === "insert") {
      const valores = { ...p.valores };
      if (p.categoriaDe) {
        const catId = idDaCategoriaNova.get(p.categoriaDe);
        if (!catId) {
          p.linha.status = "erro";
          p.linha.erro = "A categoria deste item não foi criada.";
          continue;
        }
        valores.category_id = catId;
      }
      const { data, error } = await db.from(p.tabela).insert(valores).select("*").single();
      if (error || !data) {
        console.error("[muse] importação insert", p.tabela, error?.message);
        p.linha.status = "erro";
        p.linha.erro = "Não foi possível gravar no painel.";
        continue;
      }
      p.linha.id = data.id;
      p.linha.status = "criado";
      await gravarRef(db, lojaId, p.entidade, data.id, p.ref);
      if (p.entidade === "category") {
        const indice = /^categorias\[(\d+)\]$/.exec(p.linha.caminho)?.[1];
        if (indice !== undefined) idDaCategoriaNova.set(`categoria:${indice}`, data.id);
      }
      fila.push({
        entity: p.entidade as EntradaDaFila["entity"],
        entity_id: data.id,
        action: "create",
      });
      continue;
    }
    const nova = await atualizarComVersao(db, p.tabela, lojaId, p.item.id, p.item.versao, p.campos);
    if (!nova) {
      p.linha.status = "conflito";
      p.linha.erro = "Alterado no painel durante a importação; nada foi sobrescrito.";
      continue;
    }
    p.linha.status = FINAL[p.linha.status] ?? p.linha.status;
    fila.push({
      entity: p.entidade as EntradaDaFila["entity"],
      entity_id: p.item.id,
      action: nova.external_id ? p.sync : "create",
    });
  }
  await enfileirar(db, lojaId, operationId, fila);
  return { linhas: plano.linhas, arquivamentos: plano.arquivamentos, fila };
}

/** Totais para a resposta. */
export function resumirLinhas(linhas: LinhaDeImportacao[]) {
  const conta = (s: LinhaDeImportacao["status"][]) =>
    linhas.filter((l) => s.includes(l.status)).length;
  return {
    criados: conta(["criar", "criado"]),
    alterados: conta(["alterar", "alterado"]),
    sem_mudanca: conta(["sem_mudanca"]),
    arquivados: conta(["arquivar", "arquivado"]),
    conflitos: conta(["conflito"]),
    erros: conta(["erro"]),
  };
}

export { ou };
