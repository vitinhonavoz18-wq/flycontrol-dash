import { useState } from "react";
import { MessageCircle, MoreHorizontal } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { formatTrialMoment } from "@/lib/billing/trial";
import {
  TRIAL_STATUS_LABELS,
  type TrialStore,
  type TrialStoreStatus,
} from "@/lib/billing/trialAdmin";
import { formatRemaining } from "@/lib/billing/trialClock";
import { whatsappNumber } from "@/lib/billing/trialMessages";
import { TrialActionDialog, type TrialAction } from "./TrialActionDialog";
import { TrialStoreDetails } from "./TrialStoreDetails";

const TONE: Record<TrialStoreStatus, string> = {
  active: "border-primary/40 bg-primary/10 text-primary-ink",
  courtesy: "border-blue-500/30 bg-blue-500/10 text-blue-700 dark:text-blue-400",
  expired: "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400",
  converted: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  rolled_over: "border-border bg-muted text-muted-foreground",
  not_started: "border-border bg-muted text-muted-foreground",
  closed: "border-border bg-muted text-muted-foreground",
};

export function TrialStoreCard({
  store: s,
  onChanged,
}: {
  store: TrialStore;
  onChanged: () => Promise<void>;
}) {
  const [action, setAction] = useState<TrialAction | null>(null);
  const [details, setDetails] = useState(false);
  const running = s.situation === "active" || s.situation === "courtesy";
  const canExtend = running || s.situation === "expired";

  return (
    <Card className="h-full">
      <CardContent className="space-y-3 p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="truncate font-bold">{s.name}</h3>
            <p className="truncate text-xs text-muted-foreground">
              {s.business_type || "Segmento não informado"} ·{" "}
              {s.rule === "48h" ? "regra nova" : "regra de 30 dias"}
            </p>
          </div>
          <Badge variant="outline" className={`shrink-0 ${TONE[s.situation]}`}>
            {TRIAL_STATUS_LABELS[s.situation]}
          </Badge>
        </div>

        <div className="space-y-1">
          <div className="flex justify-between text-xs">
            <span className="text-muted-foreground">Configuração</span>
            <strong className="tabular-nums">{s.progress}%</strong>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-muted">
            <div
              className="h-full origin-left rounded-full bg-primary"
              style={{ transform: `scaleX(${s.progress / 100})` }}
            />
          </div>
        </div>

        <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs sm:grid-cols-3">
          <Info
            label={running ? "Tempo restante" : "Teste terminou"}
            value={running ? formatRemaining(s.remainingMs) : formatTrialMoment(s.trial_ends_at)}
            strong={s.endingSoon}
          />
          <Info label="Cadastro" value={formatTrialMoment(s.signup_at)} />
          <Info label="Último acesso" value={formatTrialMoment(s.last_access_at)} />
          <Info label="Produtos" value={String(s.products)} />
          <Info label="Pedidos" value={String(s.orders)} />
          <Info
            label={s.contracted_at ? "Contratou em" : "Parou em"}
            value={s.contracted_at ? formatTrialMoment(s.contracted_at) : (s.stoppedAt ?? "—")}
          />
        </dl>

        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" className="h-10" onClick={() => setDetails(true)}>
            Ver dados
          </Button>
          {s.phone && (
            <Button asChild variant="outline" size="sm" className="h-10">
              <a href={`https://wa.me/${whatsappNumber(s.phone)}`} target="_blank" rel="noreferrer">
                <MessageCircle className="h-4 w-4" aria-hidden="true" /> WhatsApp
              </a>
            </Button>
          )}
          {canExtend && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" className="h-10">
                  <MoreHorizontal className="h-4 w-4" aria-hidden="true" /> Ações
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => setAction({ kind: "extend", hours: 24 })}>
                  Prorrogar por 24 horas
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setAction({ kind: "extend", hours: 48 })}>
                  Prorrogar por 48 horas
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setAction({ kind: "extend", hours: 168 })}>
                  Prorrogar por 7 dias
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setAction({ kind: "custom" })}>
                  Definir outra data
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setAction({ kind: "courtesy" })}>
                  Liberar cortesia
                </DropdownMenuItem>
                {running && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      className="text-destructive"
                      onSelect={() => setAction({ kind: "end" })}
                    >
                      Encerrar o teste agora
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </CardContent>

      <TrialActionDialog
        store={s}
        action={action}
        onClose={() => setAction(null)}
        onDone={onChanged}
      />
      <TrialStoreDetails store={s} open={details} onOpenChange={setDetails} />
    </Card>
  );
}

function Info({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={`font-medium ${strong ? "text-amber-700 dark:text-amber-400" : ""}`}>
        {value}
      </dd>
    </div>
  );
}
