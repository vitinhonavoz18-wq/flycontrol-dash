/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Histórico de operações e repetição segura (Idempotency-Key).
 *
 * Toda escrita do Muse chega com um `Idempotency-Key`. É o número do pedido
 * no bloquinho do garçom: se a cozinha recebe o mesmo número duas vezes
 * (porque a resposta se perdeu e o Muse tentou de novo), ela devolve o prato
 * que já saiu — não faz outro.
 *
 *  - mesmo número + mesmo pedido  → devolve a resposta guardada;
 *  - mesmo número + pedido diferente → recusa (422), sem gravar nada;
 *  - mesmo número com o primeiro ainda em preparo → 409, tente em instantes.
 *
 * O registro guarda só o resultado de negócio: nunca a chave, senha ou token.
 */
import { ou, sha256Hex, jsonCanonico, type Db } from "./db";
import type { ChaveAutenticada } from "./autenticacao.server";

export type InicioDeOperacao =
  | { tipo: "nova"; id: string }
  | { tipo: "repetida"; id: string; status: number; corpo: unknown }
  | { tipo: "recusada"; status: number; codigo: string; mensagem: string };

export async function resumoDoPedido(
  metodo: string,
  caminho: string,
  corpo: unknown,
): Promise<string> {
  return sha256Hex(`${metodo.toUpperCase()} ${caminho}\n${jsonCanonico(corpo ?? null)}`);
}

export async function iniciarOperacao(
  db: Db,
  chave: ChaveAutenticada,
  p: {
    operacao: string;
    idempotencyKey: string | null;
    resumo: string;
    lojaId?: string | null;
    draftId?: string | null;
  },
): Promise<InicioDeOperacao> {
  const linha = {
    key_id: chave.id,
    operation: p.operacao,
    idempotency_key: p.idempotencyKey,
    request_hash: p.resumo,
    pizzeria_id: p.lojaId ?? null,
    draft_id: p.draftId ?? null,
    status: "running",
  };
  const { data, error } = await db
    .from("integration_operations")
    .insert(linha)
    .select("id")
    .single();
  if (!error && data) return { tipo: "nova", id: String(data.id) };

  if (error?.code !== "23505" || !p.idempotencyKey) {
    throw new Error(`[operacao] não foi possível registrar: ${error?.message}`);
  }
  const anterior = ou<Record<string, any> | null>(
    await db
      .from("integration_operations")
      .select("id, request_hash, status, http_status, result, operation")
      .eq("key_id", chave.id)
      .eq("idempotency_key", p.idempotencyKey)
      .maybeSingle(),
    "iniciarOperacao",
  );
  if (!anterior) throw new Error("[operacao] conflito sem registro anterior");
  if (anterior.request_hash !== p.resumo) {
    return {
      tipo: "recusada",
      status: 422,
      codigo: "idempotency_key_reutilizada",
      mensagem:
        "Este Idempotency-Key já foi usado com um pedido diferente. Use uma chave nova para um pedido novo.",
    };
  }
  if (anterior.status === "running") {
    return {
      tipo: "recusada",
      status: 409,
      codigo: "operacao_em_andamento",
      mensagem: `A operação ${anterior.id} ainda está em andamento. Consulte GET /operations/${anterior.id}.`,
    };
  }
  return {
    tipo: "repetida",
    id: String(anterior.id),
    status: Number(anterior.http_status) || 200,
    corpo: anterior.result,
  };
}

export async function concluirOperacao(
  db: Db,
  id: string,
  p: {
    status: "succeeded" | "failed" | "rejected" | "sync_pending";
    http: number;
    corpo: unknown;
    lojaId?: string | null;
    draftId?: string | null;
    confirmationHash?: string | null;
  },
): Promise<void> {
  const campos: Record<string, unknown> = {
    status: p.status,
    http_status: p.http,
    result: p.corpo ?? null,
  };
  if (p.lojaId !== undefined) campos.pizzeria_id = p.lojaId;
  if (p.draftId !== undefined) campos.draft_id = p.draftId;
  if (p.confirmationHash) campos.confirmation_hash = p.confirmationHash;
  const { error } = await db.from("integration_operations").update(campos).eq("id", id);
  if (error) console.error("[muse] falha ao concluir operação", id, error.message);
}

/** Registro de leitura (sem Idempotency-Key): só histórico. */
export async function registrarLeitura(
  db: Db,
  chave: ChaveAutenticada,
  operacao: string,
  lojaId: string | null,
  http: number,
): Promise<void> {
  await db.from("integration_operations").insert({
    key_id: chave.id,
    operation: operacao,
    pizzeria_id: lojaId,
    status: http < 400 ? "succeeded" : "rejected",
    http_status: http,
    result: null,
  });
}
