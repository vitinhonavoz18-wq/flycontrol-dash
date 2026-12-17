/**
 * "Entrar sem senha": o consultor pede um link no e-mail, toca nele e já
 * entra no app. Puro: sem React, sem rede.
 *
 * O link volta para o portal do consultor. Se o servidor de login mandar
 * para a página inicial do site (endereço não liberado na configuração),
 * este bilhete guardado no aparelho leva o consultor ao portal mesmo assim.
 */

export const CHAVE_DESTINO_DO_LINK = "fly-consultor-destino-do-link";
export const DESTINO_DO_CONSULTOR = "/affiliates/dashboard";
/** O link do e-mail vale por pouco tempo; o bilhete também. */
export const VALIDADE_DO_BILHETE_MS = 60 * 60 * 1000;

export function bilheteDoLink(agora: number = Date.now()): string {
  return JSON.stringify({ destino: DESTINO_DO_CONSULTOR, em: agora });
}

/**
 * Para onde levar quem acabou de entrar pelo link, ou `null` se não há
 * bilhete válido ou a pessoa já está na área do consultor.
 */
export function destinoDepoisDoLink(
  guardado: string | null | undefined,
  caminhoAtual: string,
  agora: number = Date.now(),
): string | null {
  if (!guardado) return null;
  let b: { destino?: unknown; em?: unknown };
  try {
    b = JSON.parse(guardado);
  } catch {
    return null;
  }
  if (b.destino !== DESTINO_DO_CONSULTOR || typeof b.em !== "number") return null;
  if (agora - b.em > VALIDADE_DO_BILHETE_MS || agora < b.em) return null;
  if (caminhoAtual === "/affiliates" || caminhoAtual.startsWith("/affiliates/")) return null;
  return DESTINO_DO_CONSULTOR;
}
