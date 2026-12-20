import { describe, expect, it } from "vitest";
import { CHAVE_DA_FORMA, type FormaDePedido } from "./formaDePedido";
import { formaParaOSite, mapaDasLinhas, siteSettingsParaOSite } from "./formaDePedidoNoSite";

const forma: FormaDePedido = {
  versao: 1,
  nicho: "mercado",
  aplicado_em: "2026-12-19T12:00:00.000Z",
  origem: "painel",
  ajustes: {},
  regras: { produtos_por_peso: ["p-banana", "p-sem-site"] },
  categorias: { "c-hort": "mercado", "c-beb": "generico", "c-nova": "mercado" },
};

const mapa = mapaDasLinhas(
  {
    categorias: [
      { id: "c-hort", external_id: "sf_cat_s-hort" },
      { id: "c-beb", external_id: "s-beb" },
      { id: "c-nova", external_id: null },
    ],
    produtos: [{ id: "p-banana", external_id: "s-banana" }],
  },
  (e) => e.replace(/^sf_cat_/, ""),
);

describe("forma de pedido traduzida para os códigos do site", () => {
  it("troca categoria e produto por peso pelos códigos do site; o que não está no site fica de fora", () => {
    const noSite = formaParaOSite(forma, mapa);
    expect(noSite.categorias).toEqual({ "s-hort": "mercado", "s-beb": "generico" });
    expect(noSite.regras.produtos_por_peso).toEqual(["s-banana"]);
    expect(noSite.nicho).toBe("mercado");
    // A forma do painel não é alterada.
    expect(forma.categorias["c-hort"]).toBe("mercado");
  });

  it("site_settings: traduz só a forma, mantém o resto; sem a chave nada muda; null continua null", () => {
    const ss = { entry_mode: "direct", [CHAVE_DA_FORMA]: forma };
    const r = siteSettingsParaOSite(ss, mapa);
    expect(r.entry_mode).toBe("direct");
    expect((r[CHAVE_DA_FORMA] as FormaDePedido).categorias).toHaveProperty("s-hort");
    const semForma = { entry_mode: "direct" };
    expect(siteSettingsParaOSite(semForma, mapa)).toBe(semForma);
    expect(siteSettingsParaOSite({ [CHAVE_DA_FORMA]: null }, mapa)).toEqual({
      [CHAVE_DA_FORMA]: null,
    });
    expect(siteSettingsParaOSite({ [CHAVE_DA_FORMA]: { nicho: "x" } }, mapa)).toEqual({
      [CHAVE_DA_FORMA]: null,
    });
  });
});

describe("leitura dos códigos do site falhou", () => {
  it("a forma não vai no envio (a do site continua valendo), mas o resto vai", async () => {
    const { carregarMapaDeIdsDoSite } = await import("./formaDePedidoNoSite");
    const falha = {
      from: () => ({
        select: () => ({ eq: async () => ({ data: null, error: { message: "timeout" } }) }),
      }),
    };
    const mapaQueFalhou = await carregarMapaDeIdsDoSite(falha, "loja");
    expect(mapaQueFalhou).toBeNull();
    const quebra = {
      from: () => {
        throw new Error("rede");
      },
    };
    expect(await carregarMapaDeIdsDoSite(quebra, "loja")).toBeNull();

    const r = siteSettingsParaOSite({ entry_mode: "direct", [CHAVE_DA_FORMA]: forma }, null);
    expect(r).toEqual({ entry_mode: "direct" });
    // Voltar ao genérico (null) continua apagando, mesmo sem o mapa.
    expect(siteSettingsParaOSite({ [CHAVE_DA_FORMA]: null }, null)).toEqual({
      [CHAVE_DA_FORMA]: null,
    });
  });

  it("Muse não diz 'publicado' quando a forma não foi enviada", async () => {
    const { conferirFormaNoSite } = await import("@/lib/integracoes/muse/formaDePedido");
    const painel = { site_settings: { [CHAVE_DA_FORMA]: forma } };
    const r = conferirFormaNoSite(painel, { site_settings: {} }, null);
    expect(r.divergencias[0]).toMatch(/não foi enviada/);
  });
});
