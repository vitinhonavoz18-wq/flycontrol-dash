import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import { setTrialMessagesOptOut } from "@/lib/billing/trialState.functions";
import { PlanChoice } from "./PlanChoice";
import { TrialCountdown } from "./TrialCountdown";
import { useTrial } from "./TrialProvider";

/** Dentro de "Plano e cobrança": quanto falta, os planos e os lembretes. */
export function TrialPlanSection({ onContracted }: { onContracted?: () => void }) {
  const { situation } = useTrial();
  const inTrial = situation === "trial";
  return (
    <section className="space-y-4" aria-labelledby="escolher-plano">
      <TrialCountdown showCta={false} />
      <div>
        <h2 id="escolher-plano" className="text-lg font-black">
          {inTrial ? "Escolha como quer continuar" : "Ative seu plano para voltar a vender"}
        </h2>
        <p className="text-sm text-muted-foreground">
          {inTrial
            ? "Nada é cobrado sem você escolher. Se o período gratuito terminar antes, sua loja pausa e tudo fica salvo."
            : "Tudo o que você configurou continua salvo e volta assim que o plano for ativado."}
        </p>
      </div>
      <PlanChoice onContracted={onContracted} />
      <ReminderPreference />
    </section>
  );
}

function ReminderPreference() {
  const { state, refresh } = useTrial();
  const save = useServerFn(setTrialMessagesOptOut);
  const [saving, setSaving] = useState(false);
  if (!state) return null;

  async function change(receive: boolean) {
    setSaving(true);
    try {
      await save({ data: { companyId: state?.companyId ?? undefined, optOut: !receive } });
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não foi possível salvar agora.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex min-h-11 items-center justify-between gap-3 rounded-lg border border-border p-3">
      <label htmlFor="lembretes-do-teste" className="text-sm">
        Receber lembretes do período gratuito pelo WhatsApp
      </label>
      <Switch
        id="lembretes-do-teste"
        className="no-touch-min"
        checked={!state.messagesOptOut}
        disabled={saving}
        onCheckedChange={(v) => void change(v)}
      />
    </div>
  );
}
