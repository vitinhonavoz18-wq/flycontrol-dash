/**
 * Endereço público do painel, para montar links de prévia e convite.
 *
 * `FLYCONTROL_PUBLIC_URL` (nome técnico antigo, mantido) manda; sem ele, usa a
 * origem da própria requisição. Fica sempre em https, exceto em localhost.
 */
export const ENDERECO_OFICIAL_DO_PAINEL = "https://flydelivery.app";

export function enderecoPublicoDoPainel(request?: Request): string {
  const configurado = (process.env.FLYCONTROL_PUBLIC_URL || "").trim().replace(/\/+$/, "");
  if (configurado) return configurado;
  if (request?.url) {
    try {
      return new URL(request.url).origin;
    } catch {
      /* cai no oficial */
    }
  }
  return ENDERECO_OFICIAL_DO_PAINEL;
}
