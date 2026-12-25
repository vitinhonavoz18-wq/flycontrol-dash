import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { asBillingDb } from "@/lib/billing/supabaseBridge";
import { formatTrialMoment, trialDurationLabel } from "@/lib/billing/trial";
import { extendedEnd, type TrialStore } from "@/lib/billing/trialAdmin";

export type TrialAction =
  { kind: "extend"; hours: number } | { kind: "custom" } | { kind: "courtesy" } | { kind: "end" };

const TITLES: Record<TrialAction["kind"], string> = {
  extend: "Prorrogar o teste",
  custom: "Definir outra data",
  courtesy: "Liberar acesso de cortesia",
  end: "Encerrar o teste agora",
};

/** Toda ação pede o motivo. Quem fez, quando, valor antigo e novo o banco grava. */
export function TrialActionDialog({
  store,
  action,
  onClose,
  onDone,
}: {
  store: TrialStore;
  action: TrialAction | null;
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const [until, setUntil] = useState("");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setUntil("");
    setReason("");
  }, [action]);

  if (!action) return null;

  const picksDate = action.kind === "custom" || action.kind === "courtesy";
  const picked = until ? new Date(until) : null;
  const newEnd =
    action.kind === "extend" ? extendedEnd(store.trial_ends_at, action.hours, new Date()) : picked;
  const validDate =
    action.kind === "end" ||
    (!!newEnd && !Number.isNaN(newEnd.getTime()) && newEnd.getTime() > Date.now());

  async function confirm() {
    if (!action) return;
    setSaving(true);
    const { error } = await asBillingDb(supabase).rpc("admin_set_trial_end", {
      p_subscription_id: store.subscription_id,
      p_new_end: action.kind === "end" ? null : newEnd!.toISOString(),
      p_reason: reason,
      p_courtesy: action.kind === "courtesy",
    });
    setSaving(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success("Alteração registrada.");
    onClose();
    await onDone();
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{TITLES[action.kind]}</DialogTitle>
          <DialogDescription>
            {store.name} · hoje termina em {formatTrialMoment(store.trial_ends_at)}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {picksDate && (
            <div className="space-y-1">
              <Label htmlFor="trial-until">Liberado até</Label>
              <Input
                id="trial-until"
                type="datetime-local"
                value={until}
                onChange={(e) => setUntil(e.target.value)}
              />
            </div>
          )}
          {action.kind === "extend" && (
            <p className="text-sm">
              Mais {trialDurationLabel(action.hours)}: passa a terminar em{" "}
              <strong>{formatTrialMoment(newEnd)}</strong>.
            </p>
          )}
          {action.kind === "end" && (
            <p className="text-sm">
              A loja para de receber pedidos imediatamente. Nada é apagado, e ela volta assim que
              contratar um plano ou for prorrogada.
            </p>
          )}
          <div className="space-y-1">
            <Label htmlFor="trial-reason">Motivo</Label>
            <Textarea
              id="trial-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Fica registrado no histórico da loja"
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            variant={action.kind === "end" ? "destructive" : "default"}
            disabled={saving || !validDate || reason.trim().length < 5}
            onClick={() => void confirm()}
          >
            {TITLES[action.kind]}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
