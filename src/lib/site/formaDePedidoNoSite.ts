/**
 * A forma de pedido traduzida para os códigos do SITE.
 *
 * O PROBLEMA
 *
 * Painel e site guardam a mesma categoria com códigos diferentes: no painel
 * a categoria "Açaí" é `3f2a…`; no site ela nasceu com outro código, que o
 * painel anota em `external_id`. A forma de pedido gravada no painel diz
 * "a categoria 3f2a… usa o fluxo do açaí" — se fosse assim para o site, ele
 * procuraria uma categoria que não existe lá e mostraria o fluxo simples.
 * É como mandar a comanda com o número da mesa do salão de cima para o
 * garçom do salão de baixo.
 *
 * O QUE ISTO FAZ
 *
 * Na hora de enviar, troca os códigos do painel pelos do site:
 *   - categoria → fluxo (`categorias`);
 *   - produtos vendidos por peso (`regras.produtos_por_peso`).
 * O que ainda não existe no site (categoria nunca publicada) fica de fora:
 * lá ela segue no fluxo simples até ser publicada e a forma reenviada.
 *
 * Só regra, sem banco: quem chama entrega o mapa de códigos.
 */

import { CHAVE_DA_FORMA, lerFormaDePedido, type FormaDePedido } from "./formaDePedido";

export type MapaDeIdsDoSite = {
  /** código no painel → código no site */
  categorias: Record<string, string>;
  produtos: Record<string, string>;
};

type LinhaComCodigo = { id: unknown; external_id?: unknown };

/**
 * Monta o mapa a partir das linhas do painel (`id` + `external_id`).
 * `normalizar` tira o prefixo que alguns códigos do site carregam
 * (ver `normalizeExternalId` em `utils/menuSync.ts`).
 */
export function mapaDasLinhas(
  linhas: { categorias: LinhaComCodigo[]; produtos: LinhaComCodigo[] },
  normalizar: (externo: string) => string | undefined = (e) => e,
): MapaDeIdsDoSite {
  const montar = (rows: LinhaComCodigo[]) => {
    const saida: Record<string, string> = {};
    for (const r of rows) {
      const ext = r.external_id ? normalizar(String(r.external_id)) : undefined;
      if (r.id && ext) saida[String(r.id)] = ext;
    }
    return saida;
  };
  return { categorias: montar(linhas.categorias), produtos: montar(linhas.produtos) };
}

export function formaParaOSite(forma: FormaDePedido, mapa: MapaDeIdsDoSite): FormaDePedido {
  const categorias: Record<string, FormaDePedido["categorias"][string]> = {};
  for (const [id, nicho] of Object.entries(forma.categorias ?? {})) {
    const noSite = mapa.categorias[id];
    if (noSite) categorias[noSite] = nicho;
  }
  const regras = { ...(forma.regras ?? {}) };
  if (Array.isArray(regras.produtos_por_peso)) {
    regras.produtos_por_peso = regras.produtos_por_peso
      .map((id) => mapa.produtos[id])
      .filter((id): id is string => !!id);
  }
  return { ...forma, categorias, regras };
}

/**
 * O `site_settings` que vai para o site: igual ao do painel, com a forma de
 * pedido traduzida. Sem a chave, nada muda. Forma ilegível vira `null`
 * (apaga lá), nunca um pacote quebrado.
 */
export function siteSettingsParaOSite<T extends Record<string, unknown>>(
  ss: T,
  mapa: MapaDeIdsDoSite,
): T {
  if (!ss || typeof ss !== "object" || !(CHAVE_DA_FORMA in ss)) return ss;
  const forma = lerFormaDePedido(ss);
  return { ...ss, [CHAVE_DA_FORMA]: forma ? formaParaOSite(forma, mapa) : null };
}

/** Lê do banco do painel os códigos do site desta loja. */
export async function carregarMapaDeIdsDoSite(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- cliente do painel ou de serviço
  db: any,
  pizzeriaId: string,
  normalizar?: (externo: string) => string | undefined,
): Promise<MapaDeIdsDoSite> {
  const [c, p] = await Promise.all([
    db.from("menu_categories").select("id, external_id").eq("pizzeria_id", pizzeriaId),
    db.from("menu_products").select("id, external_id").eq("pizzeria_id", pizzeriaId),
  ]);
  return mapaDasLinhas({ categorias: c?.data ?? [], produtos: p?.data ?? [] }, normalizar);
}
