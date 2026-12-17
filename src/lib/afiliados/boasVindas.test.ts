import { describe, expect, it } from "vitest";
import {
  esperaAtrasada,
  filaPorChegada,
  horasDeEspera,
  linkDasBoasVindas,
  mensagemDeBoasVindas,
  PORTAL_DO_CONSULTOR,
  primeiroNome,
  tempoDeEspera,
} from "./boasVindas";

const base = {
  nome: "Maria Clara Souza",
  codigo: "MARIA123",
  comissaoBps: 1500,
  minimoCents: 10000,
  diasDeRepasse: [10, 20],
  base: "recurring" as const,
};

describe("mensagem de boas-vindas do consultor", () => {
  it("traz código, link de indicação, portal e as regras do programa", () => {
    const m = mensagemDeBoasVindas(base);
    expect(m).toContain("Olá, Maria!");
    expect(m).toContain("consultor FlyDelivery foi aprovado");
    expect(m).toContain("Seu código: MARIA123");
    expect(m).toContain("https://flydelivery.app/?ref=MARIA123");
    expect(m).toContain(PORTAL_DO_CONSULTOR);
    expect(m).toContain("cadastre sua chave Pix");
    expect(m).toContain("15% da mensalidade e da cobrança por pedido");
    expect(m).toContain("nos dias 10 e 20");
    expect(m).toContain("R$ 100,00");
  });

  it("não promete ganho fixo", () => {
    const m = mensagemDeBoasVindas(base);
    expect(m).toContain("Não há valor fixo garantido");
    expect(m.toLowerCase()).not.toMatch(/garantid[oa] de|renda garantida|ganho garantido/);
  });

  it("segue o percentual individual e a base configurada", () => {
    const m = mensagemDeBoasVindas({ ...base, comissaoBps: 1250, base: "cents_usage" });
    expect(m).toContain("12,5% da cobrança por pedido paga");
    expect(m).not.toContain("mensalidade e da cobrança");
    const total = mensagemDeBoasVindas({ ...base, base: "invoice_total" });
    expect(total).toContain("mensalidade, pedidos e adesão");
  });

  it("segue os dias e o mínimo configurados", () => {
    const m = mensagemDeBoasVindas({ ...base, diasDeRepasse: [5], minimoCents: 5000 });
    expect(m).toContain("no dia 5 de cada mês");
    expect(m).toContain("R$ 50,00");
  });

  it("sem nome, cumprimenta sem inventar", () => {
    expect(mensagemDeBoasVindas({ ...base, nome: "  " })).toMatch(/^Olá! /);
    expect(primeiroNome("  João   Pedro ")).toBe("João");
    expect(primeiroNome(null)).toBe("");
  });

  it("o link do WhatsApp abre a conversa já com o texto", () => {
    const link = linkDasBoasVindas("(11) 98765-4321", "Olá, Maria!\nSeu código: X");
    expect(link).toBe(
      "https://wa.me/5511987654321?text=Ol%C3%A1%2C%20Maria!%0ASeu%20c%C3%B3digo%3A%20X",
    );
    expect(linkDasBoasVindas("5511987654321", "oi")).toBe("https://wa.me/5511987654321?text=oi");
  });

  it("sem celular válido, não monta link", () => {
    expect(linkDasBoasVindas(null, "oi")).toBeNull();
    expect(linkDasBoasVindas("123", "oi")).toBeNull();
  });
});

describe("fila de aprovação", () => {
  const agora = new Date("2026-12-17T15:00:00Z");

  it("mostra há quanto tempo o cadastro espera", () => {
    expect(tempoDeEspera("2026-12-17T14:59:40Z", agora)).toBe("agora há pouco");
    expect(tempoDeEspera("2026-12-17T14:40:00Z", agora)).toBe("há 20 min");
    expect(tempoDeEspera("2026-12-17T10:00:00Z", agora)).toBe("há 5 h");
    expect(tempoDeEspera("2026-12-16T14:00:00Z", agora)).toBe("há 1 dia");
    expect(tempoDeEspera("2026-12-14T15:00:00Z", agora)).toBe("há 3 dias");
    expect(tempoDeEspera(null, agora)).toBe("—");
    expect(tempoDeEspera("data ruim", agora)).toBe("—");
  });

  it("destaca quem passou de 48 horas na fila", () => {
    expect(horasDeEspera("2026-12-15T16:00:00Z", agora)).toBe(47);
    expect(esperaAtrasada("2026-12-15T16:00:00Z", agora)).toBe(false);
    expect(esperaAtrasada("2026-12-15T15:00:00Z", agora)).toBe(true);
    expect(esperaAtrasada(null, agora)).toBe(false);
  });

  it("quem chegou primeiro aparece primeiro, sem mexer na lista original", () => {
    const lista = [
      { id: "b", criado_em: "2026-12-16T10:00:00Z" },
      { id: "a", criado_em: "2026-12-14T10:00:00Z" },
      { id: "c", criado_em: "2026-12-17T10:00:00Z" },
    ];
    expect(filaPorChegada(lista).map((x) => x.id)).toEqual(["a", "b", "c"]);
    expect(lista.map((x) => x.id)).toEqual(["b", "a", "c"]);
  });
});
