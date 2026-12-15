/**
 * Quando duas linhas do painel apontam para o MESMO item do site.
 *
 * Aconteceu de verdade: a importação deixou o mesmo produto duas vezes no
 * painel (um "product" e um "standard"), as duas ligadas ao mesmo item do
 * site. O lojista desativou a cópia sobrando — e o painel mandou "esconder"
 * para o site, que escondeu o item inteiro, inclusive o da cópia que ele
 * queria manter. O cliente deixou de ver o produto e o lojista não entendeu
 * por quê. É apagar uma etiqueta repetida e levar junto o produto da prateleira.
 *
 * Esta conta diz se existe OUTRA linha ligada ao mesmo item do site que ainda
 * precisa dele. Se existir, esconder ou excluir no site não pode acontecer.
 */

type LinhaDoCardapio = {
  id: string;
  external_id?: string | null;
  active?: boolean | null;
  available?: boolean | null;
};

const PREFIXOS_DO_SITE = /^sf_[a-z]+_/;

/** O mesmo item do site, com ou sem o prefixo que o painel às vezes guarda. */
export function codigoDoItemDoSite(externalId?: string | null): string | null {
  const limpo = externalId?.trim().replace(PREFIXOS_DO_SITE, "");
  return limpo ? limpo.toLowerCase() : null;
}

/**
 * Existe outra linha (que não é `alvo`) ligada ao mesmo item do site e que
 * continua ativa e disponível — ou seja, que ainda precisa dele no ar?
 */
export function outraLinhaPrecisaDoItem(
  alvo: Pick<LinhaDoCardapio, "id" | "external_id">,
  todas: LinhaDoCardapio[],
): boolean {
  const codigo = codigoDoItemDoSite(alvo.external_id);
  if (!codigo) return false;
  return todas.some(
    (linha) =>
      linha.id !== alvo.id &&
      codigoDoItemDoSite(linha.external_id) === codigo &&
      linha.active !== false &&
      linha.available !== false,
  );
}
