import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  MANIFESTO_DO_CONSULTOR,
  MANIFESTO_DO_LOJISTA,
  NOME_DO_APP_DO_CONSULTOR,
  ehAreaDoConsultor,
  jeitoDeInstalar,
  manifestoDaPagina,
  passosDeInstalacao,
} from "./appDoConsultor";

const ler = (arquivo: string) => JSON.parse(readFileSync(`public${arquivo}`, "utf8"));

describe("app do consultor", () => {
  it("é um atalho separado, que abre no portal do consultor", () => {
    const consultor = ler(MANIFESTO_DO_CONSULTOR);
    expect(consultor.name).toBe(NOME_DO_APP_DO_CONSULTOR);
    expect(consultor.start_url).toMatch(/^\/affiliates\/dashboard/);
    expect(consultor.scope).toBe("/affiliates");
    expect(consultor.start_url.startsWith(consultor.scope)).toBe(true);
    expect(consultor.theme_color.toLowerCase()).toBe("#ff6b35");
    expect(consultor.icons.length).toBeGreaterThanOrEqual(2);
    for (const icone of consultor.icons) {
      expect(() => readFileSync(`public${icone.src}`)).not.toThrow();
    }
  });

  it("não mexe no app do lojista", () => {
    const lojista = ler(MANIFESTO_DO_LOJISTA);
    const consultor = ler(MANIFESTO_DO_CONSULTOR);
    expect(lojista.start_url).toBe("/dashboard");
    expect(lojista.name).toBe("FlyDelivery");
    // Identidades diferentes: o celular trata como dois apps.
    expect(consultor.id).not.toBe(lojista.id ?? lojista.start_url);
  });

  it("cada página oferece o atalho certo", () => {
    expect(manifestoDaPagina("/affiliates/dashboard")).toBe(MANIFESTO_DO_CONSULTOR);
    expect(manifestoDaPagina("/affiliates")).toBe(MANIFESTO_DO_CONSULTOR);
    expect(manifestoDaPagina("/affiliates/login?x=1")).toBe(MANIFESTO_DO_CONSULTOR);
    expect(manifestoDaPagina("/dashboard")).toBe(MANIFESTO_DO_LOJISTA);
    expect(manifestoDaPagina("/admin/affiliates")).toBe(MANIFESTO_DO_LOJISTA);
    expect(manifestoDaPagina("/affiliatesx")).toBe(MANIFESTO_DO_LOJISTA);
    expect(ehAreaDoConsultor(undefined)).toBe(false);
  });

  it("guia a instalação conforme o aparelho", () => {
    expect(jeitoDeInstalar({ isIOS: true, podeInstalar: true })).toBe("iphone");
    expect(jeitoDeInstalar({ isIOS: false, podeInstalar: true })).toBe("botao");
    expect(jeitoDeInstalar({ isIOS: false, podeInstalar: false })).toBe("menu_do_navegador");
    expect(passosDeInstalacao("iphone").join(" ")).toContain("Adicionar à Tela de Início");
    expect(passosDeInstalacao("menu_do_navegador")).toHaveLength(3);
  });
});
