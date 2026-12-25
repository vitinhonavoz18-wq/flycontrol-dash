import { Link } from "@tanstack/react-router";
import { Clock } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { TrialStage } from "@/lib/billing/trialClock";
import { formatTrialMoment } from "@/lib/billing/trial";
import { useTrial, useTrialClock } from "./TrialProvider";

/** Nas últimas horas a faixa ganha contraste — sem piscar e sem cobrir nada. */
const TONE: Record<TrialStage, string> = {
  inicio: "border-primary/25 bg-primary/5",
  ultimas_24h: "border-primary/40 bg-primary/10",
  ultimas_6h: "border-amber-500/50 bg-amber-500/10",
  ultima_hora: "border-amber-500/70 bg-amber-500/15",
  encerrado: "border-border bg-muted",
};

/** Faixa do teste grátis no topo do painel. Não existe para quem é assinante. */
export function TrialCountdown({
  className = "",
  showCta = true,
}: {
  className?: string;
  /** Desligado onde os planos já estão logo abaixo. */
  showCta?: boolean;
}) {
  const clock = useTrialClock();
  const { state } = useTrial();
  if (!clock) return null;

  return (
    <section
      aria-label="Período gratuito"
      className={`rounded-xl border p-3 transition-colors duration-500 sm:p-4 ${TONE[clock.stage]} ${className}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 basis-56">
          <p className="text-sm font-semibold">{clock.title}</p>
          <p className="mt-0.5 flex items-center gap-1.5 text-sm text-muted-foreground">
            <Clock className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <strong className="tabular-nums text-foreground">{clock.remaining}</strong>
            <span className="hidden sm:inline">· até {formatTrialMoment(state?.endsAt)}</span>
          </p>
        </div>
        {showCta && (
          <Button
            asChild
            size="sm"
            variant={clock.stage === "inicio" ? "outline" : "default"}
            className="h-11 shrink-0 font-semibold sm:h-9"
          >
            <Link to="/billing">{clock.cta}</Link>
          </Button>
        )}
      </div>
      <div
        className="mt-3 h-1.5 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-valuenow={Math.round(clock.percent)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label="Quanto do período gratuito já passou"
      >
        {/* Escala em vez de largura: o celular anima sem recalcular a página. */}
        <div
          className="h-full origin-left rounded-full bg-primary transition-transform duration-700"
          style={{ transform: `scaleX(${clock.percent / 100})` }}
        />
      </div>
    </section>
  );
}
