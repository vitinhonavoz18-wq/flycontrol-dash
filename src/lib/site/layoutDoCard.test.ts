import { describe, expect, it, vi } from "vitest";
import {
  LAYOUT_PADRAO,
  conferirLayoutNoSite,
  diferencasDoLayout,
  lerLayoutDoCard,
  publicarLayoutDaLoja,
  settingsParaOSite,
  settingsParaPublicar,
  validarLayoutDoCard,
  type LayoutDoCard,
} from "./layoutDoCard";

const AMPLO: LayoutDoCard = { ...LAYOUT_PADRAO, colunas_celular: 2, densidade: "amplo" };
const relogio = () => "2026-12-19T18:00:00.000Z";

describe("validação do layout (o que grava)", () => {
  it("aceita só os campos enviados e mantém o resto como estava", () => {
    const r = validarLayoutDoCard({ colunas_celular: 2 }, AMPLO);
    expect(r).toEqual({ ok: true, layout: { ...AMPLO, colunas_celular: 2 } });
  });

  it("recusa valores inválidos com um erro por campo e não devolve layout", () => {
    const r = validarLayoutDoCard({
      colunas_celular: 7,
      densidade: "gigante",
      mostrar_descricao: "sim",
      cor_do_fundo: "azul",
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.erros.map((e) => e.campo).sort()).toEqual(
      ["colunas_celular", "cor_do_fundo", "densidade", "mostrar_descricao"].sort(),
    );
    expect(r.erros.find((e) => e.campo === "colunas_celular")?.mensagem).toContain("1, 2, 3, 4");
  });

  it("recusa o que não é objeto", () => {
    expect(validarLayoutDoCard("grade").ok).toBe(false);
    expect(validarLayoutDoCard([1]).ok).toBe(false);
    expect(validarLayoutDoCard(null).ok).toBe(false);
  });

  it("um valor válido junto de um inválido não grava nem o válido", () => {
    const r = validarLayoutDoCard({ colunas_celular: 2, densidade: "x" });
    expect(r.ok).toBe(false);
    expect("layout" in r).toBe(false);
  });
});

describe("loja sem configuração", () => {
  it("é lida como null — o site mostra o cardápio de sempre", () => {
    expect(lerLayoutDoCard(undefined)).toBeNull();
    expect(lerLayoutDoCard({ ...AMPLO })).toEqual(AMPLO);
  });
});

describe("o que viaja para o site", () => {
  it("rascunho e estado da publicação ficam só no painel", () => {
    const s = settingsParaOSite({
      entry_mode: "cards",
      card_layout: AMPLO,
      card_layout_rascunho: LAYOUT_PADRAO,
      card_layout_publicacao: { estado: "pendente", em: "x" },
    });
    expect(s).toEqual({ entry_mode: "cards", card_layout: AMPLO });
  });

  it("publicar preserva as outras configurações e apaga o rascunho", () => {
    const s = settingsParaPublicar(
      { entry_mode: "cards", card_layout_rascunho: AMPLO },
      AMPLO,
      relogio(),
    );
    expect(s).toMatchObject({
      entry_mode: "cards",
      card_layout: AMPLO,
      card_layout_rascunho: null,
      card_layout_publicacao: { estado: "pendente" },
    });
  });

  it("voltar ao padrão envia null (o site mescla; só null apaga lá)", () => {
    expect(settingsParaPublicar({ card_layout: AMPLO }, null, relogio()).card_layout).toBeNull();
  });
});

describe("conferência com o site", () => {
  it("sem ficha devolvida a conferência é indisponível", () => {
    expect(conferirLayoutNoSite(AMPLO, undefined).nivel).toBe("indisponivel");
  });
  it("aponta o campo divergente", () => {
    const c = conferirLayoutNoSite(AMPLO, { site_settings: { card_layout: LAYOUT_PADRAO } });
    expect(c.divergencias.join(" ")).toContain("colunas_celular");
  });
  it("igual = sem divergências", () => {
    expect(
      conferirLayoutNoSite(AMPLO, { site_settings: { card_layout: AMPLO } }).divergencias,
    ).toEqual([]);
  });
  it("diferenças mostram antes e depois", () => {
    expect(diferencasDoLayout(LAYOUT_PADRAO, AMPLO)).toEqual([
      { campo: "colunas_celular", antes: 1, depois: 2 },
      { campo: "densidade", antes: "normal", depois: "amplo" },
    ]);
  });
});

describe("Publicar (mesmo roteiro da capa)", () => {
  /** Um site de mentira que grava a ficha e devolve o que gravou. */
  function siteFalso(opcoes: { fora?: boolean; gravaOutraCoisa?: boolean } = {}) {
    const painel: { settings: Record<string, unknown> | null } = { settings: null };
    const noSite: { settings: Record<string, unknown> } = { settings: { entry_mode: "cards" } };
    return {
      painel,
      noSite,
      gravarESincronizar: vi.fn(async (settings: Record<string, unknown>) => {
        painel.settings = settings;
        if (opcoes.fora) return { gravouNoPainel: true, ok: false, erro: "site fora do ar" };
        const enviado = settingsParaOSite(settings);
        noSite.settings = {
          ...noSite.settings,
          ...enviado,
          ...(opcoes.gravaOutraCoisa ? { card_layout: LAYOUT_PADRAO } : {}),
        };
        return { gravouNoPainel: true, ok: true, dados: { site_settings: noSite.settings } };
      }),
      gravarSoNoPainel: vi.fn(async (settings: Record<string, unknown>) => {
        painel.settings = settings;
        return true;
      }),
    };
  }

  it("publica, confere a ficha devolvida e só então marca publicado", async () => {
    const f = siteFalso();
    const r = await publicarLayoutDaLoja({
      settingsAtuais: { entry_mode: "cards", card_layout_rascunho: AMPLO },
      layout: AMPLO,
      agora: relogio,
      gravarESincronizar: f.gravarESincronizar,
      gravarSoNoPainel: f.gravarSoNoPainel,
    });
    expect(r.estado).toBe("publicado");
    expect(f.noSite.settings.card_layout).toEqual(AMPLO);
    // rascunho e estado não chegaram ao site
    expect(f.noSite.settings).not.toHaveProperty("card_layout_rascunho");
    expect(f.noSite.settings).not.toHaveProperty("card_layout_publicacao");
    expect(f.painel.settings).toMatchObject({
      card_layout: AMPLO,
      card_layout_rascunho: null,
      card_layout_publicacao: { estado: "publicado" },
      entry_mode: "cards",
    });
  });

  it("site fora do ar: fica pendente, com o layout guardado no painel", async () => {
    const f = siteFalso({ fora: true });
    const r = await publicarLayoutDaLoja({
      settingsAtuais: {},
      layout: AMPLO,
      agora: relogio,
      gravarESincronizar: f.gravarESincronizar,
      gravarSoNoPainel: f.gravarSoNoPainel,
    });
    expect(r).toMatchObject({ estado: "pendente", motivo: "site fora do ar" });
    expect(f.painel.settings).toMatchObject({
      card_layout: AMPLO,
      card_layout_publicacao: { estado: "pendente" },
    });
    expect(f.gravarSoNoPainel).not.toHaveBeenCalled();

    // Retomada: o site voltou, "Tentar publicar de novo" conclui.
    const g = siteFalso();
    const r2 = await publicarLayoutDaLoja({
      settingsAtuais: f.painel.settings,
      layout: AMPLO,
      agora: relogio,
      gravarESincronizar: g.gravarESincronizar,
      gravarSoNoPainel: g.gravarSoNoPainel,
    });
    expect(r2.estado).toBe("publicado");
  });

  it("site devolveu outro layout: não diz publicado", async () => {
    const f = siteFalso({ gravaOutraCoisa: true });
    const r = await publicarLayoutDaLoja({
      settingsAtuais: {},
      layout: AMPLO,
      agora: relogio,
      gravarESincronizar: f.gravarESincronizar,
      gravarSoNoPainel: f.gravarSoNoPainel,
    });
    expect(r.estado).toBe("pendente");
    expect(f.painel.settings).toMatchObject({ card_layout_publicacao: { estado: "pendente" } });
  });

  it("falha ao gravar no painel: erro, nada publicado", async () => {
    const r = await publicarLayoutDaLoja({
      settingsAtuais: {},
      layout: AMPLO,
      agora: relogio,
      gravarESincronizar: async () => ({ gravouNoPainel: false, ok: false, erro: "sem permissão" }),
      gravarSoNoPainel: async () => true,
    });
    expect(r).toEqual({ estado: "erro", motivo: "sem permissão" });
  });
});
