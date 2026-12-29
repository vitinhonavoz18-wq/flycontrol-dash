import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { faixasEmFrase, linhasDasFaixas } from "./centsTexto";
import { POLITICA_CENTS_V1, POLITICA_CENTS_VIGENTE } from "./centsTiers";
import { formatCents } from "./money";

/** O R$ sai com espaço especial; aqui ele vira espaço comum para comparar. */
const normal = (s: string) => s.replace(/\u00a0/g, " ");

describe("as faixas do CENTS em português", () => {
  it("conta as quatro faixas confirmadas", () => {
    expect(linhasDasFaixas().map((l) => normal(`${l.pedidos}: ${l.preco}`))).toEqual([
      "Até o 100º pedido: R$ 0,70",
      "Do 101º ao 250º pedido: R$ 0,60",
      "Do 251º ao 500º pedido: R$ 0,50",
      "Do 501º pedido em diante: R$ 0,40",
    ]);
  });

  it("monta a frase corrida", () => {
    expect(normal(faixasEmFrase())).toBe(
      "R$ 0,70 até o 100º pedido, R$ 0,60 do 101º ao 250º pedido, " +
        "R$ 0,50 do 251º ao 500º pedido e R$ 0,40 do 501º pedido em diante",
    );
  });

  it("segue a política da fatura, sem número próprio", () => {
    expect(linhasDasFaixas().map((l) => l.preco)).toEqual(
      POLITICA_CENTS_VIGENTE.faixas.map((f) => formatCents(f.precoCents)),
    );
    expect(normal(faixasEmFrase(POLITICA_CENTS_V1))).toBe("R$ 0,70 do 1º pedido em diante");
  });
});

describe("nenhuma página pública promete a regra antiga", () => {
  it.each([
    "src/components/landing/PricingSection.tsx",
    "src/routes/signup.tsx",
    "src/routes/plans.tsx",
    "src/routes/terms.tsx",
  ])("%s lê as faixas da fatura", (arquivo) => {
    const conteudo = readFileSync(arquivo, "utf8");
    expect(conteudo).toContain("@/lib/billing/centsTexto");
    expect(conteudo).not.toMatch(/promotionalOrderUnitPriceCents|promotionThresholdOrders/);
  });
});
