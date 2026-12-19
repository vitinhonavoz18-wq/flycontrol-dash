/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Layout do cardápio pela integração Muse — ambiente ISOLADO: banco em
 * memória e SiteCreatorFly falso. Nenhuma loja real, nenhuma rede real.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { criarBancoMuse, carimbo, type FakeMuseDb } from "@/test/fakeMuseDb";
import {
  criarSiteFalso,
  ENDPOINT_FALSO,
  novaLojaNoSite,
  type SiteFalso,
} from "@/test/fakeSiteCreatorFly";
import { atenderMuse, PREFIXO_DA_API } from "./api.server";
import { emitirChave } from "./admin.server";
import { ESCOPOS } from "./escopos";
import { OPENAPI_MUSE } from "./openapi";
import { LAYOUT_PADRAO } from "@/lib/site/layoutDoCard";

const BASE = "https://flydelivery.app";
const PITUBA = "11111111-1111-4111-8111-111111111111";
const BARRA = "22222222-2222-4222-8222-222222222222";
const ALHEIA = "33333333-3333-4333-8333-333333333333";

function loja(id: string, nome: string, slug: string, apiKey: string) {
  return {
    id,
    name: nome,
    slug,
    status: "active",
    owner_id: `dono-${slug}`,
    public_url: null,
    sync_endpoint: ENDPOINT_FALSO,
    api_key: apiKey,
    provision_status: "ready",
    subscription_status: "active",
    hero_media_type: "image",
    hero_image_url: null,
    hero_video_url: null,
    site_settings: { entry_mode: "cards" } as Record<string, any>,
    updated_at: carimbo(),
  };
}

let db: FakeMuseDb;
let site: SiteFalso;

async function api(
  caminho: string,
  c: { metodo?: string; corpo?: unknown; chave?: string; idem?: string } = {},
) {
  const headers: Record<string, string> = {};
  if (c.chave) headers.Authorization = `Bearer ${c.chave}`;
  if (c.idem) headers["Idempotency-Key"] = c.idem;
  let body: any;
  if (c.corpo !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(c.corpo);
  }
  const req = new Request(`${BASE}${PREFIXO_DA_API}${caminho}`, {
    method: c.metodo ?? (body !== undefined ? "POST" : "GET"),
    headers,
    body,
  });
  const res = await atenderMuse(req, { db: db as any, baseUrl: BASE });
  return { status: res.status, corpo: (await res.json()) as any, headers: res.headers };
}

async function novaChave(escopos: string[] = [...ESCOPOS]) {
  const { chave } = await emitirChave(db as any, "admin-teste", {
    nome: "Muse (teste)",
    escopos: escopos as any,
    todasAsLojas: false,
    incluirLojasCriadas: true,
    expiraEm: null,
    limitePorMinuto: 600,
    lojas: [PITUBA, BARRA],
  });
  return chave;
}

let n = 0;
const novaIdem = () => `layout-${++n}-${Math.random().toString(36).slice(2)}`;
const pituba = () => db.tables.pizzerias.find((p) => p.id === PITUBA)!;
const sitePituba = () => site.loja("loja-pituba").restaurant;
const putsDaLoja = () =>
  site.chamadas.filter((c) => c.metodo === "PUT" && c.caminho.endsWith("/restaurant"));
const definir = (chave: string, corpo: unknown, idem = novaIdem(), lojaId = PITUBA) =>
  api(`/stores/${lojaId}/layout`, { metodo: "PATCH", chave, idem, corpo });

beforeEach(() => {
  site = criarSiteFalso();
  vi.stubGlobal("fetch", site.fetch);
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  db = criarBancoMuse({
    pizzerias: [
      loja(PITUBA, "Pizzaria Sol - Pituba", "sol-pituba", "loja-pituba"),
      loja(BARRA, "Pizzaria Sol - Barra", "sol-barra", "loja-barra"),
      loja(ALHEIA, "Cantina de Outro Dono", "cantina-alheia", "loja-alheia"),
    ],
  });
  for (const [k, s] of [
    ["loja-pituba", "sol-pituba"],
    ["loja-barra", "sol-barra"],
    ["loja-alheia", "cantina-alheia"],
  ])
    novaLojaNoSite(site, k, s);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("leitura do layout", () => {
  it("loja sem configuração: configurado=false e os valores do padrão", async () => {
    const chave = await novaChave(["stores:read"]);
    const r = await api(`/stores/${PITUBA}`, { chave });
    expect(r.corpo.loja.layout).toEqual({
      configurado: false,
      valores: LAYOUT_PADRAO,
      rascunho_no_painel: false,
      publicacao: null,
      versao: pituba().updated_at,
    });
    const b = await api(`/stores?slug=sol-pituba`, { chave });
    expect(b.corpo.lojas[0].layout.configurado).toBe(false);
  });

  it("layout gravado pelo painel aparece, com o rascunho sinalizado", async () => {
    pituba().site_settings = {
      card_layout: { ...LAYOUT_PADRAO, colunas_celular: 2 },
      card_layout_rascunho: { ...LAYOUT_PADRAO, colunas_celular: 3 },
      card_layout_publicacao: { estado: "publicado", em: "x" },
    };
    const chave = await novaChave(["stores:read"]);
    const r = await api(`/stores/${PITUBA}`, { chave });
    expect(r.corpo.loja.layout).toMatchObject({
      configurado: true,
      valores: { colunas_celular: 2 },
      rascunho_no_painel: true,
      publicacao: "publicado",
    });
  });
});

describe("definirLayout", () => {
  it("dry_run mostra antes/depois e não grava nada", async () => {
    const chave = await novaChave();
    const antes = structuredClone(pituba());
    const r = await definir(chave, {
      layout: { colunas_celular: 2, densidade: "amplo" },
      dry_run: true,
    });
    expect(r.status).toBe(200);
    expect(r.corpo.estado).toBe("simulacao");
    expect(r.corpo.antes).toEqual({ configurado: false, valores: LAYOUT_PADRAO });
    expect(r.corpo.depois.valores).toMatchObject({ colunas_celular: 2, densidade: "amplo" });
    expect(r.corpo.diferencas).toEqual([
      { campo: "colunas_celular", antes: 1, depois: 2 },
      { campo: "densidade", antes: "normal", depois: "amplo" },
    ]);
    expect(pituba()).toEqual(antes);
    expect(putsDaLoja()).toHaveLength(0);
  });

  it("aplica, aparece no painel e no cardápio online (conferido), sem levar o rascunho ao site", async () => {
    pituba().site_settings = {
      entry_mode: "cards",
      card_layout_rascunho: { ...LAYOUT_PADRAO, colunas_celular: 4 },
    };
    const chave = await novaChave();
    const r = await definir(chave, { layout: { colunas_celular: 2, formato_foto: "quadrada" } });
    expect(r.status).toBe(200);
    expect(r.corpo.estado).toBe("publicado");
    expect(r.corpo.publicacao.layout_no_site).toEqual({ nivel: "completa", divergencias: [] });

    const esperado = { ...LAYOUT_PADRAO, colunas_celular: 2, formato_foto: "quadrada" };
    // painel
    expect(pituba().site_settings.card_layout).toEqual(esperado);
    expect(pituba().site_settings.card_layout_rascunho).toBeNull();
    expect(pituba().site_settings.card_layout_publicacao.estado).toBe("publicado");
    expect(pituba().site_settings.entry_mode).toBe("cards");
    // cardápio online
    expect(sitePituba().site_settings.card_layout).toEqual(esperado);
    expect(sitePituba().site_settings).not.toHaveProperty("card_layout_rascunho");
    expect(sitePituba().site_settings).not.toHaveProperty("card_layout_publicacao");
    expect(r.corpo.layout).toMatchObject({ configurado: true, publicacao: "publicado" });
    // outra unidade intacta
    expect(site.loja("loja-barra").restaurant.site_settings).toBeUndefined();
  });

  it("layout: null volta ao padrão (apaga também no site)", async () => {
    pituba().site_settings = { card_layout: { ...LAYOUT_PADRAO, colunas_celular: 3 } };
    const chave = await novaChave();
    const r = await definir(chave, { layout: null });
    expect(r.corpo.estado).toBe("publicado");
    expect(pituba().site_settings.card_layout).toBeNull();
    expect(sitePituba().site_settings.card_layout).toBeNull();
  });

  it("valores inválidos: 422 com erro por campo e nada gravado", async () => {
    const chave = await novaChave();
    const antes = structuredClone(pituba());
    const r = await definir(chave, {
      layout: { colunas_celular: 5, densidade: "amplo", cor: "azul", mostrar_descricao: "sim" },
      extra: 1,
    });
    expect(r.status).toBe(422);
    expect(r.corpo.erro.detalhes.map((d: any) => d.campo).sort()).toEqual(
      ["extra", "layout.colunas_celular", "layout.cor", "layout.mostrar_descricao"].sort(),
    );
    expect(pituba()).toEqual(antes);
    expect(putsDaLoja()).toHaveLength(0);

    const semCampo = await definir(chave, {});
    expect(semCampo.status).toBe(422);
  });

  it("mesma Idempotency-Key: resultado anterior, sem segunda gravação nem segundo envio", async () => {
    const chave = await novaChave();
    const idem = novaIdem();
    const corpo = { layout: { densidade: "compacto" } };
    const r1 = await definir(chave, corpo, idem);
    const versao = pituba().updated_at;
    const r2 = await definir(chave, corpo, idem);
    expect(r2.headers.get("Idempotent-Replayed")).toBe("true");
    expect(r2.corpo.operacao_id).toBe(r1.corpo.operacao_id);
    expect(pituba().updated_at).toBe(versao);
    expect(putsDaLoja()).toHaveLength(1);

    const r3 = await definir(chave, { layout: { densidade: "amplo" } }, idem);
    expect(r3.corpo.erro.codigo).toBe("idempotency_key_reutilizada");
    expect(pituba().site_settings.card_layout.densidade).toBe("compacto");
  });

  it("lojista mexeu na loja depois da leitura: 409, nada sobrescrito", async () => {
    const chave = await novaChave();
    const lida = pituba().updated_at;
    pituba().site_settings = { entry_mode: "direct" };
    pituba().updated_at = carimbo();
    const r = await definir(chave, { layout: { colunas_celular: 2 }, versao_esperada: lida });
    expect(r.status).toBe(409);
    expect(r.corpo.erro.codigo).toBe("conflito");
    expect(pituba().site_settings).toEqual({ entry_mode: "direct" });
    expect(putsDaLoja()).toHaveLength(0);
  });
});

describe("permissões e lojas", () => {
  it("chave sem 'Editar perfil comercial' é recusada", async () => {
    const chave = await novaChave(["stores:read", "menu:read", "menu:write", "menu:publish"]);
    const r = await definir(chave, { layout: { colunas_celular: 2 } });
    expect(r.status).toBe(403);
    expect(r.corpo.erro.codigo).toBe("sem_permissao");
    expect(pituba().site_settings.card_layout).toBeUndefined();
  });

  it("sem 'Publicar': grava no painel e NÃO envia ao site", async () => {
    const chave = await novaChave(["stores:read", "stores:write"]);
    const r = await definir(chave, { layout: { colunas_celular: 2 } });
    expect(r.corpo.estado).toBe("salvo_no_painel");
    expect(pituba().site_settings.card_layout.colunas_celular).toBe(2);
    expect(putsDaLoja()).toHaveLength(0);
  });

  it("loja não autorizada: 404 e nada gravado", async () => {
    const chave = await novaChave();
    const r = await definir(chave, { layout: { colunas_celular: 2 } }, novaIdem(), ALHEIA);
    expect(r.status).toBe(404);
    expect(
      db.tables.pizzerias.find((p) => p.id === ALHEIA)!.site_settings.card_layout,
    ).toBeUndefined();
  });

  it("chave revogada não muda nada", async () => {
    const chave = await novaChave();
    const r0 = await definir(chave, { layout: { colunas_celular: 2 } });
    expect(r0.status).toBe(200);
    for (const k of db.tables.integration_keys) k.status = "revoked";
    const r = await definir(chave, { layout: { colunas_celular: 3 } });
    expect(r.status).toBe(401);
    expect(pituba().site_settings.card_layout.colunas_celular).toBe(2);
  });
});

describe("site fora do ar e retomada", () => {
  it("grava no painel, fica pendente e /publish conclui (e fecha a marca de pendente)", async () => {
    const chave = await novaChave();
    site.fora = 5;
    const r = await definir(chave, { layout: { colunas_celular: 2 } });
    expect(r.corpo.estado).toBe("sincronizacao_pendente");
    expect(pituba().site_settings.card_layout.colunas_celular).toBe(2);
    expect(pituba().site_settings.card_layout_publicacao.estado).toBe("pendente");
    expect(sitePituba().site_settings).toBeUndefined();

    site.fora = 0;
    const p = await api(`/stores/${PITUBA}/publish`, { chave, idem: novaIdem(), corpo: {} });
    expect(p.corpo.estado).toBe("publicado");
    expect(p.corpo.publicacao.layout_no_site).toEqual({ nivel: "completa", divergencias: [] });
    expect(sitePituba().site_settings.card_layout.colunas_celular).toBe(2);
    expect(pituba().site_settings.card_layout_publicacao.estado).toBe("publicado");
  });
});

it("o contrato publica definirLayout e o campo layout, sem segredos", () => {
  const oa = OPENAPI_MUSE(BASE) as any;
  expect(oa.info.version).toBe("1.4.0");
  const texto = JSON.stringify(oa);
  expect(texto).toContain('"operationId":"definirLayout"');
  expect(oa.paths["/stores/{lojaId}/layout"].patch.operationId).toBe("definirLayout");
  expect(oa.components.schemas.Layout).toBeTruthy();
  // tudo que já existia continua lá
  for (const op of ["definirHero", "enviarMidiaDaCapa", "testarConexao", "alterarCardapio"])
    expect(texto).toContain(`"operationId":"${op}"`);
  expect(texto).not.toMatch(/fdk_live_[A-Za-z0-9]{6,}/);
});
