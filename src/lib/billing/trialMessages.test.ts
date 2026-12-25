import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {} }));

import { createFakeDb } from "@/test/fakeBillingDb";
import { handleTrialMessages } from "@/routes/api/trial.messages";
import { trialMessageText, whatsappNumber, type TrialMessageRow } from "./trialMessages";

const NOW = new Date("2026-04-11T17:35:00.000Z");
const row = (moment: TrialMessageRow["moment"]): TrialMessageRow => ({
  id: "11111111-1111-4111-8111-111111111111",
  moment,
  store_name: "Pizza Boa",
  phone: "(71) 99999-0000",
  trial_hours: 48,
  trial_ends_at: "2026-04-12T17:35:00.000Z",
});

describe("textos", () => {
  it("dizem o tempo que existe de verdade", () => {
    expect(trialMessageText(row("welcome"), NOW)).toContain("acesso gratuito de 48 horas");
    expect(trialMessageText(row("last_24h"), NOW)).toContain("Você ainda tem 24 horas");
    // Empurrada pelo horário de silêncio: não promete 24 horas que não existem.
    const later = new Date(NOW.getTime() + 11 * 3_600_000);
    expect(trialMessageText(row("last_24h"), later)).toContain("Você ainda tem 13 horas");
  });

  it("telefone vai no formato do WhatsApp", () => {
    expect(whatsappNumber("(71) 99999-0000")).toBe("5571999990000");
    expect(whatsappNumber("+55 71 99999-0000")).toBe("5571999990000");
  });
});

describe("fila para o n8n", () => {
  const SECRET = "segredo-de-teste";
  beforeEach(() => void (process.env.TRIAL_MESSAGES_SECRET = SECRET));
  afterEach(() => void delete process.env.TRIAL_MESSAGES_SECRET);

  const call = (body: unknown, auth = `Bearer ${SECRET}`, db = createFakeDb({})) =>
    handleTrialMessages(
      new Request("https://x/api/trial/messages", {
        method: "POST",
        headers: { authorization: auth },
        body: JSON.stringify(body),
      }),
      db,
    );

  it("sem segredo configurado não abre; com segredo errado também não", async () => {
    expect((await call({}, "Bearer outro")).status).toBe(401);
    expect((await call({}, "")).status).toBe(401);
    delete process.env.TRIAL_MESSAGES_SECRET;
    expect((await call({})).status).toBe(503);
  });

  it("anota o resultado anterior e entrega o próximo lote", async () => {
    const db = createFakeDb({});
    const finish = vi.fn(() => ({ data: true, error: null }));
    db.rpcHandlers.finish_trial_message = finish;
    db.rpcHandlers.claim_trial_messages = () => ({ data: [row("expired")], error: null });
    const res = await call(
      {
        results: [
          { id: row("welcome").id, status: "sent" },
          { id: "lixo", status: "sent" },
        ],
      },
      undefined,
      db,
    );
    const body = await res.json();
    expect(finish).toHaveBeenCalledTimes(1);
    expect(body.recorded).toBe(1);
    expect(body.messages).toEqual([
      expect.objectContaining({ phone: "5571999990000", moment: "expired" }),
    ]);
  });

  it("limite zero só anota, sem reservar mensagem", async () => {
    const db = createFakeDb({});
    const claim = vi.fn(() => ({ data: [], error: null }));
    db.rpcHandlers.claim_trial_messages = claim;
    expect(await (await call({ limit: 0 }, undefined, db)).json()).toEqual({
      recorded: 0,
      messages: [],
    });
    expect(claim).not.toHaveBeenCalled();
  });
});
