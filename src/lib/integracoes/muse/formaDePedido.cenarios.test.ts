/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Forma de pedido por nicho pela integração Muse — em ambiente ISOLADO:
 * banco em memória e SiteCreatorFly falso. Nenhuma loja real, nenhuma rede.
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
import { conferirFormaNoSite } from "./formaDePedido";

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
    site_settings: { entry_mode: "direct" },
    updated_at: carimbo(),
  };
}

function cardapio(lojaId: string, prefixo: string) {
  const id = (s: string) => `${prefixo}-${s}`;
  return {
    menu_categories: [
      // No site as categorias têm outro código (anotado em `external_id`).
      {
        id: id("pizzas"),
        pizzeria_id: lojaId,
        name: "Pizzas Salgadas",
        active: true,
        external_id: `site-${id("pizzas")}`,
      },
      {
        id: id("acai"),
        pizzeria_id: lojaId,
        name: "Açaí no copo",
        active: true,
        external_id: `site-${id("acai")}`,
      },
      { id: id("bebidas"), pizzeria_id: lojaId, name: "Bebidas", active: true },
    ],
    menu_products: [
      {
        id: id("calab"),
        pizzeria_id: lojaId,
        category_id: id("pizzas"),
        name: "Calabresa",
        price: 0,
        product_type: "flavor",
        active: true,
      },
      {
        id: id("mussa"),
        pizzeria_id: lojaId,
        category_id: id("pizzas"),
        name: "Muçarela",
        price: 0,
        product_type: "flavor",
        active: true,
      },
      {
        id: id("acai1"),
        pizzeria_id: lojaId,
        category_id: id("acai"),
        name: "Açaí 500 ml",
        price: 18,
        active: true,
      },
      {
        id: id("coca"),
        pizzeria_id: lojaId,
        category_id: id("bebidas"),
        name: "Coca-Cola 2L",
        price: 14,
        product_type: "beverage",
        active: true,
      },
    ],
    pizzeria_pizza_sizes: [
      {
        id: id("grande"),
        pizzeria_id: lojaId,
        name: "Grande",
        price: 55,
        max_flavors: 2,
        active: true,
      },
    ],
    menu_extras: [
      {
        id: id("cat"),
        pizzeria_id: lojaId,
        name: "Catupiry",
        extra_type: "borda",
        price: 10,
        active: true,
      },
    ],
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
const novaIdem = () => `forma-${++n}-${Math.random().toString(36).slice(2)}`;
const pituba = () => db.tables.pizzerias.find((p) => p.id === PITUBA)!;
const sitePituba = () => site.loja("loja-pituba").restaurant;
const putsDaLoja = () =>
  site.chamadas.filter((c) => c.metodo === "PUT" && c.caminho.endsWith("/restaurant"));
const patch = (chave: string, corpo: unknown, lojaId = PITUBA, idem = novaIdem()) =>
  api(`/stores/${lojaId}/order-flow`, { metodo: "PATCH", chave, idem, corpo });

beforeEach(() => {
  site = criarSiteFalso();
  vi.stubGlobal("fetch", site.fetch);
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const p = cardapio(PITUBA, "pit");
  const b = cardapio(BARRA, "bar");
  db = criarBancoMuse({
    pizzerias: [
      loja(PITUBA, "Pizzaria Sol - Pituba", "sol-pituba", "loja-pituba"),
      loja(BARRA, "Pizzaria Sol - Barra", "sol-barra", "loja-barra"),
      loja(ALHEIA, "Cantina de Outro Dono", "cantina-alheia", "loja-alheia"),
    ],
    menu_categories: [...p.menu_categories, ...b.menu_categories],
    menu_products: [...p.menu_products, ...b.menu_products],
    pizzeria_pizza_sizes: [...p.pizzeria_pizza_sizes, ...b.pizzeria_pizza_sizes],
    menu_extras: [...p.menu_extras, ...b.menu_extras],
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

// ---------------------------------------------------------------------------

describe("leitura", () => {
  it("consultarLoja mostra a forma de pedido; loja que nunca escolheu = genérico", async () => {
    const chave = await novaChave(["stores:read"]);
    const r = await api(`/stores/${PITUBA}`, { chave });
    expect(r.status).toBe(200);
    expect(r.corpo.loja.forma_de_pedido).toMatchObject({
      nicho: "generico",
      escolhido: false,
      categorias: {},
    });
    expect(JSON.stringify(r.corpo)).not.toContain("loja-pituba");
  });

  it("listarFormasDePedido traz os 12 modelos com as etapas", async () => {
    const chave = await novaChave(["stores:read"]);
    const r = await api(`/order-flow/models`, { chave });
    expect(r.status).toBe(200);
    expect(r.corpo.modelos).toHaveLength(12);
    const acai = r.corpo.modelos.find((m: any) => m.nicho === "acai");
    expect(acai.etapas.map((e: any) => e.id)).toContain("acompanhamentos");
  });
});

describe("trocar o nicho: simular, confirmar, aplicar", () => {
  it("dry_run mostra o impacto e não grava nada; aplicar exige o token da simulação", async () => {
    const chave = await novaChave();
    const antes = JSON.stringify(pituba().site_settings);
    const corpo = { nicho: "pizzaria", versao_esperada: pituba().updated_at };

    const sim = await patch(chave, { ...corpo, dry_run: true });
    expect(sim.status).toBe(200);
    expect(sim.corpo.estado).toBe("simulacao");
    expect(sim.corpo.impacto).toMatchObject({
      nicho_antes: "generico",
      nicho_depois: "pizzaria",
      produtos_removidos: 0,
      produtos_com_fluxo_proprio: 3, // 2 pizzas + 1 açaí (fluxo próprio do açaí)
      produtos_no_generico: 1,
    });
    const porCategoria = Object.fromEntries(
      sim.corpo.impacto.categorias.map((c: any) => [c.categoria_id, c.fluxo_depois]),
    );
    expect(porCategoria).toEqual({
      "pit-pizzas": "pizzaria",
      "pit-acai": "acai",
      "pit-bebidas": "generico",
    });
    expect(sim.corpo.confirmacao.token).toBeTruthy();
    expect(JSON.stringify(pituba().site_settings)).toBe(antes);
    expect(putsDaLoja()).toHaveLength(0);

    // Sem token: recusado, nada gravado.
    const semToken = await patch(chave, corpo);
    expect(semToken.status).toBe(409);
    expect(semToken.corpo.erro.codigo).toBe("confirmacao_necessaria");
    expect(JSON.stringify(pituba().site_settings)).toBe(antes);

    // Token de outro pedido não serve.
    const outro = await patch(chave, { nicho: "acai", confirmacao: sim.corpo.confirmacao.token });
    expect(outro.status).toBe(409);

    const r = await patch(chave, { ...corpo, confirmacao: sim.corpo.confirmacao.token });
    expect(r.status).toBe(200);
    expect(r.corpo.estado).toBe("publicado");
    expect(r.corpo.publicacao.forma_no_site).toEqual({ nivel: "completa", divergencias: [] });

    // Painel: a forma gravada, sem mexer nas outras configurações.
    const ss = pituba().site_settings;
    expect(ss.entry_mode).toBe("direct");
    expect(ss.order_flow).toMatchObject({
      nicho: "pizzaria",
      origem: "integracao",
      categorias: { "pit-pizzas": "pizzaria", "pit-acai": "acai" },
    });
    // Nenhum produto apagado ou alterado.
    expect(db.tables.menu_products.filter((p) => p.pizzeria_id === PITUBA)).toHaveLength(4);
    // Site recebeu a mesma forma pela ficha da loja.
    expect(sitePituba().site_settings.order_flow.nicho).toBe("pizzaria");
    // ...com os códigos de categoria DO SITE, não os do painel.
    expect(sitePituba().site_settings.order_flow.categorias).toEqual({
      "site-pit-pizzas": "pizzaria",
      "site-pit-acai": "acai",
    });
    // A outra loja não mudou.
    expect(
      db.tables.pizzerias.find((p) => p.id === BARRA)!.site_settings.order_flow,
    ).toBeUndefined();

    const c = await api(`/stores/${PITUBA}`, { chave });
    expect(c.corpo.loja.forma_de_pedido).toMatchObject({ nicho: "pizzaria", escolhido: true });
  });

  it("categorias indicadas na chamada ganham da sugestão; layout sugerido só se pedido", async () => {
    const chave = await novaChave();
    const corpo = {
      nicho: "pizzaria",
      categorias: { "pit-acai": "generico" },
      usar_layout_sugerido: true,
    };
    const sim = await patch(chave, { ...corpo, dry_run: true });
    expect(sim.corpo.diferencas.map((d: any) => d.campo)).toContain("site_settings.menu_layout");
    const r = await patch(chave, { ...corpo, confirmacao: sim.corpo.confirmacao.token });
    expect(r.corpo.estado).toBe("publicado");
    expect(pituba().site_settings.order_flow.categorias).toEqual({ "pit-pizzas": "pizzaria" });
    expect(pituba().site_settings.menu_layout).toBe("pizza");
  });

  it("voltar ao genérico apaga a escolha no painel e no site", async () => {
    const chave = await novaChave();
    let sim = await patch(chave, { nicho: "acai", dry_run: true });
    await patch(chave, { nicho: "acai", confirmacao: sim.corpo.confirmacao.token });
    expect(pituba().site_settings.order_flow.nicho).toBe("acai");

    sim = await patch(chave, { nicho: "generico", dry_run: true });
    expect(sim.corpo.impacto.nicho_depois).toBe("generico");
    const r = await patch(chave, { nicho: "generico", confirmacao: sim.corpo.confirmacao.token });
    expect(r.corpo.estado).toBe("publicado");
    expect(pituba().site_settings.order_flow).toBeNull();
    expect(sitePituba().site_settings.order_flow).toBeNull();
    expect(r.corpo.forma_de_pedido.escolhido).toBe(false);
  });

  it("só ajustar regras (sem trocar o nicho) não exige token", async () => {
    const chave = await novaChave();
    const sim = await patch(chave, { nicho: "pizzaria", dry_run: true });
    await patch(chave, { nicho: "pizzaria", confirmacao: sim.corpo.confirmacao.token });
    const r = await patch(chave, {
      nicho: "pizzaria",
      regras: { regra_preco_sabores: "media_ponderada", max_fracoes: 3 },
    });
    expect(r.status).toBe(200);
    expect(r.corpo.estado).toBe("publicado");
    expect(pituba().site_settings.order_flow.regras).toMatchObject({
      regra_preco_sabores: "media_ponderada",
      max_fracoes: 3,
    });
    const igual = await patch(chave, {
      nicho: "pizzaria",
      regras: { regra_preco_sabores: "media_ponderada", max_fracoes: 3 },
    });
    expect(igual.corpo.estado).toBe("sem_alteracoes");
  });
});

describe("validação, versão, permissões", () => {
  it("erros por campo e nada gravado", async () => {
    const chave = await novaChave();
    const antes = JSON.stringify(pituba().site_settings);
    let r = await patch(chave, { nicho: "padaria-espacial", extra: 1 });
    expect(r.status).toBe(422);
    expect(r.corpo.erro.detalhes.map((d: any) => d.campo).sort()).toEqual(["extra", "nicho"]);

    r = await patch(chave, { nicho: "pizzaria", categorias: { "bar-pizzas": "pizzaria" } });
    expect(r.corpo.erro.detalhes[0]).toMatchObject({
      campo: "categorias.bar-pizzas",
      codigo: "categoria_inexistente",
    });

    r = await patch(chave, {
      nicho: "acai",
      ajustes: { acai: { acompanhamentos: { min: 4, max: 2 } } },
      regras: { max_fracoes: 9 },
    });
    expect(r.status).toBe(422);
    expect(r.corpo.erro.detalhes.map((d: any) => d.campo)).toEqual(
      expect.arrayContaining(["ajustes.acai.acompanhamentos.min", "regras.max_fracoes"]),
    );

    r = await patch(chave, {
      nicho: "farmacia",
      ajustes: { farmacia: { receita: { obrigatoria: true } } },
    });
    expect(r.status).toBe(422);
    expect(JSON.stringify(pituba().site_settings)).toBe(antes);
    expect(putsDaLoja()).toHaveLength(0);
  });

  it("versão desatualizada: 409, nada sobrescrito", async () => {
    const chave = await novaChave();
    const lida = pituba().updated_at;
    pituba().updated_at = carimbo();
    const r = await patch(chave, { nicho: "acai", versao_esperada: lida, dry_run: true });
    expect(r.status).toBe(409);
    expect(pituba().site_settings.order_flow).toBeUndefined();
  });

  it("loja mudou entre a simulação e a confirmação: o token não vale mais", async () => {
    const chave = await novaChave();
    const sim = await patch(chave, { nicho: "acai", dry_run: true });
    pituba().name = "Editado no painel";
    pituba().updated_at = carimbo();
    const r = await patch(chave, { nicho: "acai", confirmacao: sim.corpo.confirmacao.token });
    expect(r.status).toBe(409);
    expect(r.corpo.erro.codigo).toBe("confirmacao_necessaria");
  });

  it("sem 'Editar perfil comercial': 403; sem 'Publicar': grava só no painel", async () => {
    const leitura = await novaChave(["stores:read", "menu:read", "menu:write", "menu:publish"]);
    expect((await patch(leitura, { nicho: "acai", dry_run: true })).status).toBe(403);

    const semPublicar = await novaChave(["stores:read", "stores:write"]);
    const sim = await patch(semPublicar, { nicho: "acai", dry_run: true });
    const r = await patch(semPublicar, { nicho: "acai", confirmacao: sim.corpo.confirmacao.token });
    expect(r.corpo.estado).toBe("salvo_no_painel");
    expect(pituba().site_settings.order_flow.nicho).toBe("acai");
    expect(putsDaLoja()).toHaveLength(0);
  });

  it("loja não autorizada: 404", async () => {
    const chave = await novaChave();
    const r = await patch(chave, { nicho: "acai", dry_run: true }, ALHEIA);
    expect(r.status).toBe(404);
  });

  it("Idempotency-Key: repetir devolve o mesmo resultado sem gravar de novo", async () => {
    const chave = await novaChave();
    const sim = await patch(chave, { nicho: "acai", dry_run: true });
    const idem = novaIdem();
    const corpo = { nicho: "acai", confirmacao: sim.corpo.confirmacao.token };
    const r1 = await patch(chave, corpo, PITUBA, idem);
    const versao = pituba().updated_at;
    const r2 = await patch(chave, corpo, PITUBA, idem);
    expect(r2.headers.get("Idempotent-Replayed")).toBe("true");
    expect(r2.corpo.estado).toBe(r1.corpo.estado);
    expect(pituba().updated_at).toBe(versao);
    expect(putsDaLoja()).toHaveLength(1);
  });

  it("site fora do ar: fica pendente e retoma pelo /publish", async () => {
    const chave = await novaChave();
    const sim = await patch(chave, { nicho: "acai", dry_run: true });
    site.fora = 5;
    const r = await patch(chave, { nicho: "acai", confirmacao: sim.corpo.confirmacao.token });
    expect(r.corpo.estado).toBe("sincronizacao_pendente");
    expect(pituba().site_settings.order_flow.nicho).toBe("acai");
    site.fora = 0;
    const pub = await api(`/stores/${PITUBA}/publish`, { chave, idem: novaIdem(), corpo: {} });
    expect(pub.status).toBe(200);
    expect(sitePituba().site_settings.order_flow.nicho).toBe("acai");
  });
});

describe("conferência no site e contrato", () => {
  it("aponta divergência quando o site guardou outro nicho", () => {
    const painel = { site_settings: { order_flow: { nicho: "acai", categorias: {} } } };
    expect(
      conferirFormaNoSite(painel, { site_settings: { order_flow: { nicho: "pizzaria" } } })
        .divergencias,
    ).toHaveLength(1);
    expect(conferirFormaNoSite(painel, {}).nivel).toBe("indisponivel");
  });

  it("OpenAPI documenta as novas operações (versão menor)", () => {
    const oa: any = OPENAPI_MUSE(BASE);
    expect(oa.info.version).toBe("1.3.0");
    const texto = JSON.stringify(oa);
    expect(texto).toContain("definirFormaDePedido");
    expect(texto).toContain("listarFormasDePedido");
    expect(texto).toContain("forma_de_pedido");
  });
});
