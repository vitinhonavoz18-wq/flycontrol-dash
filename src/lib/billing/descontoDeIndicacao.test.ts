import { describe, expect, it } from "vitest";
import { buildInvoiceItems, calculateCycle } from "./billingEngine";
import {
  descontoDeIndicacaoCents,
  descricaoDoDesconto,
  itemDoDescontoDeIndicacao,
  ORIGEM_DO_DESCONTO,
  valorComDescontoDeIndicacao,
} from "./descontoDeIndicacao";

describe("desconto de indicação de consultor (contas)", () => {
  it("40% do Premium Mensal e do Anual, arredondando para baixo", () => {
    expect(descontoDeIndicacaoCents(8990, 4000)).toBe(3596);
    expect(valorComDescontoDeIndicacao(8990, 4000)).toBe(5394);
    expect(descontoDeIndicacaoCents(59880, 4000)).toBe(23952);
    expect(valorComDescontoDeIndicacao(59880, 4000)).toBe(35928);
    // 33,33% de R$ 0,10 = 3,333 centavos → 3 (nunca mais que o anunciado)
    expect(descontoDeIndicacaoCents(10, 3333)).toBe(3);
  });

  it("desligado (0), ausente ou inválido não desconta nada", () => {
    expect(descontoDeIndicacaoCents(8990, 0)).toBe(0);
    expect(descontoDeIndicacaoCents(8990, null)).toBe(0);
    expect(descontoDeIndicacaoCents(8990, undefined)).toBe(0);
    expect(descontoDeIndicacaoCents(8990, -100)).toBe(0);
    expect(descontoDeIndicacaoCents(8990, 12.5)).toBe(0);
    expect(descontoDeIndicacaoCents(0, 4000)).toBe(0);
    expect(descontoDeIndicacaoCents(-5, 4000)).toBe(0);
    expect(valorComDescontoDeIndicacao(8990, 0)).toBe(8990);
  });

  it("nunca passa de 100%", () => {
    expect(descontoDeIndicacaoCents(8990, 25000)).toBe(8990);
    expect(valorComDescontoDeIndicacao(8990, 25000)).toBe(0);
  });

  it("a linha da fatura é negativa e leva a marca de origem", () => {
    expect(descricaoDoDesconto(4000)).toBe("Desconto de indicação de consultor (40%)");
    expect(itemDoDescontoDeIndicacao(3596, 4000)).toEqual({
      itemType: "discount",
      description: "Desconto de indicação de consultor (40%)",
      quantity: 1,
      unitAmountCents: -3596,
      totalAmountCents: -3596,
      metadata: { origem: ORIGEM_DO_DESCONTO, bps: 4000 },
    });
  });
});

describe("desconto de indicação no motor de cobrança", () => {
  const base = {
    unitPriceCents: 0,
    promotionThresholdOrders: 0,
    billableOrderCount: 0,
    setupFeeAlreadyCharged: true,
  };

  it("sem desconto, a fatura do Premium fica exatamente como era", () => {
    const totals = calculateCycle({ ...base, planCode: "premium", contractedCycleFeeCents: 8990 });
    expect(totals).toMatchObject({ discountAmountCents: 0, totalAmountCents: 8990 });
    const itens = buildInvoiceItems("premium", totals);
    expect(itens.map((i) => i.itemType)).toEqual(["monthly_fee"]);
  });

  it("com 40%, o Premium Mensal sai por R$ 53,94 e a fatura mostra a linha do desconto", () => {
    const totals = calculateCycle({
      ...base,
      planCode: "premium",
      contractedCycleFeeCents: 8990,
      referralDiscountBps: 4000,
    });
    expect(totals).toMatchObject({
      monthlyFeeAmountCents: 8990,
      discountAmountCents: 3596,
      totalAmountCents: 5394,
    });
    const itens = buildInvoiceItems("premium", totals);
    expect(itens.map((i) => [i.itemType, i.totalAmountCents])).toEqual([
      ["monthly_fee", 8990],
      ["discount", -3596],
    ]);
    // A soma das linhas bate com o total cobrado.
    expect(itens.reduce((t, i) => t + i.totalAmountCents, 0)).toBe(totals.totalAmountCents);
  });

  it("com 40%, o Premium Anual sai por R$ 359,28", () => {
    const totals = calculateCycle({
      ...base,
      planCode: "premium_anual",
      contractedCycleFeeCents: 59880,
      referralDiscountBps: 4000,
    });
    expect(totals.totalAmountCents).toBe(35928);
  });

  it("o CENTS nunca recebe esse desconto (ele é só do valor fixo do Premium)", () => {
    const totals = calculateCycle({
      ...base,
      planCode: "cents",
      unitPriceCents: 70,
      billableOrderCount: 100,
      centsPolicy: "cents_v2",
      referralDiscountBps: 4000,
    });
    expect(totals.discountAmountCents).toBe(0);
    expect(buildInvoiceItems("cents", totals).some((i) => i.itemType === "discount")).toBe(false);
  });
});
