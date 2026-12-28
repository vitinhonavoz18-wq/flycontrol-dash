import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeDb, type FakeDb } from "@/test/fakeBillingDb";

const holder = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/integrations/supabase/client.server", () => ({
  get supabaseAdmin() {
    return holder.db;
  },
}));

import { closeBillingCycle } from "./closeCycle.server";

const START = "2026-12-20T12:00:00.000Z";
const plusHours = (h: number) => new Date(Date.parse(START) + h * 3_600_000).toISOString();

/** `columnError` simula a leitura de `trial_requires_plan` falhando. */
function setup(o: { hours: number; requiresPlan?: boolean; columnError?: string }): FakeDb {
  const db = createFakeDb({
    billing_cycles: [
      {
        id: "gratis",
        subscription_id: "sub",
        company_id: "loja",
        status: "open",
        cycle_type: "free_trial",
        cycle_start: START,
        cycle_end: plusHours(o.hours),
        unit_price_cents: 0,
        promotion_threshold_orders: 0,
      },
    ],
    subscriptions: [
      {
        id: "sub",
        company_id: "loja",
        plan_id: "plano",
        status: "free_trial",
        trial_requires_plan: o.requiresPlan ?? false,
      },
    ],
    plans: [{ id: "plano", code: "cents", billing_model: "usage" }],
    pizzerias: [{ id: "loja", subscription_status: "free_trial" }],
    invoices: [],
    subscription_events: [],
  });
  db.rpcHandlers.billing_cycle_true_count = () => ({ data: 5, error: null });
  db.rpcHandlers.open_billing_cycle = () => ({ data: "cobrado", error: null });
  db.rpcHandlers.expire_trial = () => ({ data: true, error: null });
  if (o.columnError) {
    const from = db.from.bind(db);
    db.from = ((table: string) => {
      const q = from(table);
      const select = q.select.bind(q);
      q.select = ((cols: string, ...rest: unknown[]) => {
        if (cols === "trial_requires_plan") {
          db.failNext.subscriptions = { message: "falhou", code: o.columnError };
        }
        return (select as (...a: unknown[]) => unknown)(cols, ...rest);
      }) as typeof q.select;
      return q;
    }) as typeof db.from;
  }
  holder.db = db;
  return db;
}

const rpcs = (db: FakeDb) => db.rpcCalls.map((c) => c.fn);

describe("fim do período grátis", () => {
  beforeEach(() => void (holder.db = null));

  it("teste de 48 horas: pausa, sem fatura e sem ciclo cobrado", async () => {
    const db = setup({ hours: 48, requiresPlan: true });
    expect(await closeBillingCycle("gratis")).toMatchObject({ ok: true, totalAmountCents: 0 });
    expect(rpcs(db)).toContain("expire_trial");
    expect(rpcs(db)).not.toContain("open_billing_cycle");
    expect(db.tables.invoices).toHaveLength(0);
  });

  it("teste antigo de 30 dias: segue a regra de antes, mesmo em banco sem a coluna", async () => {
    for (const columnError of [undefined, "42703"]) {
      const db = setup({ hours: 720, columnError });
      expect(await closeBillingCycle("gratis")).toMatchObject({ ok: true, nextCycleId: "cobrado" });
      expect(db.tables.subscriptions[0].status).toBe("active");
    }
  });

  it("48 horas em banco sem a migração: ninguém passa para a cobrança", async () => {
    const db = setup({ hours: 48, columnError: "42703" });
    expect(await closeBillingCycle("gratis")).toMatchObject({ ok: false });
    expect(rpcs(db)).not.toContain("open_billing_cycle");
    expect(db.tables.subscriptions[0].status).toBe("free_trial");
    expect(db.tables.billing_cycles[0].status).not.toBe("closed");
  });

  it("não conseguiu ler a regra: não cobra, tenta na próxima rodada", async () => {
    const db = setup({ hours: 168, columnError: "57014" });
    expect(await closeBillingCycle("gratis")).toMatchObject({ ok: false });
    expect(db.tables.subscriptions[0].status).toBe("free_trial");
  });
});
