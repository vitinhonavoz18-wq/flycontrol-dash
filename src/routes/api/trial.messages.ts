import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { asBillingDb } from "@/lib/billing/supabaseBridge";
import {
  trialMessageText,
  whatsappNumber,
  type TrialMessageRow,
} from "@/lib/billing/trialMessages";
import { comparaSemVazar } from "@/lib/crm/n8nAuth";

/**
 * A fila de mensagens do teste grátis, para o n8n buscar e entregar.
 *
 *   POST https://flydelivery.app/api/trial/messages
 *   Authorization: Bearer <TRIAL_MESSAGES_SECRET>
 *   { "limit": 20, "results": [{ "id": "...", "status": "sent"|"failed", "error": "..." }] }
 *
 * Primeiro anota os resultados da rodada anterior, depois devolve o próximo
 * lote. `"limit": 0` só anota. Cada mensagem sai UMA vez: sumiu no caminho,
 * não repete — melhor faltar um lembrete do que chegar dois.
 *
 * Fica fechada em dois lugares: sem o segredo configurado não abre, e o banco
 * não entrega nada enquanto o envio estiver desligado em "Períodos de teste".
 */

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

type Result = { id?: unknown; status?: unknown; error?: unknown };

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export async function handleTrialMessages(request: Request, db = asBillingDb(supabaseAdmin)) {
  const secret = (process.env.TRIAL_MESSAGES_SECRET || "").trim();
  if (!secret) return json({ error: "not_configured" }, 503);

  const given = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!given || !comparaSemVazar(secret, given)) return json({ error: "unauthorized" }, 401);

  let body: { limit?: unknown; results?: unknown };
  try {
    body = ((await request.json()) ?? {}) as typeof body;
  } catch {
    return json({ error: "invalid_body" }, 400);
  }

  const results = (Array.isArray(body.results) ? body.results : []) as Result[];
  let recorded = 0;
  for (const r of results.slice(0, 100)) {
    if (!r || !UUID.test(String(r.id)) || (r.status !== "sent" && r.status !== "failed")) continue;
    const { error } = await db.rpc("finish_trial_message", {
      p_id: r.id,
      p_ok: r.status === "sent",
      p_reason: r.error ? String(r.error).slice(0, 300) : null,
    });
    if (error) console.error("[trial/messages] resultado não gravado:", error.message);
    else recorded += 1;
  }

  const limit = Math.min(Math.max(Math.trunc(Number(body.limit ?? 20)) || 0, 0), 100);
  if (limit === 0) return json({ recorded, messages: [] });

  const { data, error } = await db.rpc("claim_trial_messages", { p_limit: limit });
  if (error) {
    console.error("[trial/messages] fila não lida:", error.message);
    return json({ error: "internal_error", recorded }, 500);
  }
  const now = new Date();
  const messages = ((data ?? []) as TrialMessageRow[]).map((row) => ({
    id: row.id,
    moment: row.moment,
    store_name: row.store_name,
    phone: whatsappNumber(row.phone),
    text: trialMessageText(row, now),
  }));
  return json({ recorded, messages });
}

export const Route = createFileRoute("/api/trial/messages")({
  server: { handlers: { POST: ({ request }) => handleTrialMessages(request) } },
});
