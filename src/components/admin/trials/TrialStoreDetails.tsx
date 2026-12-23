import { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { asBillingDb } from "@/lib/billing/supabaseBridge";
import { formatTrialMoment } from "@/lib/billing/trial";
import type { TrialStore } from "@/lib/billing/trialAdmin";

type EventRow = {
  id: string;
  event_type: string;
  reason: string | null;
  metadata: { old_trial_ends_at?: string; new_trial_ends_at?: string } | null;
  created_at: string;
};
type MessageRow = {
  id: string;
  moment: string;
  status: string;
  scheduled_at: string;
  status_reason: string | null;
};

const EVENTS: Record<string, string> = {
  free_trial_started: "Teste iniciado",
  free_trial_extended: "Teste prorrogado",
  free_trial_courtesy: "Cortesia liberada",
  free_trial_ended_by_admin: "Teste encerrado pelo administrador",
  free_trial_expired: "Teste terminou sem plano",
  free_trial_denied: "Teste recusado (já utilizado)",
  cents_contracted: "Contratou o CENTS",
  premium_purchased: "Contratou o Premium",
};
const MOMENTS: Record<string, string> = {
  welcome: "Boas-vindas",
  help_products: "Ajuda com o cardápio",
  last_24h: "Metade do período",
  last_6h: "Faltando 6 horas",
  expired: "Período encerrado",
  followup: "Um dia depois",
};
const MESSAGE_STATUS: Record<string, string> = {
  pending: "aguardando",
  claimed: "entregue ao fluxo de envio",
  sent: "enviada",
  failed: "falhou",
  canceled: "cancelada",
  skipped: "não enviada",
};

/** Dados comerciais, histórico e mensagens de uma loja. */
export function TrialStoreDetails({
  store,
  open,
  onOpenChange,
}: {
  store: TrialStore;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [events, setEvents] = useState<EventRow[]>([]);
  const [messages, setMessages] = useState<MessageRow[]>([]);

  useEffect(() => {
    if (!open) return;
    const db = asBillingDb(supabase);
    void db
      .from("subscription_events")
      .select("id, event_type, reason, metadata, created_at")
      .eq("subscription_id", store.subscription_id)
      .order("created_at", { ascending: false })
      .limit(30)
      .then(({ data }) => setEvents((data ?? []) as EventRow[]));
    void db
      .from("trial_messages")
      .select("id, moment, status, scheduled_at, status_reason")
      .eq("subscription_id", store.subscription_id)
      .order("scheduled_at")
      .then(({ data }) => setMessages((data ?? []) as MessageRow[]));
  }, [open, store.subscription_id]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{store.name}</DialogTitle>
          <DialogDescription>
            {store.phone || "Sem telefone"} · {store.signals.address || "Sem endereço"} · plano{" "}
            {store.plan_code}
          </DialogDescription>
        </DialogHeader>

        <section className="space-y-2 text-sm">
          <h3 className="font-bold">Histórico</h3>
          {events.length === 0 && <p className="text-muted-foreground">Nenhum registro.</p>}
          <ul className="space-y-2">
            {events.map((e) => (
              <li key={e.id} className="border-l-2 border-border pl-3">
                <p className="font-medium">{EVENTS[e.event_type] ?? e.event_type}</p>
                <p className="text-xs text-muted-foreground">
                  {formatTrialMoment(e.created_at)}
                  {e.metadata?.new_trial_ends_at &&
                    ` · de ${formatTrialMoment(e.metadata.old_trial_ends_at)} para ${formatTrialMoment(e.metadata.new_trial_ends_at)}`}
                  {e.reason && ` · ${e.reason}`}
                </p>
              </li>
            ))}
          </ul>
        </section>

        {messages.length > 0 && (
          <section className="space-y-2 text-sm">
            <h3 className="font-bold">Mensagens automáticas</h3>
            <ul className="space-y-1 text-xs">
              {messages.map((m) => (
                <li key={m.id} className="flex justify-between gap-3">
                  <span>
                    {MOMENTS[m.moment] ?? m.moment} ({formatTrialMoment(m.scheduled_at)})
                  </span>
                  <span className="text-muted-foreground">
                    {MESSAGE_STATUS[m.status] ?? m.status}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </DialogContent>
    </Dialog>
  );
}
