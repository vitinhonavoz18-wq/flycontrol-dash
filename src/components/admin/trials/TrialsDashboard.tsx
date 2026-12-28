import { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, RefreshCw, Settings2 } from "lucide-react";
import { SectionHeader } from "@/components/layout/SectionHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { supabase } from "@/integrations/supabase/client";
import { asBillingDb } from "@/lib/billing/supabaseBridge";
import { trialDurationLabel } from "@/lib/billing/trial";
import {
  NO_FILTERS,
  TRIAL_STATUS_LABELS,
  describeStore,
  filterStores,
  type TrialFilters,
  type TrialStore,
  type TrialStoreRow,
} from "@/lib/billing/trialAdmin";
import { TrialMetricsPanel } from "./TrialMetricsPanel";
import { TrialSettingsDialog, type TrialSettings } from "./TrialSettingsDialog";
import { TrialStoreCard } from "./TrialStoreCard";

/** Dia no formato do campo de data, no fuso de quem está olhando. */
function dayInput(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

const DEFAULT_RANGE_DAYS = 90;

export function TrialsDashboard() {
  const [from, setFrom] = useState(() =>
    dayInput(new Date(Date.now() - DEFAULT_RANGE_DAYS * 86_400_000)),
  );
  const [to, setTo] = useState(() => dayInput(new Date()));
  const [stores, setStores] = useState<TrialStore[] | null>(null);
  const [settings, setSettings] = useState<TrialSettings | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [filters, setFilters] = useState<TrialFilters>(NO_FILTERS);
  const [editingSettings, setEditingSettings] = useState(false);

  const load = useCallback(async () => {
    if (!from || !to) return;
    setLoading(true);
    const db = asBillingDb(supabase);
    const end = new Date(`${to}T00:00:00`);
    end.setDate(end.getDate() + 1);
    const [overview, config] = await Promise.all([
      db.rpc("admin_trial_overview", {
        p_from: new Date(`${from}T00:00:00`).toISOString(),
        p_to: end.toISOString(),
      }),
      db.from("trial_settings").select("default_trial_hours, messages_enabled").maybeSingle(),
    ]);
    setLoading(false);
    if (overview.error) {
      console.error("[trials] não foi possível carregar:", overview.error);
      setProblem(
        "Não foi possível carregar os períodos de teste. Se a atualização do banco das 48 horas ainda não foi aplicada, esta tela só funciona depois dela.",
      );
      return;
    }
    const now = new Date();
    setProblem(null);
    setStores(((overview.data ?? []) as TrialStoreRow[]).map((r) => describeStore(r, now)));
    setSettings((config.data as TrialSettings | null) ?? null);
  }, [from, to]);

  useEffect(() => {
    void load();
  }, [load]);

  const segments = useMemo(
    () => [...new Set((stores ?? []).map((s) => s.business_type).filter(Boolean))].sort(),
    [stores],
  ) as string[];
  const visible = useMemo(() => filterStores(stores ?? [], filters), [stores, filters]);

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Períodos de teste"
        description="Quem está experimentando, quem está para sair e quem contratou."
      />

      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
          <p className="text-sm">
            Próximos cadastros recebem{" "}
            <strong>{settings ? trialDurationLabel(settings.default_trial_hours) : "—"}</strong>{" "}
            grátis. Mensagens automáticas:{" "}
            <strong>{settings?.messages_enabled ? "ligadas" : "desligadas"}</strong>.
          </p>
          <Button
            variant="outline"
            className="h-11"
            disabled={!settings}
            onClick={() => setEditingSettings(true)}
          >
            <Settings2 className="h-4 w-4" aria-hidden="true" /> Alterar regra
          </Button>
        </CardContent>
      </Card>

      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <Label htmlFor="cadastro-de">Cadastros de</Label>
          <Input
            id="cadastro-de"
            type="date"
            value={from}
            max={to}
            onChange={(e) => setFrom(e.target.value)}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="cadastro-ate">até</Label>
          <Input
            id="cadastro-ate"
            type="date"
            value={to}
            min={from}
            onChange={(e) => setTo(e.target.value)}
          />
        </div>
        <Button variant="outline" className="h-11" onClick={() => void load()} disabled={loading}>
          {loading ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
          )}
          Atualizar
        </Button>
      </div>

      {problem && (
        <p
          role="alert"
          className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-sm"
        >
          {problem}
        </p>
      )}

      {stores && !problem && (
        <Tabs defaultValue="lojas">
          <TabsList>
            <TabsTrigger value="lojas">Estabelecimentos</TabsTrigger>
            <TabsTrigger value="resultados">Resultados</TabsTrigger>
          </TabsList>

          <TabsContent value="lojas" className="space-y-4">
            <Filters filters={filters} segments={segments} onChange={setFilters} />
            <p className="text-sm text-muted-foreground" aria-live="polite">
              {visible.length} de {stores.length} estabelecimentos
            </p>
            {visible.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
                Nenhum estabelecimento com estes filtros.
              </p>
            ) : (
              <ul className="grid gap-3 xl:grid-cols-2">
                {visible.map((s) => (
                  <li key={s.subscription_id}>
                    <TrialStoreCard store={s} onChanged={load} />
                  </li>
                ))}
              </ul>
            )}
          </TabsContent>

          <TabsContent value="resultados">
            <TrialMetricsPanel stores={stores} />
          </TabsContent>
        </Tabs>
      )}

      {settings && (
        <TrialSettingsDialog
          open={editingSettings}
          onOpenChange={setEditingSettings}
          settings={settings}
          onSaved={load}
        />
      )}
    </div>
  );
}

const SELECT =
  "h-11 w-full rounded-md border border-input bg-card px-3 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary";

function Filters({
  filters,
  segments,
  onChange,
}: {
  filters: TrialFilters;
  segments: string[];
  onChange: (f: TrialFilters) => void;
}) {
  const set = <K extends keyof TrialFilters>(key: K, value: TrialFilters[K]) =>
    onChange({ ...filters, [key]: value });

  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
      <Input
        aria-label="Buscar pelo nome"
        placeholder="Buscar pelo nome"
        className="h-11"
        value={filters.search}
        onChange={(e) => set("search", e.target.value)}
      />
      <select
        aria-label="Situação"
        className={SELECT}
        value={filters.status}
        onChange={(e) => set("status", e.target.value as TrialFilters["status"])}
      >
        <option value="all">Todas as situações</option>
        <option value="ending_soon">Terminam em 24 horas</option>
        <option value="abandoned">Abandonaram (sem produto)</option>
        {Object.entries(TRIAL_STATUS_LABELS).map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
      <select
        aria-label="Regra do teste"
        className={SELECT}
        value={filters.rule}
        onChange={(e) => set("rule", e.target.value as TrialFilters["rule"])}
      >
        <option value="all">Todas as regras</option>
        <option value="48h">Regra nova (horas)</option>
        <option value="30d">Regra antiga (30 dias)</option>
      </select>
      <select
        aria-label="Segmento"
        className={SELECT}
        value={filters.segment}
        onChange={(e) => set("segment", e.target.value)}
      >
        <option value="all">Todos os segmentos</option>
        {segments.map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
      </select>
      <select
        aria-label="Progresso da configuração"
        className={SELECT}
        value={filters.progress}
        onChange={(e) => set("progress", e.target.value as TrialFilters["progress"])}
      >
        <option value="all">Qualquer progresso</option>
        <option value="low">Menos de 40%</option>
        <option value="medium">De 40% a 79%</option>
        <option value="high">80% ou mais</option>
      </select>
      <Input
        type="date"
        aria-label="Teste termina até"
        title="Teste termina até"
        className="h-11"
        value={filters.endsUntil}
        onChange={(e) => set("endsUntil", e.target.value)}
      />
    </div>
  );
}
