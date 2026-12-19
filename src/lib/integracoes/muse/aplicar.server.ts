/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Leitura do cardápio de uma loja e gravação de um plano de alterações.
 *
 * Toda leitura e gravação leva `pizzeria_id` junto do `id`: mesmo que alguém
 * mande o id de um item de outra loja, a gravação não acha a linha.
 *
 * Detecção de alteração simultânea: cada update só vale se a versão
 * (`updated_at`) ainda for a que foi lida. Se o lojista salvou o mesmo item
 * no meio do caminho, a gravação não pega a linha e o item volta como
 * "conflito" — nada é sobrescrito às cegas.
 */
import { montarCatalogo, type Catalogo } from "./catalogo";
import type { Gravacao, Plano, ResultadoDoPedido } from "./alteracoes";
import { enfileirar, type EntradaDaFila } from "./sincronizacao.server";
import { ou, type Db } from "./db";

export async function lerCatalogo(db: Db, lojaId: string): Promise<Catalogo> {
  const q = (t: string) => db.from(t).select("*").eq("pizzeria_id", lojaId);
  const [categorias, produtos, extras, tamanhos, combos, refs] = await Promise.all([
    q("menu_categories"),
    q("menu_products"),
    q("menu_extras"),
    q("pizzeria_pizza_sizes"),
    q("combos"),
    db.from("integration_item_refs").select("entity, ref, entity_id").eq("pizzeria_id", lojaId),
  ]);
  return montarCatalogo(lojaId, {
    categorias: ou<any[]>(categorias, "catalogo") ?? [],
    produtos: ou<any[]>(produtos, "catalogo") ?? [],
    extras: ou<any[]>(extras, "catalogo") ?? [],
    tamanhos: ou<any[]>(tamanhos, "catalogo") ?? [],
    combos: ou<any[]>(combos, "catalogo") ?? [],
    refs: ou<any[]>(refs, "catalogo") ?? [],
  });
}

export type ItemGravado = { id: string; nome: string; entidade: string };

export type Aplicacao = {
  criados: ItemGravado[];
  alterados: ItemGravado[];
  conflitos: ItemGravado[];
  falhas: { nome: string; erro: string }[];
  fila: EntradaDaFila[];
};

/** Atualiza só se a versão ainda for a lida. Devolve a linha nova ou `null` (conflito). */
export async function atualizarComVersao(
  db: Db,
  tabela: string,
  lojaId: string,
  id: string,
  versao: string | null,
  campos: Record<string, unknown>,
): Promise<any | null> {
  let q = db.from(tabela).update(campos).eq("id", id).eq("pizzeria_id", lojaId);
  q = versao === null ? q.is("updated_at", null) : q.eq("updated_at", versao);
  const linhas = ou<any[]>(await q.select("*"), "atualizarComVersao");
  return linhas && linhas.length ? linhas[0] : null;
}

export async function gravarRef(
  db: Db,
  lojaId: string,
  entidade: string,
  entityId: string,
  ref: string | null,
): Promise<void> {
  if (!ref) return;
  const { error } = await db
    .from("integration_item_refs")
    .insert({ pizzeria_id: lojaId, entity: entidade, ref, entity_id: entityId });
  if (error && error.code !== "23505") throw new Error(`[ref] ${error.message}`);
}

export async function aplicarPlano(
  db: Db,
  lojaId: string,
  plano: Plano,
  catalogo: Catalogo,
  operationId: string | null,
): Promise<Aplicacao> {
  const saida: Aplicacao = { criados: [], alterados: [], conflitos: [], falhas: [], fila: [] };
  const porId = new Map(catalogo.itens.map((i) => [i.id, i]));

  for (const g of plano.gravacoes) {
    if (g.tipo === "insert") {
      const { data, error } = await db.from(g.tabela).insert(g.valores).select("*").single();
      if (error || !data) {
        saida.falhas.push({
          nome: String(g.valores.name),
          erro: "Não foi possível gravar no painel.",
        });
        console.error("[muse] insert", g.tabela, error?.message);
        continue;
      }
      await gravarRef(db, lojaId, g.entidade, data.id, g.ref);
      saida.criados.push({ id: data.id, nome: data.name, entidade: g.entidade });
      saida.fila.push({ entity: g.entidade, entity_id: data.id, action: "create" });
      continue;
    }
    const nova = await atualizarComVersao(db, g.tabela, lojaId, g.id, g.versao, g.campos);
    const item = porId.get(g.id);
    const ref = { id: g.id, nome: item?.nome ?? "", entidade: g.entidade };
    if (!nova) {
      saida.conflitos.push(ref);
      continue;
    }
    saida.alterados.push({ ...ref, nome: nova.name ?? ref.nome });
    saida.fila.push({
      entity: g.entidade,
      entity_id: g.id,
      action: nova.external_id ? g.sync : "create",
    });
  }
  await enfileirar(db, lojaId, operationId, saida.fila);
  return saida;
}

/** Marca nos resultados do plano os itens que deram conflito na gravação. */
export function marcarConflitos(resultados: ResultadoDoPedido[], ap: Aplicacao): void {
  const ids = new Set(ap.conflitos.map((c) => c.id));
  for (const r of resultados) {
    if (r.alvo?.id && ids.has(r.alvo.id) && r.status === "ok") {
      r.status = "conflito";
      r.codigo = "alterado_por_outra_pessoa";
      r.erro = `"${r.alvo.nome}" foi alterado no painel enquanto o Muse gravava. Nada foi sobrescrito; leia o cardápio e repita.`;
    }
  }
}

export type { Gravacao };
