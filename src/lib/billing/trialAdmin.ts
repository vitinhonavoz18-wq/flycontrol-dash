/**
 * As contas da tela "Períodos de teste": em que situação cada loja está e
 * quanto cada grupo converteu. Funções puras, sobre o que o banco devolveu.
 */

import {
  primeirosPassos,
  progressoDaLoja,
  sinaisDaFicha,
  type FichaDaLoja,
} from "@/lib/onboarding/primeirosPassos";
import { PROVISION_DONE } from "@/lib/provisioning/provisioning";

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/** Uma linha de `admin_trial_overview`. */
export type TrialStoreRow = {
  subscription_id: string;
  company_id: string;
  name: string;
  business_type: string | null;
  phone: string | null;
  plan_code: string;
  status: string;
  signup_at: string;
  trial_started_at: string | null;
  trial_ends_at: string | null;
  requires_plan: boolean;
  courtesy: boolean;
  /** NULL = concessão antiga, de 30 dias. */
  duration_hours: number | null;
  last_access_at: string | null;
  contracted_at: string | null;
  products: number;
  orders: number;
  first_order_at: string | null;
  signals: FichaDaLoja & {
    public_url?: string | null;
    provision_status?: string | null;
    connected?: boolean;
    menu_shared?: boolean;
    demo_order?: boolean;
  };
};

export type TrialStoreStatus =
  | "active"
  | "courtesy"
  | "expired"
  | "converted"
  /** Teste antigo que terminou e virou ciclo cobrado sozinho, sem pagar ainda. */
  | "rolled_over"
  /** Cadastro que nunca chegou a começar. */
  | "not_started"
  | "closed";

export const TRIAL_STATUS_LABELS: Record<TrialStoreStatus, string> = {
  active: "Em teste",
  courtesy: "Cortesia",
  expired: "Teste encerrado",
  converted: "Contratou",
  rolled_over: "Regra antiga, sem pagamento",
  not_started: "Aguardando ativação",
  closed: "Encerrada",
};

export type TrialRule = "48h" | "30d";

export type TrialStore = TrialStoreRow & {
  situation: TrialStoreStatus;
  rule: TrialRule;
  remainingMs: number;
  /** Menos de 24 horas para acabar. */
  endingSoon: boolean;
  /** Um dia depois do cadastro (ou com o teste encerrado) e nenhum produto. */
  abandoned: boolean;
  progress: number;
  /** Primeira etapa que ficou por fazer. */
  stoppedAt: string | null;
};

function situationOf(r: TrialStoreRow, now: Date): TrialStoreStatus {
  if (r.contracted_at) return "converted";
  if (r.status === "pending_activation" || r.status === "pending_payment") return "not_started";
  const running = !!r.trial_ends_at && new Date(r.trial_ends_at).getTime() > now.getTime();
  if (r.status === "free_trial" && running) return r.courtesy ? "courtesy" : "active";
  if (r.status === "expired" || (r.status === "free_trial" && r.requires_plan)) return "expired";
  if (r.status === "canceled" || r.status === "suspended") return "closed";
  return "rolled_over";
}

export function describeStore(r: TrialStoreRow, now: Date): TrialStore {
  const signals = sinaisDaFicha(r.signals, {
    produtos: r.products,
    pedidos: r.orders,
    cardapioPublicado:
      !!r.signals.connected ||
      (!!r.signals.public_url && r.signals.provision_status === PROVISION_DONE),
    linkCompartilhado: !!r.signals.menu_shared,
    pedidoSimulado: !!r.signals.demo_order,
  });
  const situation = situationOf(r, now);
  const remainingMs = r.trial_ends_at
    ? Math.max(0, new Date(r.trial_ends_at).getTime() - now.getTime())
    : 0;
  const running = situation === "active" || situation === "courtesy";
  return {
    ...r,
    situation,
    rule: r.requires_plan || r.duration_hours !== null ? "48h" : "30d",
    remainingMs: running ? remainingMs : 0,
    endingSoon: running && remainingMs <= DAY_MS,
    abandoned:
      r.products === 0 &&
      situation !== "converted" &&
      (situation === "expired" || now.getTime() - new Date(r.signup_at).getTime() > DAY_MS),
    progress: progressoDaLoja(signals).percent,
    stoppedAt: primeirosPassos(signals).find((p) => !p.feito)?.rotulo ?? null,
  };
}

// ---------------------------------------------------------------------------
// Filtros
// ---------------------------------------------------------------------------

export type TrialFilters = {
  search: string;
  status: TrialStoreStatus | "all" | "ending_soon" | "abandoned";
  rule: TrialRule | "all";
  segment: string;
  progress: "all" | "low" | "medium" | "high";
  /** AAAA-MM-DD; o teste acaba até este dia, inclusive. */
  endsUntil: string;
};

export const NO_FILTERS: TrialFilters = {
  search: "",
  status: "all",
  rule: "all",
  segment: "all",
  progress: "all",
  endsUntil: "",
};

export function filterStores(stores: TrialStore[], f: TrialFilters): TrialStore[] {
  const search = f.search.trim().toLowerCase();
  const until = f.endsUntil ? new Date(`${f.endsUntil}T23:59:59.999`).getTime() : null;
  return stores.filter((s) => {
    if (search && !s.name.toLowerCase().includes(search)) return false;
    if (f.status === "ending_soon" ? !s.endingSoon : false) return false;
    if (f.status === "abandoned" ? !s.abandoned : false) return false;
    if (!["all", "ending_soon", "abandoned"].includes(f.status) && s.situation !== f.status)
      return false;
    if (f.rule !== "all" && s.rule !== f.rule) return false;
    if (f.segment !== "all" && (s.business_type ?? "") !== f.segment) return false;
    if (f.progress === "low" && s.progress >= 40) return false;
    if (f.progress === "medium" && (s.progress < 40 || s.progress >= 80)) return false;
    if (f.progress === "high" && s.progress < 80) return false;
    if (until !== null && (!s.trial_ends_at || new Date(s.trial_ends_at).getTime() > until))
      return false;
    return true;
  });
}

// ---------------------------------------------------------------------------
// Métricas
// ---------------------------------------------------------------------------

export type TrialMetrics = {
  signups: number;
  active: number;
  expired: number;
  converted: number;
  /** Contratou ÷ todos os cadastros do grupo. `null` sem cadastros. */
  conversionRate: number | null;
  /** Do cadastro à contratação, em horas. */
  averageHoursToContract: number | null;
  withProductsRate: number | null;
  withOrdersRate: number | null;
  /** Onde pararam as lojas que terminaram o teste sem contratar. */
  stoppedAt: Array<{ step: string; stores: number }>;
};

const rate = (part: number, total: number) => (total === 0 ? null : (part / total) * 100);

export function computeMetrics(stores: TrialStore[]): TrialMetrics {
  const count = (test: (s: TrialStore) => boolean) => stores.filter(test).length;
  const converted = stores.filter((s) => s.contracted_at);
  const hours = converted.map((s) =>
    Math.max(0, (new Date(s.contracted_at!).getTime() - new Date(s.signup_at).getTime()) / HOUR_MS),
  );
  const stops = new Map<string, number>();
  for (const s of stores) {
    if (s.situation !== "expired" || !s.stoppedAt) continue;
    stops.set(s.stoppedAt, (stops.get(s.stoppedAt) ?? 0) + 1);
  }
  return {
    signups: stores.length,
    active: count((s) => s.situation === "active" || s.situation === "courtesy"),
    expired: count((s) => s.situation === "expired"),
    converted: converted.length,
    conversionRate: rate(converted.length, stores.length),
    averageHoursToContract: hours.length ? hours.reduce((a, b) => a + b, 0) / hours.length : null,
    withProductsRate: rate(
      count((s) => s.products > 0),
      stores.length,
    ),
    withOrdersRate: rate(
      count((s) => s.orders > 0),
      stores.length,
    ),
    stoppedAt: [...stops]
      .map(([step, n]) => ({ step, stores: n }))
      .sort((a, b) => b.stores - a.stores),
  };
}

export type TrialCohort = { key: string; from: Date; to: Date; rule: TrialRule } & TrialMetrics;

/** Grupos por semana de cadastro (segunda a domingo), separados por regra. */
export function weeklyCohorts(stores: TrialStore[]): TrialCohort[] {
  const groups = new Map<string, { from: Date; rule: TrialRule; stores: TrialStore[] }>();
  for (const s of stores) {
    const from = new Date(s.signup_at);
    from.setHours(0, 0, 0, 0);
    from.setDate(from.getDate() - ((from.getDay() + 6) % 7));
    const key = `${from.getTime()}-${s.rule}`;
    const group = groups.get(key) ?? { from, rule: s.rule, stores: [] };
    group.stores.push(s);
    groups.set(key, group);
  }
  return [...groups]
    .map(([key, g]) => {
      const to = new Date(g.from);
      to.setDate(to.getDate() + 6);
      return { key, from: g.from, to, rule: g.rule, ...computeMetrics(g.stores) };
    })
    .sort((a, b) => b.from.getTime() - a.from.getTime() || a.rule.localeCompare(b.rule));
}

// ---------------------------------------------------------------------------
// Ações
// ---------------------------------------------------------------------------

/** Teste valendo soma ao fim atual; teste encerrado conta a partir de agora. */
export function extendedEnd(currentEnd: string | null, hours: number, now: Date): Date {
  const base = Math.max(currentEnd ? new Date(currentEnd).getTime() : 0, now.getTime());
  return new Date(base + hours * HOUR_MS);
}
