import { useMemo } from "react";
import { Card, CardContent } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  computeMetrics,
  weeklyCohorts,
  type TrialMetrics,
  type TrialRule,
  type TrialStore,
} from "@/lib/billing/trialAdmin";

const RULE_LABELS: Record<TrialRule, string> = {
  "48h": "Regra nova (horas)",
  "30d": "Regra antiga (30 dias)",
};

const percent = (v: number | null) =>
  v === null ? "—" : `${v.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;

function duration(hours: number | null): string {
  if (hours === null) return "—";
  if (hours < 72) return `${Math.round(hours)}h`;
  return `${(hours / 24).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} dias`;
}

const day = (d: Date) => d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });

/** Os resultados do intervalo escolhido, sempre separados por regra. */
export function TrialMetricsPanel({ stores }: { stores: TrialStore[] }) {
  const byRule = useMemo(
    () =>
      (["48h", "30d"] as const).map((rule) => ({
        rule,
        metrics: computeMetrics(stores.filter((s) => s.rule === rule)),
      })),
    [stores],
  );
  const cohorts = useMemo(() => weeklyCohorts(stores), [stores]);

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">
        Contratou = escolheu um plano no painel ou pagou uma fatura. As lojas ainda em teste entram
        no total: a conversão de um grupo recente tende a subir até o último teste terminar.
      </p>

      <div className="grid gap-4 lg:grid-cols-2">
        {byRule.map(({ rule, metrics }) => (
          <RuleCard key={rule} title={RULE_LABELS[rule]} m={metrics} />
        ))}
      </div>

      <Card>
        <CardContent className="space-y-3 p-4">
          <h3 className="font-bold">Por semana de cadastro</h3>
          {cohorts.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhum cadastro no intervalo.</p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Semana</TableHead>
                    <TableHead>Regra</TableHead>
                    <TableHead className="text-right">Cadastros</TableHead>
                    <TableHead className="text-right">Em teste</TableHead>
                    <TableHead className="text-right">Contrataram</TableHead>
                    <TableHead className="text-right">Conversão</TableHead>
                    <TableHead className="text-right">Com produto</TableHead>
                    <TableHead className="text-right">Com pedido</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {cohorts.map((c) => (
                    <TableRow key={c.key} className="tabular-nums">
                      <TableCell className="whitespace-nowrap">
                        {day(c.from)} a {day(c.to)}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        {c.rule === "48h" ? "Nova" : "30 dias"}
                      </TableCell>
                      <TableCell className="text-right">{c.signups}</TableCell>
                      <TableCell className="text-right">{c.active}</TableCell>
                      <TableCell className="text-right">{c.converted}</TableCell>
                      <TableCell className="text-right font-bold">
                        {percent(c.conversionRate)}
                      </TableCell>
                      <TableCell className="text-right">{percent(c.withProductsRate)}</TableCell>
                      <TableCell className="text-right">{percent(c.withOrdersRate)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function RuleCard({ title, m }: { title: string; m: TrialMetrics }) {
  const rows: Array<[string, string]> = [
    ["Novos cadastros", String(m.signups)],
    ["Testes ativos", String(m.active)],
    ["Testes encerrados sem contratar", String(m.expired)],
    ["Contrataram", String(m.converted)],
    ["Tempo médio até contratar", duration(m.averageHoursToContract)],
    ["Cadastraram produto", percent(m.withProductsRate)],
    ["Receberam o primeiro pedido", percent(m.withOrdersRate)],
  ];
  return (
    <Card>
      <CardContent className="space-y-4 p-4">
        <div className="flex items-end justify-between gap-3">
          <h3 className="font-bold">{title}</h3>
          <p className="text-right">
            <span className="text-3xl font-black tabular-nums">{percent(m.conversionRate)}</span>
            <span className="block text-xs text-muted-foreground">de conversão</span>
          </p>
        </div>
        <dl className="divide-y divide-border text-sm">
          {rows.map(([label, value]) => (
            <div key={label} className="flex justify-between gap-3 py-2">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="font-semibold tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
        {m.stoppedAt.length > 0 && (
          <div className="text-sm">
            <p className="mb-2 font-semibold">Onde pararam os que não contrataram</p>
            <ol className="space-y-1.5">
              {m.stoppedAt.slice(0, 5).map((s) => (
                <li key={s.step} className="flex justify-between gap-3">
                  <span>{s.step}</span>
                  <span className="tabular-nums text-muted-foreground">{s.stores}</span>
                </li>
              ))}
            </ol>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
