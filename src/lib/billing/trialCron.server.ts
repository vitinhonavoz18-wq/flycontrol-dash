/**
 * O despertador do teste grátis, que toca a cada 15 minutos.
 *
 * Ele NÃO é quem protege a loja — às 48 horas o banco já recusa pedido novo,
 * mesmo que este despertador nunca toque (ver `store_trial_blocked`). Aqui
 * fica o que vem depois da porta fechada:
 *
 *   1. marcar como encerrados os testes que venceram;
 *   2. iniciar a contagem de quem contratou o CENTS durante o teste;
 *   3. avisar o cardápio público: "fechado no momento" na loja pausada, e de
 *      volta ao normal na que contratou.
 */

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { syncToExternal } from "@/utils/menuSync";
import { closeBillingCycle } from "./closeCycle.server";
import { asBillingDb, type BillingDb } from "./supabaseBridge";

export type TrialCronReport = {
  expired: number;
  cyclesClosed: number;
  menusPaused: number;
  menusResumed: number;
};

type StoreRow = {
  id: string;
  trial_ends_at: string | null;
  trial_menu_paused_at: string | null;
  pizzerias: {
    slug: string | null;
    api_key: string | null;
    sync_endpoint: string | null;
    is_open: boolean | null;
  } | null;
};

/** Dependências trocáveis nos testes: nenhum teste fala com o site de verdade. */
export type TrialCronDeps = {
  db: BillingDb;
  closeCycle: (cycleId: string) => Promise<{ ok: boolean }>;
  setMenuOpen: (store: NonNullable<StoreRow["pizzerias"]>, isOpen: boolean) => Promise<boolean>;
  now: () => Date;
};

const defaultDeps = (): TrialCronDeps => ({
  db: asBillingDb(supabaseAdmin),
  closeCycle: closeBillingCycle,
  setMenuOpen: async (store, isOpen) => {
    const r = await syncToExternal({
      type: "restaurant",
      action: "update",
      data: { is_open: isOpen },
      pizzeriaSlug: store.slug ?? "",
      pizzeriaApiKey: store.api_key ?? "",
      syncEndpoint: store.sync_endpoint ?? "",
      silencioso: true,
    });
    return r.success;
  },
  now: () => new Date(),
});

/** Encerra os testes vencidos. Devolve 0 se o banco ainda não tem a regra. */
export async function expireDueTrials(db: BillingDb): Promise<number> {
  const { data, error } = await db.rpc("expire_due_trials");
  if (error) {
    console.error("[trial-cron] testes vencidos não foram encerrados:", error);
    return 0;
  }
  return Number(data ?? 0);
}

export async function runTrialCron(deps: TrialCronDeps = defaultDeps()): Promise<TrialCronReport> {
  const { db } = deps;
  const report: TrialCronReport = {
    expired: await expireDueTrials(db),
    cyclesClosed: 0,
    menusPaused: 0,
    menusResumed: 0,
  };

  // Só ciclo GRATUITO vencido: fatura e cobrança continuam no horário diário.
  const { data: cycles } = await db
    .from("billing_cycles")
    .select("id")
    .eq("status", "open")
    .eq("cycle_type", "free_trial")
    .lte("cycle_end", deps.now().toISOString())
    .limit(200);
  for (const { id } of (cycles ?? []) as Array<{ id: string }>) {
    try {
      if ((await deps.closeCycle(id)).ok) report.cyclesClosed += 1;
    } catch (err) {
      console.error(`[trial-cron] ciclo gratuito ${id} não fechou:`, err);
    }
  }

  report.menusPaused = await moveMenus(deps, "pause");
  report.menusResumed = await moveMenus(deps, "resume");

  console.log(
    `[trial-cron] ${report.expired} teste(s) encerrado(s), ${report.cyclesClosed} ciclo(s) grátis fechado(s), ` +
      `${report.menusPaused} cardápio(s) pausado(s), ${report.menusResumed} reaberto(s)`,
  );
  return report;
}

/**
 * Reabre já o cardápio de quem acabou de contratar, sem esperar o próximo
 * toque do despertador. Nunca lança: a contratação já valeu, e o despertador
 * tenta de novo em até 15 minutos.
 */
export async function reopenPausedMenus(deps: TrialCronDeps = defaultDeps()): Promise<void> {
  try {
    await moveMenus(deps, "resume");
  } catch (err) {
    console.error("[trial-cron] cardápios não reabertos agora:", err);
  }
}

/**
 * Loja pausada mostra "Estamos fechados no momento" no cardápio — sem dizer o
 * motivo ao consumidor. `trial_menu_paused_at` lembra a quem devolver depois.
 */
async function moveMenus(deps: TrialCronDeps, direction: "pause" | "resume"): Promise<number> {
  const { db } = deps;
  const pause = direction === "pause";
  const base = db
    .from("subscriptions")
    .select(
      "id, trial_ends_at, trial_menu_paused_at, pizzerias(slug, api_key, sync_endpoint, is_open)",
    );
  const { data, error } = await (
    pause
      ? base
          .eq("status", "expired")
          .eq("trial_requires_plan", true)
          .is("trial_menu_paused_at", null)
          // Site fora do ar há mais de uma semana não fica sendo tentado para
          // sempre; o pedido continua barrado pelo painel de qualquer forma.
          .gte("trial_ends_at", new Date(deps.now().getTime() - 7 * 86_400_000).toISOString())
      : base
          .in("status", ["active", "past_due", "free_trial"])
          .not("trial_menu_paused_at", "is", null)
  ).limit(50);

  if (error) {
    console.error(`[trial-cron] cardápios (${direction}) não consultados:`, error);
    return 0;
  }

  let moved = 0;
  for (const row of (data ?? []) as StoreRow[]) {
    const store = row.pizzerias;
    if (!store?.api_key || !store.sync_endpoint) continue;
    try {
      // Ao voltar, vale o que o dono deixou marcado: loja fechada por ele
      // continua fechada.
      if (!(await deps.setMenuOpen(store, pause ? false : store.is_open !== false))) continue;
      await db
        .from("subscriptions")
        .update({ trial_menu_paused_at: pause ? deps.now().toISOString() : null })
        .eq("id", row.id);
      moved += 1;
    } catch (err) {
      console.error(`[trial-cron] cardápio da assinatura ${row.id} não atualizado:`, err);
    }
  }
  return moved;
}
