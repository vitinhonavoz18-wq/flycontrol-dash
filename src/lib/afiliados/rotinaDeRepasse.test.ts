import { describe, expect, it } from "vitest";
import {
  EXTRATO_DE_REPASSES,
  hojeEhDiaDeRepasse,
  lembreteDaVespera,
  mensagemDeRepassePago,
  passosDaRotina,
  textoDaPrevisao,
  vesperaDeRepasse,
} from "./rotinaDeRepasse";

// 12h em Brasília = 15h no relógio mundial.
const em = (ymd: string, hora = "15:00") => new Date(`${ymd}T${hora}:00Z`);

const resumo = {
  saques_em_analise: 0,
  saques_em_analise_cents: 0,
  saques_a_pagar: 0,
  saques_a_pagar_cents: 0,
  com_saldo_sem_pix: 0,
  dias_de_repasse: [10, 20],
  previsao_repasse: {
    consultores: 3,
    valor_cents: 45000,
    abaixo_do_minimo: 2,
    com_repasse_em_aberto: 0,
  },
};

describe("calendário do repasse (horário de Brasília)", () => {
  it("sabe quando é véspera e quando é o dia", () => {
    expect(vesperaDeRepasse([10, 20], em("2027-01-09"))).toBe("10/01");
    expect(vesperaDeRepasse([10, 20], em("2027-01-19"))).toBe("20/01");
    expect(vesperaDeRepasse([10, 20], em("2027-01-10"))).toBeNull();
    expect(hojeEhDiaDeRepasse([10, 20], em("2027-01-10"))).toBe(true);
    expect(hojeEhDiaDeRepasse([10, 20], em("2027-01-11"))).toBe(false);
  });

  it("usa o dia de Brasília, não o do relógio mundial", () => {
    // 01:30 UTC do dia 10 = 22:30 do dia 9 em Brasília: ainda é a véspera.
    expect(vesperaDeRepasse([10, 20], em("2027-01-10", "01:30"))).toBe("10/01");
    expect(hojeEhDiaDeRepasse([10, 20], em("2027-01-10", "01:30"))).toBe(false);
  });

  it("vira o mês certo", () => {
    expect(vesperaDeRepasse([1], em("2027-01-31"))).toBe("01/02");
  });

  it("lista vazia ou estragada nunca avisa", () => {
    expect(vesperaDeRepasse([], em("2027-01-09"))).toBeNull();
    expect(vesperaDeRepasse(null, em("2027-01-09"))).toBeNull();
    expect(vesperaDeRepasse([31], em("2027-01-30"))).toBeNull();
  });
});

describe("lembrete da véspera", () => {
  it("traz a previsão e quem vai ficar de fora", () => {
    const aviso = lembreteDaVespera(
      {
        ...resumo,
        com_saldo_sem_pix: 1,
        previsao_repasse: { ...resumo.previsao_repasse, com_repasse_em_aberto: 2 },
      },
      em("2027-01-09"),
    );
    expect(aviso?.titulo).toBe("Amanhã (10/01) é dia de repasse dos consultores");
    expect(aviso?.detalhe).toContain("Previsão: 3 consultores · R$ 450,00");
    expect(aviso?.detalhe).toContain("2 ficam de fora por ter repasse anterior ainda não pago");
    expect(aviso?.detalhe).toContain("1 com saldo e sem chave Pix");
  });

  it("fora da véspera, não avisa", () => {
    expect(lembreteDaVespera(resumo, em("2027-01-05"))).toBeNull();
    expect(lembreteDaVespera(null, em("2027-01-09"))).toBeNull();
  });

  it("banco ainda sem a previsão: avisa do mesmo jeito, sem número", () => {
    const { previsao_repasse: _sem, ...antigo } = resumo;
    expect(lembreteDaVespera(antigo, em("2027-01-09"))?.detalhe).toBe(
      "Confira a lista de repasses amanhã cedo.",
    );
  });

  it("previsão sem ninguém no mínimo é dita com clareza", () => {
    expect(textoDaPrevisao({ ...resumo.previsao_repasse, consultores: 0, valor_cents: 0 })).toBe(
      "Ninguém atinge o mínimo para receber, por enquanto.",
    );
    expect(
      textoDaPrevisao({ ...resumo.previsao_repasse, consultores: 1, valor_cents: 10000 }),
    ).toBe("1 consultor · R$ 100,00");
  });
});

describe("passo a passo do dia de repasse", () => {
  it("mostra o que falta, na ordem", () => {
    const passos = passosDaRotina({
      ...resumo,
      saques_em_analise: 2,
      saques_em_analise_cents: 30000,
      saques_a_pagar: 1,
      saques_a_pagar_cents: 15000,
      com_saldo_sem_pix: 1,
    });
    expect(passos.map((p) => p.feito)).toEqual([false, false, false, false]);
    expect(passos[0].detalhe).toContain("2 para conferir (R$ 300,00)");
    expect(passos[1].detalhe).toContain("1 aprovado esperando o Pix (R$ 150,00)");
    expect(passos[3].detalhe).toContain("1 consultor tem saldo e não cadastrou chave Pix");
    expect(passos.map((p) => p.filtro)).toEqual(["requested", "approved", "paid", undefined]);
  });

  it("com tudo pago, conferir e pagar ficam marcados como feitos", () => {
    const passos = passosDaRotina(resumo);
    expect(passos[0].feito).toBe(true);
    expect(passos[1].feito).toBe(true);
    expect(passos[3].feito).toBe(true);
  });

  it("não marca o Pix como feito enquanto ainda há repasse para conferir", () => {
    const passos = passosDaRotina({ ...resumo, saques_em_analise: 1 });
    expect(passos[1].feito).toBe(false);
  });
});

describe("aviso de Pix feito ao consultor", () => {
  it("leva valor, comprovante e o extrato", () => {
    const m = mensagemDeRepassePago({
      nome: "João Pedro",
      valorCents: 12345,
      referencia: "E123",
    });
    expect(m).toContain("Olá, João!");
    expect(m).toContain("R$ 123,45");
    expect(m).toContain("consultor FlyDelivery");
    expect(m).toContain("Comprovante: E123");
    expect(m).toContain(EXTRATO_DE_REPASSES);
  });

  it("sem comprovante, não deixa linha vazia", () => {
    const m = mensagemDeRepassePago({ nome: "Ana", valorCents: 10000 });
    expect(m).not.toContain("Comprovante");
    expect(m.split("\n")).toHaveLength(3);
  });
});
