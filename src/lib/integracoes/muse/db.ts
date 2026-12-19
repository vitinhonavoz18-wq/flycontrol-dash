/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * O "balcão" do banco que os serviços da integração usam.
 *
 * Em produção é o `supabaseAdmin` (chave de serviço — por isso TODA função
 * daqui confere loja e permissão antes de ler ou gravar). Nos testes é um
 * banco falso em memória com o mesmo jeito de falar.
 *
 * As tabelas novas ainda não estão no arquivo de tipos gerado; por isso o
 * tipo é solto aqui, como em `src/lib/crm/db.ts`.
 */
export type Db = {
  from: (tabela: string) => any;
  rpc: (fn: string, args?: Record<string, unknown>) => any;
};

export type Resultado<T> = { data: T | null; error: { message: string; code?: string } | null };

/** Lança em erro de banco — quem chama trata como falha interna (500). */
export function ou<T>(r: Resultado<T>, onde: string): T {
  if (r.error) throw new ErroDeBanco(onde, r.error);
  return r.data as T;
}

export class ErroDeBanco extends Error {
  constructor(
    public onde: string,
    public causa: { message: string; code?: string },
  ) {
    super(`[${onde}] ${causa.message}`);
  }
}

export async function sha256Hex(texto: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texto));
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** JSON com as chaves em ordem: o mesmo conteúdo sempre dá o mesmo resumo. */
export function jsonCanonico(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(jsonCanonico).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.keys(v as object)
      .sort()
      .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${jsonCanonico((v as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v ?? null);
}
