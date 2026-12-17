import { describe, expect, it } from "vitest";
import {
  campoDaPlanilha,
  mesesParaEscolher,
  nomeDoArquivo,
  nomeDoMes,
  planilhaDoRelatorio,
  valorDaPlanilha,
  type RelatorioMensal,
} from "./relatorioMensal";

const relatorio: RelatorioMensal = {
  mes: "2026-12",
  gerado_em: "2026-12-17T12:00:00Z",
  linhas: [
    {
      afiliado_id: "a",
      nome: "Ana; Souza",
      codigo: "ANA1",
      documento: "123.456.789-09",
      situacao: "active",
      faturas: 2,
      faturas_cents: 12990,
      base_cents: 12323,
      gerada_cents: 1848,
      estornada_cents: 800,
      liquida_cents: 1048,
      paga_cents: 100000,
      repasses: 1,
      saldo_atual_cents: 1048,
    },
  ],
  totais: {
    consultores: 1,
    faturas: 2,
    faturas_cents: 12990,
    base_cents: 12323,
    gerada_cents: 1848,
    estornada_cents: 800,
    liquida_cents: 1048,
    paga_cents: 100000,
    repasses: 1,
    saldo_atual_cents: 1048,
  },
};

describe("relatório financeiro mensal", () => {
  it("valor vai para a planilha no formato brasileiro, sem R$", () => {
    expect(valorDaPlanilha(0)).toBe("0,00");
    expect(valorDaPlanilha(1848)).toBe("18,48");
    expect(valorDaPlanilha(123456789)).toBe("1.234.567,89");
    expect(valorDaPlanilha(-300)).toBe("-3,00");
  });

  it("campo com ponto e vírgula ou aspas fica protegido, e nada vira fórmula", () => {
    expect(campoDaPlanilha("Ana; Souza")).toBe('"Ana; Souza"');
    expect(campoDaPlanilha('Bar "do Zé"')).toBe('"Bar ""do Zé"""');
    expect(campoDaPlanilha("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(campoDaPlanilha(null)).toBe("");
  });

  it("planilha tem cabeçalho, uma linha por consultor e o total no fim", () => {
    const linhas = planilhaDoRelatorio(relatorio).trimEnd().split("\r\n");
    expect(linhas).toHaveLength(3);
    expect(linhas[0]).toContain("Comissão gerada (R$)");
    expect(linhas[1]).toBe(
      '"Ana; Souza";ANA1;123.456.789-09;2;129,90;123,23;18,48;8,00;10,48;1.000,00;1;10,48',
    );
    expect(linhas[2].startsWith("TOTAL;;;2;")).toBe(true);
  });

  it("meses para escolher seguem o horário de Brasília e viram o ano", () => {
    // 1º/jan às 01:00 UTC ainda é 31/dez em Brasília.
    const lista = mesesParaEscolher(new Date("2027-01-01T01:00:00Z"), 3);
    expect(lista.map((m) => m.valor)).toEqual(["2026-12-01", "2026-11-01", "2026-10-01"]);
    expect(mesesParaEscolher(new Date("2026-01-15T12:00:00Z"), 2)[1].mes).toBe("2025-12");
    expect(nomeDoMes("2026-03")).toBe("março de 2026");
    expect(nomeDoArquivo("2026-12")).toBe("consultores-flydelivery-2026-12.csv");
  });
});
