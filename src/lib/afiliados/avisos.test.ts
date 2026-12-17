import { describe, expect, it } from "vitest";
import { mensagemDoAviso, textoDoAviso } from "./avisos";

describe("avisos do consultor", () => {
  it("loja cadastrada diz o nome da loja e quando a comissão começa", () => {
    const t = textoDoAviso({ tipo: "loja_cadastrada", loja: "Pizzaria Bella", valor_cents: null });
    expect(t.titulo).toBe("Nova loja pelo seu link");
    expect(t.detalhe).toContain("Pizzaria Bella");
    expect(t.detalhe).toContain("primeira fatura");
  });

  it("comissão liberada e repasse pago mostram o valor", () => {
    expect(textoDoAviso({ tipo: "comissao_liberada", loja: "X", valor_cents: 1348 }).titulo).toBe(
      "Comissão liberada: R$ 13,48",
    );
    expect(textoDoAviso({ tipo: "repasse_pago", loja: null, valor_cents: 15000 }).titulo).toBe(
      "Repasse pago: R$ 150,00",
    );
  });

  it("loja sem nome não quebra o texto", () => {
    expect(
      textoDoAviso({ tipo: "loja_cadastrada", loja: "  ", valor_cents: null }).detalhe,
    ).toMatch(/^Uma loja criou/);
  });

  it("a mensagem para WhatsApp/e-mail cumprimenta pelo primeiro nome e leva ao app", () => {
    const m = mensagemDoAviso("Joana Silva", {
      tipo: "repasse_pago",
      loja: null,
      valor_cents: 15000,
    });
    expect(m.startsWith("Olá, Joana!")).toBe(true);
    expect(m).toContain("https://flydelivery.app/affiliates/dashboard");
  });
});
