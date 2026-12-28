import { describe, expect, it } from "vitest";
import { computeTrialEnd } from "./trial";
import { pathOpenWhenBlocked, readTrialClock, trialSituation } from "./trialClock";

const start = new Date("2026-04-10T17:35:00.000Z");
const end = computeTrialEnd(start);
const at = (h: number, m = 0, s = 0) => new Date(start.getTime() + ((h * 60 + m) * 60 + s) * 1_000);
const clock = (now: Date) => readTrialClock({ startsAt: start, endsAt: end, now });

describe("contador do teste", () => {
  it("começa com o texto e o botão de apresentação", () => {
    const c = clock(at(0, 25));
    expect(c).toMatchObject({
      stage: "inicio",
      title: "Você está experimentando o FlyDelivery.",
      remaining: "47h e 35min restantes",
      cta: "Conhecer planos",
    });
  });

  it.each([
    [at(24), "ultimas_24h", "Ativar meu plano"],
    [at(42), "ultimas_6h", "Escolher meu plano"],
    [at(47, 0, 1), "ultima_hora", "Continuar utilizando"],
    [at(47, 59, 59), "ultima_hora", "Continuar utilizando"],
    [at(48), "encerrado", "Ativar meu plano"],
  ])("troca de fase na hora certa (%s)", (now, stage, cta) => {
    expect(clock(now)).toMatchObject({ stage, cta });
  });

  it("a barra acompanha o tempo e para em 100", () => {
    expect(clock(start).percent).toBe(0);
    expect(clock(at(24)).percent).toBe(50);
    expect(clock(at(200)).percent).toBe(100);
  });

  it("só pede para redesenhar quando o minuto vira", () => {
    const c = clock(at(1, 0, 30));
    expect(c.nextChangeInMs).toBeGreaterThan(29_000);
    expect(c.nextChangeInMs).toBeLessThanOrEqual(60_001);
    expect(clock(at(48)).nextChangeInMs).toBe(Infinity);
  });
});

describe("situação da loja", () => {
  const trial = {
    status: "free_trial",
    trial_requires_plan: true,
    trial_ends_at: end.toISOString(),
  };

  it.each([
    [at(1), "trial"],
    [at(24), "trial"],
    [at(47, 59, 59), "trial"],
    [at(48), "blocked"],
    [at(72), "blocked"],
  ])("teste novo em %s: %s", (now, expected) => {
    expect(trialSituation(trial, now)).toBe(expected);
  });

  it("depois de encerrado pelo banco continua pausada", () => {
    expect(trialSituation({ ...trial, status: "expired" }, at(50))).toBe("blocked");
  });

  it("assinante ativo nunca vê contador nem bloqueio, mesmo com a data vencida", () => {
    for (const status of ["active", "past_due"]) {
      expect(trialSituation({ ...trial, status }, at(500))).toBe("none");
      expect(trialSituation({ ...trial, status, trial_requires_plan: false }, at(500))).toBe(
        "none",
      );
    }
  });

  it("teste antigo de 30 dias nunca pausa", () => {
    const legacy = {
      status: "free_trial",
      trial_requires_plan: false,
      trial_ends_at: computeTrialEnd(start, 720).toISOString(),
    };
    expect(trialSituation(legacy, at(200))).toBe("legacy_trial");
    expect(trialSituation(legacy, at(721))).toBe("none");
    // Banco sem a coluna nova (antes da migração) se comporta como sempre.
    expect(trialSituation({ ...legacy, trial_requires_plan: undefined }, at(200))).toBe(
      "legacy_trial",
    );
  });

  it("quem contratou durante o teste sai do contador", () => {
    expect(trialSituation({ ...trial, trial_requires_plan: false, contracted: true }, at(10))).toBe(
      "none",
    );
  });

  it("sem assinatura não há o que mostrar", () => {
    expect(trialSituation(null, at(1))).toBe("none");
  });
});

describe("telas abertas com a loja pausada", () => {
  it("dá para pagar, pedir ajuda e ajustar a conta — e nada além", () => {
    for (const p of ["/billing", "/assinar/premium", "/docs", "/settings"])
      expect(pathOpenWhenBlocked(p), p).toBe(true);
    for (const p of ["/dashboard", "/menu", "/my-store", "/tables", "/billing-x"])
      expect(pathOpenWhenBlocked(p), p).toBe(false);
  });
});
