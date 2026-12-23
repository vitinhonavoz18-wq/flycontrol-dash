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
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { asBillingDb } from "@/lib/billing/supabaseBridge";

export type TrialSettings = { default_trial_hours: number; messages_enabled: boolean };

type AuditRow = {
  id: string;
  field: string;
  old_value: string | null;
  new_value: string | null;
  reason: string;
  created_at: string;
};

const FIELD_LABELS: Record<string, string> = {
  default_trial_hours: "Duração (horas)",
  messages_enabled: "Mensagens automáticas",
};

export function TrialSettingsDialog({
  open,
  onOpenChange,
  settings,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  settings: TrialSettings;
  onSaved: () => Promise<void>;
}) {
  const [hours, setHours] = useState(String(settings.default_trial_hours));
  const [messages, setMessages] = useState(settings.messages_enabled);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [history, setHistory] = useState<AuditRow[]>([]);

  useEffect(() => {
    if (!open) return;
    setHours(String(settings.default_trial_hours));
    setMessages(settings.messages_enabled);
    setReason("");
    void asBillingDb(supabase)
      .from("trial_settings_audit")
      .select("id, field, old_value, new_value, reason, created_at")
      .order("created_at", { ascending: false })
      .limit(5)
      .then(({ data }) => setHistory((data ?? []) as AuditRow[]));
  }, [open, settings]);

  const parsed = Number(hours);
  const valid = Number.isInteger(parsed) && parsed >= 1 && parsed <= 2160;
  const changed = parsed !== settings.default_trial_hours || messages !== settings.messages_enabled;

  async function save() {
    setSaving(true);
    const { error } = await asBillingDb(supabase).rpc("admin_update_trial_settings", {
      p_reason: reason,
      p_hours: parsed,
      p_messages_enabled: messages,
    });
    setSaving(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success("Regra atualizada. Vale para os próximos cadastros.");
    onOpenChange(false);
    await onSaved();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Regra dos próximos testes</DialogTitle>
          <DialogDescription>
            Quem já se cadastrou mantém o período que recebeu. A mudança vale daqui para frente.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1">
            <Label htmlFor="trial-hours">Duração, em horas</Label>
            <Input
              id="trial-hours"
              type="number"
              inputMode="numeric"
              min={1}
              max={2160}
              value={hours}
              onChange={(e) => setHours(e.target.value)}
            />
            {!valid && (
              <p className="text-xs text-destructive">Use um número inteiro de 1 a 2160.</p>
            )}
          </div>
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="trial-messages" className="leading-snug">
              Liberar mensagens automáticas pelo WhatsApp
              <span className="block text-xs font-normal text-muted-foreground">
                Só ligue depois que o fluxo de envio estiver pronto no n8n.
              </span>
            </Label>
            <Switch id="trial-messages" checked={messages} onCheckedChange={setMessages} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="trial-settings-reason">Motivo da alteração</Label>
            <Textarea
              id="trial-settings-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Ex.: campanha de fim de ano"
            />
          </div>

          {history.length > 0 && (
            <div className="text-xs text-muted-foreground">
              <p className="mb-1 font-semibold text-foreground">Últimas alterações</p>
              <ul className="space-y-1">
                {history.map((h) => (
                  <li key={h.id}>
                    {new Date(h.created_at).toLocaleString("pt-BR")} —{" "}
                    {FIELD_LABELS[h.field] ?? h.field}: {h.old_value} → {h.new_value} ({h.reason})
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button
            onClick={() => void save()}
            disabled={saving || !valid || !changed || reason.trim().length < 5}
          >
            Salvar regra
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
