/**
 * A chave do Muse (FLYDELIVERY_API_KEY).
 *
 * Formato: `fdk_live_<identificador>_<segredo>`
 *   - identificador: 12 letras/números, público — é o "número do crachá",
 *     aparece mascarado na tela e serve para achar a chave no banco;
 *   - segredo: 32 bytes sorteados por gerador criptográfico, em base64url.
 *
 * O banco guarda só o identificador e o RESUMO (SHA-256) da chave inteira. É
 * como o cofre guardar a impressão digital, e não o dedo: dá para conferir quem
 * chegou, mas quem roubar o banco não sai com uma chave que abre a porta.
 *
 * Por ser 32 bytes aleatórios, um resumo rápido (SHA-256) basta — não há
 * senha fraca para proteger contra adivinhação, como haveria com senha humana.
 */

export const PREFIXO_DA_CHAVE = "fdk_live_";
const FORMATO = /^fdk_live_([a-z0-9]{12})_([A-Za-z0-9_-]{43})$/;
const ALFABETO_ID = "abcdefghijklmnopqrstuvwxyz0123456789";

function base64Url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function identificadorAleatorio(): string {
  // Rejeição de viés: só aceita bytes < 252 (múltiplo de 36).
  const saida: string[] = [];
  while (saida.length < 12) {
    const bytes = new Uint8Array(24);
    crypto.getRandomValues(bytes);
    for (const b of bytes) {
      if (b < 252 && saida.length < 12) saida.push(ALFABETO_ID[b % 36]);
    }
  }
  return saida.join("");
}

export type ChaveGerada = { chave: string; keyId: string };

/** Sorteia uma chave nova. Só o servidor chama isto. */
export function gerarChave(): ChaveGerada {
  const segredo = new Uint8Array(32);
  crypto.getRandomValues(segredo);
  const keyId = identificadorAleatorio();
  return { chave: `${PREFIXO_DA_CHAVE}${keyId}_${base64Url(segredo)}`, keyId };
}

/** Separa o identificador; `null` se o texto nem tem o formato de uma chave. */
export function lerChave(texto: string): { keyId: string; chave: string } | null {
  const chave = String(texto ?? "").trim();
  const m = FORMATO.exec(chave);
  return m ? { keyId: m[1], chave } : null;
}

/** Lê `Authorization: Bearer <chave>`. */
export function chaveDoCabecalho(authorization: string | null): string {
  const valor = String(authorization ?? "");
  return /^Bearer\s+/i.test(valor) ? valor.replace(/^Bearer\s+/i, "").trim() : "";
}

/** SHA-256 em hexadecimal. */
export async function resumoDaChave(chave: string): Promise<string> {
  const dados = new TextEncoder().encode(chave);
  const hash = await crypto.subtle.digest("SHA-256", dados);
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** O que a tela mostra depois da emissão. */
export function chaveMascarada(keyId: string): string {
  return `${PREFIXO_DA_CHAVE}${keyId}_••••••••`;
}

/** Comparação que não entrega pistas pelo tempo de resposta. */
export function iguaisSemVazar(a: string, b: string): boolean {
  const A = new TextEncoder().encode(a);
  const B = new TextEncoder().encode(b);
  let diff = A.length ^ B.length;
  const n = Math.max(A.length, B.length);
  for (let i = 0; i < n; i++) diff |= (A[i] ?? 0) ^ (B[i] ?? 0);
  return diff === 0;
}

/** Token de uso único (prévia, convite, confirmação): 32 bytes em base64url. */
export function tokenAleatorio(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return base64Url(bytes);
}
