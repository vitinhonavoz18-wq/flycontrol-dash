import { describe, expect, it } from "vitest";
import {
  mensagemParaCompartilhar,
  previsaoDoMeuRepasse,
  textoDoBeneficioDoCliente,
  totalAReceber,
} from "./inicioDoConsultor";

const base = {
  minimoCents: 10000,
  temPix: true,
  diasParaLiberar: 0,
  proximo: "2026-12-20T07:00:00.000Z",
};
const saldo = (disponivel: number, pendente = 0, solicitado = 0) => ({
  disponivel_cents: disponivel,
  pendente_cents: pendente,
  solicitado_cents: solicitado,
});

describe("total a receber", () => {
  it("soma pendente, a receber e em repasse; ignora negativos", () => {
    expect(totalAReceber(saldo(5000, 3000, 2000))).toBe(10000);
    expect(totalAReceber(saldo(-500, 1000))).toBe(1000);
    expect(totalAReceber(null)).toBe(0);
  });
});

describe("previsão do meu próximo repasse", () => {
  it("acima do mínimo: mostra o valor e a data", () => {
    const p = previsaoDoMeuRepasse({ ...base, resumo: saldo(8000, 4000) });
    expect(p.valorCents).toBe(12000);
    expect(p.tom).toBe("verde");
    expect(p.titulo).toMatch(/^Próximo repasse: /);
  });

  it("abaixo do mínimo: diz quanto falta e que acumula", () => {
    const p = previsaoDoMeuRepasse({ ...base, resumo: saldo(4000) });
    expect(p.valorCents).toBe(0);
    expect(p.detalhe).toContain("Faltam R$ 60,00");
    expect(p.detalhe).toContain("acumula");
  });

  it("sem Pix: pede a chave, não promete valor", () => {
    const p = previsaoDoMeuRepasse({ ...base, temPix: false, resumo: saldo(50000) });
    expect(p.valorCents).toBeNull();
    expect(p.detalhe).toContain("chave Pix");
  });

  it("repasse em aberto: mostra o que está em andamento", () => {
    const p = previsaoDoMeuRepasse({ ...base, resumo: saldo(9000, 0, 15000) });
    expect(p.titulo).toBe("Repasse em andamento");
    expect(p.valorCents).toBe(15000);
  });

  it("com prazo de liberação, pendente não entra na conta", () => {
    const p = previsaoDoMeuRepasse({ ...base, diasParaLiberar: 30, resumo: saldo(12000, 9000) });
    expect(p.valorCents).toBe(12000);
    expect(p.detalhe).toContain("Pode aumentar");
  });

  it("sem saldo nenhum", () => {
    expect(previsaoDoMeuRepasse({ ...base, resumo: saldo(0) }).detalhe).toContain(
      "Ainda sem saldo",
    );
  });
});

it("compartilhar leva o link do consultor", () => {
  const m = mensagemParaCompartilhar("FLYABC1234");
  expect(m.url).toContain("FLYABC1234");
  expect(m.texto).not.toMatch(/desconto|garant/i);
});

it("com a promoção ligada, compartilhar anuncia o desconto do cliente", () => {
  const m = mensagemParaCompartilhar("FLYABC1234", 3000, null);
  expect(m.texto).toContain("30% de desconto na mensalidade");
  expect(m.texto).toContain("para sempre enquanto a assinatura estiver ativa");
  expect(textoDoBeneficioDoCliente(3000, null)).toContain(
    "Seu cliente ganha 30% de desconto na mensalidade do Premium Mensal",
  );
  expect(textoDoBeneficioDoCliente(3000, 3)).toContain("nas primeiras 3 mensalidades");
  expect(textoDoBeneficioDoCliente(0, null)).toBeNull();
  expect(textoDoBeneficioDoCliente(null, null)).toBeNull();
});
