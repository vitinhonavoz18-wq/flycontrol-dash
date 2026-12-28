import { describe, expect, it } from "vitest";
import {
  NO_FILTERS,
  computeMetrics,
  describeStore,
  extendedEnd,
  filterStores,
  weeklyCohorts,
  type TrialStoreRow,
} from "./trialAdmin";

const NOW = new Date("2026-12-30T12:00:00.000Z");
const hoursFromNow = (h: number) => new Date(NOW.getTime() + h * 3_600_000).toISOString();

let seq = 0;
const row = (o: Partial<TrialStoreRow> = {}): TrialStoreRow => ({
  subscription_id: `sub-${++seq}`,
  company_id: `loja-${seq}`,
  name: `Loja ${seq}`,
  business_type: "pizzaria",
  phone: "71999990000",
  plan_code: "cents",
  status: "free_trial",
  signup_at: hoursFromNow(-10),
  trial_started_at: hoursFromNow(-10),
  trial_ends_at: hoursFromNow(38),
  requires_plan: true,
  courtesy: false,
  duration_hours: 48,
  last_access_at: null,
  contracted_at: null,
  products: 0,
  orders: 0,
  first_order_at: null,
  signals: { name: "Loja", phone: "71", address: "Rua A" },
  ...o,
});
const store = (o?: Partial<TrialStoreRow>) => describeStore(row(o), NOW);

const expired = {
  status: "expired",
  signup_at: hoursFromNow(-60),
  trial_ends_at: hoursFromNow(-12),
};
const contracted = {
  status: "active",
  signup_at: hoursFromNow(-60),
  trial_ends_at: hoursFromNow(-12),
  contracted_at: hoursFromNow(-30),
  products: 5,
  orders: 2,
};
const legacy = { requires_plan: false, duration_hours: null };

describe("situação de cada loja", () => {
  it("classifica pelo que está gravado", () => {
    expect(store().situation).toBe("active");
    expect(store({ courtesy: true }).situation).toBe("courtesy");
    expect(store(expired).situation).toBe("expired");
    // Venceu há um segundo e o despertador ainda não passou: já é encerrado.
    expect(store({ trial_ends_at: hoursFromNow(-0.001) }).situation).toBe("expired");
    expect(store(contracted).situation).toBe("converted");
    expect(store({ ...legacy, status: "active" }).situation).toBe("rolled_over");
    expect(store({ status: "pending_payment" }).situation).toBe("not_started");
  });

  it("aponta quem está saindo e quem abandonou", () => {
    expect(store({ trial_ends_at: hoursFromNow(5) }).endingSoon).toBe(true);
    expect(store().endingSoon).toBe(false);
    expect(store().abandoned).toBe(false);
    expect(store(expired).abandoned).toBe(true);
    expect(store({ ...expired, products: 1 }).abandoned).toBe(false);
  });
});

describe("filtros", () => {
  const stores = [
    store({ name: "Pizza Boa" }),
    store(expired),
    store({ ...legacy, business_type: "acai" }),
  ];
  it("combinam entre si", () => {
    expect(filterStores(stores, NO_FILTERS)).toHaveLength(3);
    expect(filterStores(stores, { ...NO_FILTERS, status: "expired" })).toHaveLength(1);
    expect(filterStores(stores, { ...NO_FILTERS, rule: "30d" })).toHaveLength(1);
    expect(filterStores(stores, { ...NO_FILTERS, segment: "acai" })).toHaveLength(1);
    expect(filterStores(stores, { ...NO_FILTERS, search: "boa" })).toHaveLength(1);
    expect(filterStores(stores, { ...NO_FILTERS, search: "boa", rule: "30d" })).toHaveLength(0);
  });
});

describe("resultados", () => {
  it("só usa o que aconteceu, e não inventa taxa sem cadastro", () => {
    expect(computeMetrics([])).toMatchObject({
      signups: 0,
      conversionRate: null,
      averageHoursToContract: null,
    });
    const m = computeMetrics([store(), store(expired), store(contracted), store(contracted)]);
    expect(m).toMatchObject({
      signups: 4,
      active: 1,
      expired: 1,
      converted: 2,
      conversionRate: 50,
      averageHoursToContract: 30,
      withProductsRate: 50,
      withOrdersRate: 50,
    });
    expect(m.stoppedAt).toEqual([{ step: "Adicione sua logomarca", stores: 1 }]);
  });

  it("não mistura a regra de 30 dias com a de 48 horas na mesma semana", () => {
    const cohorts = weeklyCohorts([store(), store(legacy), store(legacy)]);
    expect(cohorts.map((c) => [c.rule, c.signups])).toEqual([
      ["30d", 2],
      ["48h", 1],
    ]);
  });
});

describe("prorrogação", () => {
  it("teste valendo soma ao fim; teste encerrado conta a partir de agora", () => {
    expect(extendedEnd(hoursFromNow(10), 24, NOW).toISOString()).toBe(hoursFromNow(34));
    expect(extendedEnd(hoursFromNow(-10), 24, NOW).toISOString()).toBe(hoursFromNow(24));
    expect(extendedEnd(null, 48, NOW).toISOString()).toBe(hoursFromNow(48));
  });
});
