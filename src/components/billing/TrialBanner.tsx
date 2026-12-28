import { Link } from "@tanstack/react-router";
import { Gift } from "lucide-react";
import { TrialCountdown } from "@/components/trial/TrialCountdown";
import { useTrial } from "@/components/trial/TrialProvider";
import { calculateTrialProgress, formatTrialDate } from "@/lib/billing/trial";

/**
 * Faixa do período gratuito no topo do painel.
 *
 * Loja nova vê o contador de horas. Quem ganhou os 30 dias antes da mudança
 * continua vendo os dias que recebeu, com a regra que recebeu. Assinante não
 * vê nada.
 */
export function TrialBanner() {
  const { state, situation, now } = useTrial();

  if (situation === "trial") return <TrialCountdown className="mb-6" />;
  if (situation !== "legacy_trial" || !state?.startsAt || !state.endsAt) return null;

  const progress = calculateTrialProgress({
    trialStart: new Date(state.startsAt),
    trialEnd: new Date(state.endsAt),
    now: now(),
  });

  return (
    <div className="mb-6 rounded-xl border border-primary/30 bg-primary/5 p-3 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <p className="flex items-center gap-2 text-sm font-bold">
          <Gift className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" /> Você está no período
          grátis
        </p>
        <p className="text-sm font-black text-primary">{progress.message}</p>
      </div>
      <div
        className="mt-2 h-2 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-valuenow={progress.daysElapsed}
        aria-valuemin={0}
        aria-valuemax={progress.durationDays}
        aria-label={`Dia ${progress.daysElapsed} de ${progress.durationDays} do período grátis`}
      >
        <div
          className="h-full origin-left rounded-full bg-primary transition-transform duration-500"
          style={{ transform: `scaleX(${progress.percent / 100})` }}
        />
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span>Termina em {formatTrialDate(new Date(state.endsAt))}</span>
        <Link to="/billing" className="underline underline-offset-2 hover:text-foreground">
          Entender como funciona a cobrança
        </Link>
      </div>
    </div>
  );
}
