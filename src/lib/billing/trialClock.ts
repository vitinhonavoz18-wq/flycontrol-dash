/**
 * O relógio do teste grátis: que frase, que botão e que barra mostrar.
 *
 * Funções puras — quem chama informa o "agora", que na tela é sempre a hora do
 * SERVIDOR (ver useTrial.tsx). Mexer no relógio do celular não muda nada aqui,
 * e muito menos no bloqueio, que é decidido pelo banco.
 */

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

export type TrialStage = "inicio" | "ultimas_24h" | "ultimas_6h" | "ultima_hora" | "encerrado";

export type TrialClock = {
  stage: TrialStage;
  title: string;
  /** "47h e 35min restantes". */
  remaining: string;
  cta: string;
  /** 0 a 100: quanto do período já passou. */
  percent: number;
  /** Quanto falta para o texto mudar. A tela só redesenha nessa hora. */
  nextChangeInMs: number;
};

const COPY: Record<TrialStage, { title: string; cta: string }> = {
  inicio: { title: "Você está experimentando o FlyDelivery.", cta: "Conhecer planos" },
  ultimas_24h: {
    title: "Aproveite o restante do seu período gratuito.",
    cta: "Ativar meu plano",
  },
  ultimas_6h: { title: "Seu período gratuito termina em breve.", cta: "Escolher meu plano" },
  ultima_hora: { title: "Seu período gratuito está terminando.", cta: "Continuar utilizando" },
  encerrado: { title: "Seu período gratuito terminou.", cta: "Ativar meu plano" },
};

function stageFor(remainingMs: number): TrialStage {
  if (remainingMs <= 0) return "encerrado";
  if (remainingMs < HOUR_MS) return "ultima_hora";
  if (remainingMs <= 6 * HOUR_MS) return "ultimas_6h";
  if (remainingMs <= 24 * HOUR_MS) return "ultimas_24h";
  return "inicio";
}

export function formatRemaining(remainingMs: number): string {
  if (remainingMs <= 0) return "Encerrado";
  if (remainingMs < MINUTE_MS) return "Menos de 1 minuto restante";
  const minutes = Math.floor(remainingMs / MINUTE_MS);
  if (minutes < 60) return minutes === 1 ? "1min restante" : `${minutes}min restantes`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  // Testes longos (prorrogação, concessão antiga) falam em dias.
  if (hours >= 72) return `${Math.ceil(remainingMs / DAY_MS)} dias restantes`;
  if (rest === 0) return hours === 1 ? "1h restante" : `${hours}h restantes`;
  return `${hours}h e ${rest}min restantes`;
}

export function readTrialClock(input: { startsAt: Date; endsAt: Date; now: Date }): TrialClock {
  const total = Math.max(1, input.endsAt.getTime() - input.startsAt.getTime());
  const remaining = input.endsAt.getTime() - input.now.getTime();
  const stage = stageFor(remaining);
  return {
    stage,
    ...COPY[stage],
    remaining: formatRemaining(remaining),
    percent: Math.min(100, Math.max(0, ((total - remaining) / total) * 100)),
    nextChangeInMs: remaining <= 0 ? Infinity : (remaining % MINUTE_MS) + 1,
  };
}

// ---------------------------------------------------------------------------
// Em que situação a loja está
// ---------------------------------------------------------------------------

export type TrialSituation =
  /** Teste valendo. */
  | "trial"
  /** Teste encerrado (ou já usado) e nenhum plano escolhido: loja pausada. */
  | "blocked"
  /** Concessão antiga: vira ciclo cobrado sozinha, sem pausa. */
  | "legacy_trial"
  /** Assinante, contratado ou sem teste: nada a mostrar. */
  | "none";

export function trialSituation(
  sub: {
    status: string;
    trial_requires_plan?: boolean | null;
    trial_ends_at: string | null;
    /** Contratou durante o teste: não é mais "em teste" para as telas. */
    contracted?: boolean;
  } | null,
  now: Date,
): TrialSituation {
  if (!sub) return "none";
  const ended = !!sub.trial_ends_at && new Date(sub.trial_ends_at).getTime() <= now.getTime();
  if (sub.trial_requires_plan) {
    if (sub.status === "expired" || (sub.status === "free_trial" && ended)) return "blocked";
    return sub.status === "free_trial" ? "trial" : "none";
  }
  return sub.status === "free_trial" && !ended && !sub.contracted ? "legacy_trial" : "none";
}

/** Telas que continuam abertas com a loja pausada. */
const OPEN_WHEN_BLOCKED = ["/billing", "/assinar", "/docs", "/settings", "/admin"];

export function pathOpenWhenBlocked(path: string): boolean {
  return OPEN_WHEN_BLOCKED.some((p) => path === p || path.startsWith(`${p}/`));
}
