/**
 * O teste grátis visto pelo dono da loja. Tudo sai do servidor: a tela recebe
 * a situação pronta e a hora oficial, e não decide nada.
 */

import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { lerSinaisDaLoja } from "@/lib/onboarding/sinais.server";
import { progressoDaLoja } from "@/lib/onboarding/primeirosPassos";
import { POLITICA_CENTS_VIGENTE } from "./centsTiers";
import { asBillingDb } from "./supabaseBridge";
import { DEFAULT_TRIAL_HOURS } from "./trial";
import { trialSituation, type TrialSituation } from "./trialClock";

export type TrialState = {
  situation: TrialSituation;
  companyId: string | null;
  planCode: string | null;
  startsAt: string | null;
  endsAt: string | null;
  /** Hora oficial. A tela conta a partir dela, não do relógio do aparelho. */
  serverNow: string;
  /** `false` = esta loja nunca chegou a ter teste (já usado em outro cadastro). */
  hadTrial: boolean;
  messagesOptOut: boolean;
};

type SubRow = {
  id: string;
  status: string;
  trial_requires_plan: boolean | null;
  trial_started_at: string | null;
  trial_ends_at: string | null;
  trial_messages_opt_out: boolean | null;
  plans: { code: string } | null;
};

const db = asBillingDb(supabaseAdmin);

/** A loja do usuário logado. Um id vindo da tela só vale se for dele. */
async function ownedCompanyId(userId: string, wanted?: string): Promise<string | null> {
  let query = supabaseAdmin
    .from("pizzerias")
    .select("id")
    .eq("owner_id", userId)
    .neq("status", "deleted")
    .neq("status", "inactive");
  if (wanted) query = query.eq("id", wanted);
  const { data } = await query.order("created_at").limit(1).maybeSingle();
  return data?.id ?? null;
}

async function latestSubscription(companyId: string): Promise<SubRow | null> {
  const { data, error } = await db
    .from("subscriptions")
    .select(
      "id, status, trial_requires_plan, trial_started_at, trial_ends_at, trial_messages_opt_out, plans(code)",
    )
    .eq("company_id", companyId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) {
    // Falha de leitura nunca tranca a loja na tela; o banco segue protegendo.
    console.error("[trial] situação não lida:", error);
    return null;
  }
  return data as SubRow | null;
}

const optionalCompany = (d: { companyId?: string } | undefined) => ({
  companyId: typeof d?.companyId === "string" ? d.companyId : undefined,
});

export const getTrialState = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator(optionalCompany)
  .handler(async ({ data, context }): Promise<TrialState> => {
    const companyId = await ownedCompanyId(context.userId, data.companyId);
    const sub = companyId ? await latestSubscription(companyId) : null;
    const now = new Date();

    let contracted = false;
    if (sub?.status === "free_trial" && !sub.trial_requires_plan) {
      const { data: event } = await db
        .from("subscription_events")
        .select("id")
        .eq("subscription_id", sub.id)
        .eq("event_type", "cents_contracted")
        .limit(1)
        .maybeSingle();
      contracted = !!event;
    }

    return {
      situation: trialSituation(sub ? { ...sub, contracted } : null, now),
      companyId,
      planCode: sub?.plans?.code ?? null,
      startsAt: sub?.trial_started_at ?? null,
      endsAt: sub?.trial_ends_at ?? null,
      serverNow: now.toISOString(),
      hadTrial: !!sub?.trial_started_at,
      messagesOptOut: sub?.trial_messages_opt_out === true,
    };
  });

/** Duração que um cadastro feito AGORA recebe. Pública: aparece no site. */
export const getTrialHours = createServerFn({ method: "GET" }).handler(
  async (): Promise<number> => {
    try {
      const { data, error } = await db.rpc("trial_default_hours");
      const hours = Number(data);
      return !error && Number.isInteger(hours) && hours > 0 ? hours : DEFAULT_TRIAL_HOURS;
    } catch {
      return DEFAULT_TRIAL_HOURS;
    }
  },
);

export type ReactivationSummary = {
  companyName: string;
  products: number;
  orders: number;
  ordersInProgress: number;
  progressPercent: number;
  stepsDone: number;
  stepsTotal: number;
};

/** Números reais da loja para a tela de reativação. Nada é estimado. */
export const getReactivationSummary = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator(optionalCompany)
  .handler(async ({ data, context }): Promise<ReactivationSummary | null> => {
    const companyId = await ownedCompanyId(context.userId, data.companyId);
    if (!companyId) return null;
    const [signals, { data: store }, { count: inProgress }] = await Promise.all([
      lerSinaisDaLoja(companyId),
      supabaseAdmin.from("pizzerias").select("name").eq("id", companyId).maybeSingle(),
      supabaseAdmin
        .from("orders")
        .select("id", { count: "exact", head: true })
        .eq("tenant_id", companyId)
        .not("status", "in", "(entregue,cancelado,deleted)"),
    ]);
    const progress = progressoDaLoja(signals);
    return {
      companyName: store?.name ?? "",
      products: signals.produtos,
      orders: signals.pedidos,
      ordersInProgress: inProgress ?? 0,
      progressPercent: progress.percent,
      stepsDone: progress.feitos,
      stepsTotal: progress.total,
    };
  });

export type ContractCentsResult = {
  /** `active` = já reativada; `free_trial` = contratado, horas grátis mantidas. */
  status: "active" | "free_trial";
  countingStartsAt: string | null;
};

const CONTRACT_ERRORS: Record<string, string> = {
  no_subscription: "Sua loja ainda não tem assinatura. Fale com a nossa equipe.",
  plan_unavailable: "O plano CENTS não está disponível no momento. Fale com a nossa equipe.",
  not_eligible: "Sua assinatura não permite esta contratação por aqui. Fale com a nossa equipe.",
};

/**
 * O dono contrata o CENTS: sem valor de entrada, paga por pedido.
 *
 * É a autorização de cobrança do cliente — por isso exige o aceite marcado e
 * fica registrada no histórico com quem fez e quando.
 */
export const contractCents = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { companyId?: string; acceptedTerms: boolean }) => {
    if (d?.acceptedTerms !== true) {
      throw new Error("Confirme que leu como funciona a cobrança por pedido.");
    }
    return optionalCompany(d);
  })
  .handler(async ({ data, context }): Promise<ContractCentsResult> => {
    const companyId = await ownedCompanyId(context.userId, data.companyId);
    if (!companyId) throw new Error("Nenhum estabelecimento encontrado para este login.");

    const { data: raw, error } = await db.rpc("contract_cents_plan", {
      p_company_id: companyId,
      p_performed_by: context.userId,
      p_cents_policy: POLITICA_CENTS_VIGENTE.versao,
    });
    if (error) {
      console.error("[trial] CENTS não contratado:", error);
      throw new Error("Não foi possível ativar o plano agora. Tente novamente em instantes.");
    }
    const result = (raw ?? {}) as {
      ok?: boolean;
      reason?: string;
      status?: string;
      counting_starts_at?: string;
    };
    if (!result.ok) {
      throw new Error(CONTRACT_ERRORS[result.reason ?? ""] ?? CONTRACT_ERRORS.not_eligible);
    }

    if (result.status === "active") {
      const { reopenPausedMenus } = await import("./trialCron.server");
      await reopenPausedMenus();
    }
    return {
      status: result.status === "free_trial" ? "free_trial" : "active",
      countingStartsAt: result.counting_starts_at ?? null,
    };
  });

/** Preferência do dono: receber ou não os lembretes do teste. */
export const setTrialMessagesOptOut = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { companyId?: string; optOut: boolean }) => ({
    ...optionalCompany(d),
    optOut: d?.optOut === true,
  }))
  .handler(async ({ data, context }): Promise<{ ok: true }> => {
    const companyId = await ownedCompanyId(context.userId, data.companyId);
    const sub = companyId ? await latestSubscription(companyId) : null;
    if (!sub) throw new Error("Assinatura não encontrada.");
    const { error } = await db
      .from("subscriptions")
      .update({ trial_messages_opt_out: data.optOut })
      .eq("id", sub.id);
    if (error) throw new Error("Não foi possível salvar sua preferência agora.");
    return { ok: true };
  });
