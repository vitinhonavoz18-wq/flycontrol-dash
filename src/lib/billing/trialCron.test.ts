import { describe, expect, it, vi } from "vitest";
import { createFakeDb } from "@/test/fakeBillingDb";

vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {} }));
vi.mock("./closeCycle.server", () => ({ closeBillingCycle: vi.fn() }));
vi.mock("@/utils/menuSync", () => ({ syncToExternal: vi.fn() }));

import { runTrialCron, type TrialCronDeps } from "./trialCron.server";

const NOW = new Date("2026-12-30T12:00:00.000Z");
const ago = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString();
const site = { slug: "loja", api_key: "k", sync_endpoint: "https://site", is_open: true };

function setup(subscriptions: Record<string, unknown>[], cycles: Record<string, unknown>[] = []) {
  const db = createFakeDb({ subscriptions, billing_cycles: cycles });
  db.rpcHandlers.expire_due_trials = () => ({ data: 1, error: null });
  const setMenuOpen = vi.fn(async () => true);
  const closeCycle = vi.fn(async () => ({ ok: true }));
  const deps: TrialCronDeps = { db, closeCycle, setMenuOpen, now: () => NOW };
  return { db, deps, setMenuOpen, closeCycle };
}

const paused = {
  id: "sub-1",
  status: "expired",
  trial_requires_plan: true,
  trial_ends_at: ago(1),
  trial_menu_paused_at: null,
  pizzerias: site,
};

describe("despertador do teste grátis", () => {
  it("fecha o cardápio público da loja pausada, uma vez só", async () => {
    const { deps, setMenuOpen } = setup([paused]);
    expect((await runTrialCron(deps)).menusPaused).toBe(1);
    expect((await runTrialCron(deps)).menusPaused).toBe(0);
    expect(setMenuOpen).toHaveBeenCalledTimes(1);
    expect(setMenuOpen).toHaveBeenCalledWith(site, false);
  });

  it("site fora do ar: não marca como feito e tenta de novo depois", async () => {
    const { deps, setMenuOpen } = setup([paused]);
    setMenuOpen.mockResolvedValueOnce(false);
    expect((await runTrialCron(deps)).menusPaused).toBe(0);
    expect((await runTrialCron(deps)).menusPaused).toBe(1);
  });

  it("reabre o cardápio de quem contratou, respeitando quem deixou a loja fechada", async () => {
    const { deps, setMenuOpen } = setup([
      { ...paused, status: "active", trial_requires_plan: false, trial_menu_paused_at: ago(2) },
      {
        ...paused,
        id: "sub-2",
        status: "active",
        trial_requires_plan: false,
        trial_menu_paused_at: ago(2),
        pizzerias: { ...site, slug: "fechada", is_open: false },
      },
    ]);
    expect((await runTrialCron(deps)).menusResumed).toBe(2);
    expect(setMenuOpen).toHaveBeenCalledWith(site, true);
    expect(setMenuOpen).toHaveBeenCalledWith(expect.objectContaining({ slug: "fechada" }), false);
  });

  it("não encosta em assinante ativo", async () => {
    const { deps, setMenuOpen } = setup([{ ...paused, status: "active" }]);
    await runTrialCron(deps);
    expect(setMenuOpen).not.toHaveBeenCalled();
  });

  it("fecha só ciclo gratuito vencido — nunca um ciclo de cobrança", async () => {
    const { deps, closeCycle } = setup(
      [],
      [
        { id: "gratis", status: "open", cycle_type: "free_trial", cycle_end: ago(1) },
        { id: "gratis-valendo", status: "open", cycle_type: "free_trial", cycle_end: ago(-1) },
        { id: "cobrado", status: "open", cycle_type: "usage", cycle_end: ago(1) },
      ],
    );
    await runTrialCron(deps);
    expect(closeCycle.mock.calls).toEqual([["gratis"]]);
  });

  it("banco ainda sem a regra nova: não quebra", async () => {
    const { db, deps } = setup([]);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    db.rpcHandlers.expire_due_trials = () => ({ data: null, error: { message: "not found" } });
    expect((await runTrialCron(deps)).expired).toBe(0);
    vi.restoreAllMocks();
  });
});
