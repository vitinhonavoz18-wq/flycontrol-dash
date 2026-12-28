/**
 * Concessão do período gratuito. Servidor apenas.
 *
 * Este módulo NÃO decide nada: ele só chama a função `start_free_trial`, que
 * vive dentro do banco. A decisão fica lá de propósito.
 *
 * O motivo é simples: se "pode ganhar o teste?" fosse uma pergunta respondida
 * pelo aplicativo, bastaria alguém repetir a chamada de cadastro para ganhar
 * mais um período, e outro, e assim por diante. Dentro do banco a resposta é
 * dada por um índice único — o caderno de reservas que só aceita um nome por
 * mesa. Não adianta insistir: a caneta trava.
 *
 * A mesma função também abre o ciclo gratuito e registra o evento, tudo numa
 * transação só. Ou acontece inteiro, ou não acontece.
 */

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { asBillingDb } from "./supabaseBridge";
import { DEFAULT_TRIAL_HOURS } from "./trial";

export type GrantTrialResult =
  | {
      granted: true;
      /** `true` quando o período já tinha sido concedido nesta assinatura. */
      alreadyGranted: boolean;
      trialStartedAt: string;
      trialEndsAt: string;
    }
  | { granted: false; reason: TrialDenialReason };

export type TrialDenialReason =
  | "trial_already_used"
  | "subscription_not_found"
  | "subscription_not_eligible"
  | "company_not_found"
  | "missing_email"
  | "billing_not_installed"
  | "rpc_failed"
  | "annual_plan_paid_upfront";

/** Postgres: função inexistente — a migration do período grátis não foi aplicada. */
const UNDEFINED_FUNCTION = "42883";

export const TRIAL_DENIAL_MESSAGES: Record<TrialDenialReason, string> = {
  trial_already_used: "Este e-mail, documento ou telefone já utilizou o período gratuito.",
  subscription_not_found: "Assinatura não encontrada para liberar o período gratuito.",
  subscription_not_eligible: "Esta assinatura não está em um estado que aceite período gratuito.",
  company_not_found: "Estabelecimento não encontrado para liberar o período gratuito.",
  missing_email: "É necessário um e-mail para registrar o período gratuito.",
  billing_not_installed: "O período gratuito ainda não está configurado nesta instalação.",
  rpc_failed: "Não foi possível liberar o período gratuito agora.",
  annual_plan_paid_upfront:
    "O Premium Anual é pago à vista no início: o pagamento único de 12 meses substitui o período grátis.",
};

function isDenialReason(value: unknown): value is TrialDenialReason {
  return typeof value === "string" && value in TRIAL_DENIAL_MESSAGES;
}

/**
 * Libera o período gratuito para uma assinatura recém-criada.
 *
 * NUNCA lança: um cadastro não pode falhar porque o brinde não pôde ser
 * concedido. Quando a concessão é negada, a conta continua existindo e quem
 * chamou decide o que mostrar.
 */
export async function grantFreeTrial(input: {
  subscriptionId: string;
  ownerEmail: string;
  document?: string | null;
}): Promise<GrantTrialResult> {
  try {
    const { data, error } = await asBillingDb(supabaseAdmin).rpc("start_free_trial", {
      p_subscription_id: input.subscriptionId,
      p_owner_email: input.ownerEmail,
      p_document: input.document ?? null,
      // A duração é decidida pelo banco (`trial_settings`); este parâmetro só
      // existe para um banco que ainda não recebeu a regra das 48 horas.
      p_duration_days: Math.ceil(DEFAULT_TRIAL_HOURS / 24),
    });

    if (error) {
      const code = (error as { code?: string }).code;
      if (code === UNDEFINED_FUNCTION) {
        console.warn("[trial] migration do período grátis não aplicada neste banco.");
        return { granted: false, reason: "billing_not_installed" };
      }
      console.error("[trial] falha ao conceder o período grátis:", error);
      return { granted: false, reason: "rpc_failed" };
    }

    const result = (data ?? {}) as {
      granted?: boolean;
      already_granted?: boolean;
      reason?: string;
      trial_started_at?: string;
      trial_ends_at?: string;
    };

    if (!result.granted) {
      const reason = isDenialReason(result.reason) ? result.reason : "rpc_failed";
      console.warn(`[trial] período grátis não concedido (${reason}) para ${input.subscriptionId}`);
      return { granted: false, reason };
    }

    return {
      granted: true,
      alreadyGranted: !!result.already_granted,
      trialStartedAt: String(result.trial_started_at ?? ""),
      trialEndsAt: String(result.trial_ends_at ?? ""),
    };
  } catch (err) {
    console.error("[trial] erro inesperado ao conceder o período grátis:", err);
    return { granted: false, reason: "rpc_failed" };
  }
}

/**
 * Loja sem direito a um novo teste: fica salva e parada até escolher um plano.
 * `false` = não deu para aplicar (banco sem a regra nova).
 */
export async function requirePlanWithoutTrial(subscriptionId: string): Promise<boolean> {
  try {
    const { data, error } = await asBillingDb(supabaseAdmin).rpc("require_plan_without_trial", {
      p_subscription_id: subscriptionId,
    });
    if (error) console.error("[trial] falha ao exigir plano:", error);
    return !error && data === true;
  } catch (err) {
    console.error("[trial] erro inesperado ao exigir plano:", err);
    return false;
  }
}
