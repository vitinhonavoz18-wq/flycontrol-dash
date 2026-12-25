import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Check, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { PremiumPlanCards } from "@/components/billing/PremiumPlanCards";
import { POLITICA_CENTS_VIGENTE } from "@/lib/billing/centsTiers";
import { formatCents } from "@/lib/billing/money";
import { PLAN_PRICING } from "@/lib/billing/plans";
import { formatTrialMoment } from "@/lib/billing/trial";
import { contractCents } from "@/lib/billing/trialState.functions";
import { useTrial } from "./TrialProvider";

/**
 * Os planos reais para quem está (ou estava) no teste grátis.
 *
 * CENTS: contratação aqui mesmo, sem pagamento de entrada — paga por pedido no
 * fechamento do ciclo. Premium: segue para o checkout que já existe.
 */
export function PlanChoice({ onContracted }: { onContracted?: () => void }) {
  return (
    <div className="space-y-4">
      <CentsContractCard onContracted={onContracted} />
      <PremiumPlanCards
        renderCta={(code) => (
          <Button asChild variant="outline" className="h-12 w-full text-base font-bold">
            <Link to="/assinar/$plano" params={{ plano: code }}>
              Assinar Premium
            </Link>
          </Button>
        )}
      />
    </div>
  );
}

function CentsContractCard({ onContracted }: { onContracted?: () => void }) {
  const { state, situation, refresh } = useTrial();
  const contract = useServerFn(contractCents);
  const [accepted, setAccepted] = useState(false);
  const [sending, setSending] = useState(false);
  const plan = PLAN_PRICING.cents;
  const tiers = POLITICA_CENTS_VIGENTE.faixas;
  const inTrial = situation === "trial";

  async function activate() {
    setSending(true);
    try {
      const result = await contract({
        data: { companyId: state?.companyId ?? undefined, acceptedTerms: accepted },
      });
      toast.success(
        result.status === "free_trial"
          ? `Plano ativado! Suas horas grátis continuam até ${formatTrialMoment(state?.endsAt)}.`
          : "Plano ativado! Sua loja já pode receber pedidos.",
      );
      await refresh();
      onContracted?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não foi possível ativar o plano agora.");
    } finally {
      setSending(false);
    }
  }

  return (
    <Card className="border-primary/40 bg-primary/5">
      <CardContent className="space-y-4 p-4 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-xl font-black uppercase tracking-tight">{plan.name}</h3>
            <p className="text-sm text-muted-foreground">
              Sem mensalidade e sem taxa de entrada. Você paga só pelos pedidos válidos.
            </p>
          </div>
          <p className="sm:text-right">
            <span className="text-3xl font-black text-primary">
              {formatCents(tiers[0].precoCents)}
            </span>
            <span className="block text-sm text-muted-foreground">por pedido</span>
          </p>
        </div>

        <ul className="grid gap-1.5 text-sm sm:grid-cols-2">
          {tiers.slice(1).map((t) => (
            <li key={t.de} className="flex items-center gap-2">
              <Check className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />A partir do
              {` ${t.de}º pedido do ciclo: ${formatCents(t.precoCents)}`}
            </li>
          ))}
        </ul>

        <label className="flex cursor-pointer items-start gap-3 text-sm">
          <Checkbox
            checked={accepted}
            onCheckedChange={(v) => setAccepted(v === true)}
            className="no-touch-min mt-0.5"
            aria-label="Concordo com a cobrança por pedido"
          />
          <span>
            Entendi: a cobrança é por pedido válido e a fatura chega no fim de cada ciclo.{" "}
            {inTrial && "Os pedidos do período gratuito continuam sem custo. "}
            <Link to="/terms" className="text-primary underline">
              Termos de uso
            </Link>
            .
          </span>
        </label>

        <Button
          className="h-12 w-full text-base font-bold"
          disabled={!accepted || sending}
          onClick={() => void activate()}
        >
          {sending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          Ativar o plano CENTS
        </Button>
      </CardContent>
    </Card>
  );
}
