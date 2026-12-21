import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildInvoiceItems, calculateCycle } from "./billingEngine";
import {
  descontoDeIndicacaoCents,
  descricaoDoDesconto,
  itemDoDescontoDeIndicacao,
  ORIGEM_DO_DESCONTO,
  valorComDescontoDeIndicacao,
} from "./descontoDeIndicacao";

// Promoção do consultor 30/30: Premium Mensal de R$ 129,90, cliente via
// consultor com 30% de desconto paga R$ 90,93, e a comissão de 30% do
// consultor sai sobre os R$ 90,93 pagos: 9093 × 3000 ÷ 10000 = 2727
// centavos (a divisão inteira do banco arredonda para baixo).
describe("desconto de indicação de consultor (contas)", () => {
  it("30% do Premium Mensal de R$ 129,90: desconto de R$ 38,97 e cliente paga R$ 90,93", () => {
    expect(descontoDeIndicacaoCents(12990, 3000)).toBe(3897);
    expect(valorComDescontoDeIndicacao(12990, 3000)).toBe(9093);
    // 33,33% de R$ 0,10 = 3,333 centavos → 3 (nunca mais que o anunciado)
    expect(descontoDeIndicacaoCents(10, 3333)).toBe(3);
  });

  it("a comissão de 30% sobre os R$ 90,93 pagos é R$ 27,27 (arredonda para baixo)", () => {
    // Mesma conta do banco: (elegível × bps) ÷ 10000 em inteiros.
    expect(Math.floor((9093 * 3000) / 10000)).toBe(2727);
    expect(9093 - 2727).toBe(6366); // líquido FlyDelivery: R$ 63,66
  });

  it("desligado (0), ausente ou inválido não desconta nada", () => {
    expect(descontoDeIndicacaoCents(12990, 0)).toBe(0);
    expect(descontoDeIndicacaoCents(12990, null)).toBe(0);
    expect(descontoDeIndicacaoCents(12990, undefined)).toBe(0);
    expect(descontoDeIndicacaoCents(12990, -100)).toBe(0);
    expect(descontoDeIndicacaoCents(12990, 12.5)).toBe(0);
    expect(descontoDeIndicacaoCents(0, 3000)).toBe(0);
    expect(descontoDeIndicacaoCents(-5, 3000)).toBe(0);
    expect(valorComDescontoDeIndicacao(12990, 0)).toBe(12990);
  });

  it("nunca passa de 100%", () => {
    expect(descontoDeIndicacaoCents(12990, 25000)).toBe(12990);
    expect(valorComDescontoDeIndicacao(12990, 25000)).toBe(0);
  });

  it("a linha da fatura é negativa e leva a marca de origem", () => {
    expect(descricaoDoDesconto(3000)).toBe("Desconto de indicação de consultor (30%)");
    expect(itemDoDescontoDeIndicacao(3897, 3000)).toEqual({
      itemType: "discount",
      description: "Desconto de indicação de consultor (30%)",
      quantity: 1,
      unitAmountCents: -3897,
      totalAmountCents: -3897,
      metadata: { origem: ORIGEM_DO_DESCONTO, bps: 3000 },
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
    const totals = calculateCycle({ ...base, planCode: "premium", contractedCycleFeeCents: 12990 });
    expect(totals).toMatchObject({ discountAmountCents: 0, totalAmountCents: 12990 });
    const itens = buildInvoiceItems("premium", totals);
    expect(itens.map((i) => i.itemType)).toEqual(["monthly_fee"]);
  });

  it("com 30%, o Premium Mensal sai por R$ 90,93 e a fatura mostra a linha do desconto", () => {
    const totals = calculateCycle({
      ...base,
      planCode: "premium",
      contractedCycleFeeCents: 12990,
      referralDiscountBps: 3000,
    });
    expect(totals).toMatchObject({
      monthlyFeeAmountCents: 12990,
      discountAmountCents: 3897,
      totalAmountCents: 9093,
    });
    const itens = buildInvoiceItems("premium", totals);
    expect(itens.map((i) => [i.itemType, i.totalAmountCents])).toEqual([
      ["monthly_fee", 12990],
      ["discount", -3897],
    ]);
    // A soma das linhas bate com o total cobrado.
    expect(itens.reduce((t, i) => t + i.totalAmountCents, 0)).toBe(totals.totalAmountCents);
  });

  it("assinatura antiga em preço anterior não recebe desconto (o banco responde 0)", () => {
    // Quem contratou a R$ 89,90 continua pagando R$ 89,90: sem bps do
    // banco, o motor não inventa desconto sobre o preço antigo.
    const totals = calculateCycle({
      ...base,
      planCode: "premium",
      contractedCycleFeeCents: 8990,
      referralDiscountBps: 0,
    });
    expect(totals).toMatchObject({ discountAmountCents: 0, totalAmountCents: 8990 });
  });

  it("o CENTS nunca recebe esse desconto (ele é só do Premium Mensal)", () => {
    const totals = calculateCycle({
      ...base,
      planCode: "cents",
      unitPriceCents: 70,
      billableOrderCount: 100,
      centsPolicy: "cents_v2",
      referralDiscountBps: 3000,
    });
    expect(totals.discountAmountCents).toBe(0);
    expect(buildInvoiceItems("cents", totals).some((i) => i.itemType === "discount")).toBe(false);
  });
});

// As travas que moram no banco (quem tem direito) não rodam aqui sem um
// Supabase; o teste amarra o texto da migration para ninguém afrouxar a
// regra sem perceber: só Premium Mensal, preço antigo fora, 30/30 ligado.
describe("migration da promoção 30/30", () => {
  const sql = readFileSync(
    "supabase/migrations/20261223120000_promocao_consultor_30_30.sql",
    "utf8",
  )
    .replace(/--[^\n]*/g, "")
    .replace(/\s+/g, " ")
    .toLowerCase();

  it("cria a versão 3 do Premium Mensal a R$ 129,90 sem tocar assinaturas", () => {
    expect(sql).toContain("select p.id, 3, 0, 12990");
    expect(sql).not.toContain("update public.subscriptions");
    expect(sql).not.toContain("premium_anual', 59880");
  });

  it("liga a promoção em 30% sempre e sobe a comissão padrão para 30%", () => {
    expect(sql).toContain("default_commission_bps = 3000");
    expect(sql).toContain("referral_premium_discount_enabled = true");
    expect(sql).toContain("referral_premium_discount_bps = 3000");
    expect(sql).toContain("referral_premium_discount_charges = null");
    expect(sql).toContain("'settings_changed'");
  });

  it("não mexe em percentual individual de consultor nem em comissão criada", () => {
    expect(sql).not.toContain("update public.affiliates");
    expect(sql).not.toContain("update public.affiliate_commissions");
  });

  it("o desconto é só do Premium Mensal e preço antigo fica fora", () => {
    const inicio = sql.indexOf("function public.afiliado_desconto_premium(");
    const corpo = sql.slice(inicio, sql.indexOf("$$;", inicio));
    expect(corpo).toContain("coalesce(p_plan_code, '') <> 'premium'");
    expect(corpo).not.toContain("premium_anual");
    expect(corpo).toContain("pv.version < 3");
    expect(corpo).toContain("r.status = 'active'");
  });

  it("regras públicas e admin expõem a promoção; salvar valida os intervalos", () => {
    expect(sql).toContain("'desconto_ligado', referral_premium_discount_enabled");
    expect(sql).toContain("'desconto_bps', s.referral_premium_discount_bps");
    expect(sql).toContain("p_desconto_bps > 10000");
    expect(sql).toContain("p_desconto_cobrancas < 1");
    expect(sql).toContain("perform public.afiliado_exigir_admin();");
  });
});
