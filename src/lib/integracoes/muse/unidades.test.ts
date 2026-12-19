import { describe, expect, it } from "vitest";
import {
  centavosParaReais,
  formatarReais,
  lerCentavos,
  lerPrecoDoItem,
  lerPrecoEscrito,
  reaisParaCentavos,
} from "./dinheiro";
import {
  chaveDoCabecalho,
  chaveMascarada,
  gerarChave,
  iguaisSemVazar,
  lerChave,
  resumoDaChave,
} from "./chave";
import { conferirCardapio } from "./cardapioMuse";

describe("dinheiro: R$ 49,90 é 4990 centavos, sempre", () => {
  it.each([
    ["R$ 49,90", 4990],
    ["49,90", 4990],
    ["49.90", 4990],
    ["R$49", 4900],
    ["1.234,56", 123456],
    ["R$ 0,99", 99],
  ])("%s → %i", (texto, centavos) => {
    expect(lerPrecoEscrito(texto)).toEqual({ ok: true, centavos });
  });

  it.each(["", "4?,90", "quarenta", "1.234", "-10", "R$", "49,9,0"])(
    "recusa “%s” em vez de chutar",
    (texto) => {
      expect(lerPrecoEscrito(texto).ok).toBe(false);
    },
  );

  it("centavos precisam ser inteiros; 49.9 em centavos é erro (seria R$ 0,49)", () => {
    expect(lerCentavos(4990)).toEqual({ ok: true, centavos: 4990 });
    expect(lerCentavos(49.9).ok).toBe(false);
    expect(lerCentavos(-1).ok).toBe(false);
  });

  it("texto e centavos que discordam são recusados", () => {
    expect(lerPrecoDoItem({ preco_centavos: 4990, preco_texto: "R$ 49,90" })).toEqual({
      ok: true,
      centavos: 4990,
    });
    expect(lerPrecoDoItem({ preco_centavos: 49, preco_texto: "R$ 49,90" })?.ok).toBe(false);
  });

  it("ida e volta painel (reais) ↔ API (centavos) sem dobrar", () => {
    expect(centavosParaReais(4990)).toBe(49.9);
    expect(reaisParaCentavos(49.9)).toBe(4990);
    expect(reaisParaCentavos(centavosParaReais(4990))).toBe(4990);
    expect(formatarReais(4990)).toBe("R$ 49,90");
  });
});

describe("chave da integração", () => {
  it("32 bytes aleatórios, formato fixo, nunca repete", () => {
    const a = gerarChave();
    const b = gerarChave();
    expect(a.chave).toMatch(/^fdk_live_[a-z0-9]{12}_[A-Za-z0-9_-]{43}$/);
    expect(a.chave).not.toBe(b.chave);
    expect(lerChave(a.chave)?.keyId).toBe(a.keyId);
  });

  it("lê do cabeçalho Bearer e guarda só o resumo", async () => {
    const { chave, keyId } = gerarChave();
    expect(chaveDoCabecalho(`Bearer ${chave}`)).toBe(chave);
    expect(chaveDoCabecalho(null)).toBe("");
    const resumo = await resumoDaChave(chave);
    expect(resumo).toMatch(/^[0-9a-f]{64}$/);
    expect(resumo).not.toContain(chave);
    expect(chaveMascarada(keyId)).not.toContain(chave.split("_").pop()!);
    expect(iguaisSemVazar(resumo, resumo)).toBe(true);
    expect(
      iguaisSemVazar(
        resumo,
        resumo.replace(/.$/, "0") === resumo
          ? resumo.replace(/.$/, "1")
          : resumo.replace(/.$/, "0"),
      ),
    ).toBe(false);
  });
});

describe("modelo do cardápio", () => {
  it("preço ausente é erro (não vira zero) e a linha aparece no erro", () => {
    const r = conferirCardapio({
      categorias: [{ nome: "Lanches", itens: [{ nome: "X-Burger" }] }],
    });
    expect(r.ok).toBe(false);
    expect(r.erros[0]).toMatchObject({ codigo: "preco_ausente", nome: "X-Burger" });
  });

  it("tamanho inexistente no preço por tamanho é erro", () => {
    const r = conferirCardapio({
      tamanhos: [{ nome: "Média", preco_centavos: 4000 }],
      categorias: [
        {
          nome: "Pizzas",
          pizza: true,
          itens: [{ nome: "Calabresa", precos_por_tamanho_centavos: { Gigante: 6000 } }],
        },
      ],
    });
    expect(r.ok).toBe(false);
  });

  it("imagem só por https", () => {
    const r = conferirCardapio({
      categorias: [
        {
          nome: "L",
          itens: [{ nome: "X", preco_centavos: 100, imagem_url: "http://inseguro/x.png" }],
        },
      ],
    });
    expect(r.ok).toBe(false);
  });
});
