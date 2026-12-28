/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Cenários de ponta a ponta da integração Muse — em ambiente ISOLADO:
 * banco em memória (src/test/fakeMuseDb.ts) e SiteCreatorFly falso
 * (src/test/fakeSiteCreatorFly.ts). Nenhum cliente real, nenhuma rede real.
 *
 * Cobre os três pedidos do dono (demonstração, conversão em conta e a
 * alteração na unidade Pituba) e os casos de defesa: chave revogada, outra
 * loja, repetição após timeout, preço ilegível, alteração simultânea, falha
 * parcial do site e retomada.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { criarBancoMuse, carimbo, type FakeMuseDb } from "@/test/fakeMuseDb";
import {
  criarSiteFalso,
  ENDPOINT_FALSO,
  novaLojaNoSite,
  type SiteFalso,
} from "@/test/fakeSiteCreatorFly";
import { atenderMuse, PREFIXO_DA_API, ROTAS_DA_API } from "./api.server";
import {
  emitirChave,
  mudarSituacao,
  trocarChave,
  diagnosticoDaChave,
  listarChaves,
} from "./admin.server";
import { OPENAPI_MUSE } from "./openapi";
import {
  concluirConvite,
  lerConvitePublico,
  lerPreviaPublica,
  validarConviteParaCadastro,
} from "./demonstracoes.server";
import { ESCOPOS } from "./escopos";

const BASE = "https://flydelivery.app";
const PITUBA = "11111111-1111-4111-8111-111111111111";
const BARRA = "22222222-2222-4222-8222-222222222222";
const ALHEIA = "33333333-3333-4333-8333-333333333333";

function loja(
  id: string,
  nome: string,
  slug: string,
  apiKey: string,
  extra: Record<string, unknown> = {},
) {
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
    city: "Salvador",
    updated_at: carimbo(),
    ...extra,
  };
}

/** Uma unidade com Pizzas (Média/Grande), Calabresa e Coca-Cola 2 L, já publicada no site. */
function semear(db: FakeMuseDb, site: SiteFalso, lojaId: string, apiKey: string, slug: string) {
  const remoto = novaLojaNoSite(site, apiKey, slug);
  const rc = `rc-${slug}`;
  remoto.categories.push({ id: rc, name: "Pizzas", is_active: true });
  remoto.categories.push({ id: `rcb-${slug}`, name: "Bebidas", is_active: true });
  remoto.items.push({
    id: `rp-${slug}`,
    category_id: rc,
    name: "Calabresa",
    price: 44.9,
    is_active: true,
  });
  remoto.beverages.push({ id: `rb-${slug}`, name: "Coca-Cola 2 L", price: 14, is_active: true });
  remoto.sizes.push({ id: `rsm-${slug}`, name: "Média", price: 44.9, is_active: true });
  remoto.sizes.push({ id: `rsg-${slug}`, name: "Grande", price: 54.9, is_active: true });

  const t = db.tables;
  const cat = `cat-${slug}`;
  (t.menu_categories ??= []).push(
    {
      id: cat,
      pizzeria_id: lojaId,
      name: "Pizzas",
      is_pizza: true,
      active: true,
      order_index: 0,
      external_id: rc,
      updated_at: carimbo(),
    },
    {
      id: `catb-${slug}`,
      pizzeria_id: lojaId,
      name: "Bebidas",
      is_pizza: false,
      active: true,
      order_index: 1,
      external_id: `rcb-${slug}`,
      updated_at: carimbo(),
    },
  );
  (t.pizzeria_pizza_sizes ??= []).push(
    {
      id: `tm-${slug}`,
      pizzeria_id: lojaId,
      name: "Média",
      price: 44.9,
      active: true,
      sort_order: 0,
      external_id: `rsm-${slug}`,
      updated_at: carimbo(),
    },
    {
      id: `tg-${slug}`,
      pizzeria_id: lojaId,
      name: "Grande",
      price: 54.9,
      active: true,
      sort_order: 1,
      external_id: `rsg-${slug}`,
      updated_at: carimbo(),
    },
  );
  (t.menu_products ??= []).push(
    {
      id: `calabresa-${slug}`,
      pizzeria_id: lojaId,
      category_id: cat,
      name: "Calabresa",
      price: 44.9,
      pizza_size_prices_cents: { media: 4490, grande: 5490 },
      active: true,
      available: true,
      product_type: "food",
      external_id: `rp-${slug}`,
      updated_at: carimbo(),
    },
    {
      id: `coca-${slug}`,
      pizzeria_id: lojaId,
      category_id: `catb-${slug}`,
      name: "Coca-Cola 2 L",
      price: 14,
      active: true,
      available: true,
      product_type: "beverage",
      external_id: `rb-${slug}`,
      updated_at: carimbo(),
    },
  );
}

type Chamada = {
  metodo?: string;
  corpo?: unknown;
  chave?: string | null;
  idem?: string | null;
  headers?: Record<string, string>;
};

let db: FakeMuseDb;
let site: SiteFalso;

async function api(caminho: string, c: Chamada = {}) {
  const headers: Record<string, string> = { ...(c.headers ?? {}) };
  if (c.chave) headers.Authorization = `Bearer ${c.chave}`;
  if (c.idem) headers["Idempotency-Key"] = c.idem;
  if (c.corpo !== undefined) headers["Content-Type"] = "application/json";
  const req = new Request(`${BASE}${PREFIXO_DA_API}${caminho}`, {
    method: c.metodo ?? (c.corpo !== undefined ? "POST" : "GET"),
    headers,
    body: c.corpo !== undefined ? JSON.stringify(c.corpo) : undefined,
  });
  const res = await atenderMuse(req, { db: db as any, baseUrl: BASE });
  const corpo = await res.json();
  return { status: res.status, corpo, headers: res.headers };
}

async function novaChave(cfg: Partial<Parameters<typeof emitirChave>[2]> = {}) {
  return emitirChave(db as any, "admin-teste", {
    nome: "Muse (teste)",
    escopos: [...ESCOPOS],
    todasAsLojas: false,
    incluirLojasCriadas: true,
    expiraEm: null,
    limitePorMinuto: 600,
    lojas: [PITUBA, BARRA],
    ...cfg,
  });
}

let idem = 0;
const novaIdem = () => `teste-${++idem}-${Math.random().toString(36).slice(2)}`;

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
  semear(db, site, PITUBA, "loja-pituba", "sol-pituba");
  semear(db, site, BARRA, "loja-barra", "sol-barra");
  semear(db, site, ALHEIA, "loja-alheia", "cantina-alheia");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const produto = (id: string) => db.tables.menu_products.find((p) => p.id === id)!;

// ---------------------------------------------------------------------------

describe("teste de conexão (sem escrita)", () => {
  it("responde com permissões e lojas e não grava nada de negócio", async () => {
    const { chave } = await novaChave();
    const antes = JSON.stringify(db.tables.menu_products);
    const r = await api("/ping", { chave });
    expect(r.status).toBe(200);
    expect(r.corpo.ok).toBe(true);
    expect(r.corpo.lojas).toEqual({ todas: false, quantidade: 2 });
    expect(JSON.stringify(r.corpo)).not.toContain(chave);
    expect(JSON.stringify(db.tables.menu_products)).toBe(antes);
    expect(db.tables.integration_operations ?? []).toHaveLength(0);
  });

  it("sem chave, com chave inventada ou chave na URL: recusa", async () => {
    expect((await api("/ping")).status).toBe(401);
    expect(
      (await api("/ping", { chave: "fdk_live_abcdefabcdef_" + "x".repeat(43) })).corpo.erro.codigo,
    ).toBe("chave_invalida");
    const { chave } = await novaChave();
    const r = await api(`/ping?api_key=${encodeURIComponent(chave)}`, { chave });
    expect(r.status).toBe(400);
    expect(r.corpo.erro.codigo).toBe("credencial_na_url");
  });

  it("o banco guarda só o resumo da chave, nunca a chave", async () => {
    const { chave } = await novaChave();
    const guardado = JSON.stringify(db.tables.integration_keys);
    expect(guardado).not.toContain(chave);
    // 32 bytes em base64url = 43 caracteres. Cortar por "_" não serve: o
    // próprio segredo pode ter "_" e sobrar uma letra só.
    expect(guardado).not.toContain(chave.slice(-43));
    const lista = await listarChaves(db as any);
    expect(JSON.stringify(lista)).not.toContain("key_hash");
  });
});

describe("chave revogada, suspensa, trocada", () => {
  it("revogada → 401; suspensa → 403; reativada volta; trocada: a antiga para na hora", async () => {
    const { id, chave } = await novaChave();
    await mudarSituacao(db as any, "admin", id, "suspender");
    expect((await api("/ping", { chave })).corpo.erro.codigo).toBe("chave_suspensa");
    await mudarSituacao(db as any, "admin", id, "reativar");
    expect((await api("/ping", { chave })).status).toBe(200);

    const nova = await trocarChave(db as any, "admin", id);
    expect((await api("/ping", { chave })).corpo.erro.codigo).toBe("chave_revogada");
    const r = await api("/ping", { chave: nova.chave });
    expect(r.status).toBe(200);
    expect(r.corpo.lojas.quantidade).toBe(2); // lojas e permissões foram junto

    await mudarSituacao(db as any, "admin", nova.id, "revogar");
    const rev = await api(`/stores/${PITUBA}/catalog`, { chave: nova.chave });
    expect(rev.status).toBe(401);
    expect(rev.corpo.erro.codigo).toBe("chave_revogada");
  });

  it("revogada não volta a valer", async () => {
    const { id } = await novaChave();
    await mudarSituacao(db as any, "admin", id, "revogar");
    await expect(mudarSituacao(db as any, "admin", id, "reativar")).rejects.toThrow();
  });

  it("limite por minuto devolve 429", async () => {
    const { chave } = await novaChave({ limitePorMinuto: 2 });
    expect((await api("/ping", { chave })).status).toBe(200);
    expect((await api("/ping", { chave })).status).toBe(200);
    const r = await api("/ping", { chave });
    expect(r.status).toBe(429);
    expect(r.corpo.erro.codigo).toBe("limite_excedido");
  });

  it("permissão faltando → 403 com o nome da permissão", async () => {
    const { chave } = await novaChave({ escopos: ["stores:read", "menu:read"] });
    const r = await api(`/stores/${PITUBA}/catalog/changes`, {
      chave,
      idem: novaIdem(),
      corpo: { alteracoes: [{ acao: "pausar", alvo: { nome: "Coca-Cola 2 L" } }] },
    });
    expect(r.status).toBe(403);
    expect(r.corpo.erro.codigo).toBe("sem_permissao");
  });
});

describe("pedido 3 — “Na unidade Pituba, altere só a Calabresa grande para R$ 49,90 e pause a Coca-Cola de 2 L”", () => {
  const pedido = {
    alteracoes: [
      {
        acao: "alterar_preco",
        alvo: { nome: "Calabresa" },
        tamanho: "Grande",
        preco_texto: "R$ 49,90",
      },
      { acao: "pausar", alvo: { nome: "Coca-Cola 2 L" } },
    ],
  };

  it("“Pizzaria Sol” tem duas unidades: devolve as opções e não grava", async () => {
    const { chave } = await novaChave();
    const amb = await api("/stores?busca=Pizzaria%20Sol", { chave });
    expect(amb.corpo.ambiguo).toBe(true);
    expect(amb.corpo.lojas.map((l: any) => l.id).sort()).toEqual([PITUBA, BARRA].sort());
    const uma = await api("/stores?busca=pituba", { chave });
    expect(uma.corpo.ambiguo).toBe(false);
    expect(uma.corpo.lojas).toHaveLength(1);
    expect(uma.corpo.lojas[0].id).toBe(PITUBA);
    expect(uma.corpo.lojas[0].link_do_cardapio).toBe("https://cardapio.flydelivery.app/sol-pituba");
    expect(JSON.stringify(uma.corpo)).not.toContain("loja-pituba"); // api_key da loja nunca sai
  });

  it("simulação mostra o antes/depois e não grava", async () => {
    const { chave } = await novaChave();
    const antes = JSON.stringify(db.tables.menu_products);
    const r = await api(`/stores/${PITUBA}/catalog/changes`, {
      chave,
      idem: novaIdem(),
      corpo: { ...pedido, dry_run: true },
    });
    expect(r.status).toBe(200);
    expect(r.corpo.estado).toBe("simulacao");
    expect(r.corpo.gravou).toBe(false);
    const [preco, pausa] = r.corpo.resultados;
    expect(preco.status).toBe("ok");
    expect(preco.diferencas).toEqual([
      { campo: "preco_centavos[Grande]", antes: "R$ 54,90", depois: "R$ 49,90" },
    ]);
    expect(pausa.status).toBe("ok");
    expect(JSON.stringify(db.tables.menu_products)).toBe(antes);
    expect(site.chamadas.filter((c) => c.metodo !== "GET")).toHaveLength(0);
  });

  it("aplica, publica, confere no site e não toca na Barra nem na Média", async () => {
    const { chave } = await novaChave();
    const barraAntes = JSON.stringify(
      db.tables.menu_products.filter((p) => p.pizzeria_id === BARRA),
    );
    const remotoBarraAntes = JSON.stringify(site.loja("loja-barra"));

    const r = await api(`/stores/${PITUBA}/catalog/changes`, {
      chave,
      idem: novaIdem(),
      corpo: pedido,
    });
    expect(r.status).toBe(200);
    expect(r.corpo.ok).toBe(true);
    expect(r.corpo.gravou).toBe(true);
    expect(r.corpo.estado).toBe("publicado");
    expect(r.corpo.link_do_cardapio).toBe("https://cardapio.flydelivery.app/sol-pituba");

    // Painel: só a Grande mudou; Média e preço-base preservados; Coca pausada (não arquivada).
    const calabresa = produto("calabresa-sol-pituba");
    expect(calabresa.pizza_size_prices_cents).toEqual({ media: 4490, grande: 4990 });
    expect(calabresa.price).toBe(44.9);
    expect(produto("coca-sol-pituba").available).toBe(false);
    expect(produto("coca-sol-pituba").active).toBe(true);

    // Outra unidade intacta, no painel e no site.
    expect(JSON.stringify(db.tables.menu_products.filter((p) => p.pizzeria_id === BARRA))).toBe(
      barraAntes,
    );
    expect(JSON.stringify(site.loja("loja-barra"))).toBe(remotoBarraAntes);

    // Site da Pituba: Coca fora do ar; nenhum item duplicado.
    const remoto = site.loja("loja-pituba");
    expect(remoto.beverages.find((b) => b.id === "rb-sol-pituba")!.is_active).toBe(false);
    expect(remoto.items).toHaveLength(1);
    expect(remoto.beverages).toHaveLength(1);

    // Painel e API mostram o mesmo valor ao ler de novo.
    const cat = await api(`/stores/${PITUBA}/catalog`, { chave });
    const cal = cat.corpo.produtos.find((p: any) => p.nome === "Calabresa");
    expect(JSON.stringify(cal)).toContain("4990");
    expect(cat.corpo.bebidas.find((b: any) => b.nome === "Coca-Cola 2 L").disponivel).toBe(false);
  });

  it("sem dizer o tamanho de um item com tamanhos: não adivinha", async () => {
    const { chave } = await novaChave();
    const r = await api(`/stores/${PITUBA}/catalog/changes`, {
      chave,
      idem: novaIdem(),
      corpo: {
        alteracoes: [
          {
            acao: "alterar_preco",
            alvo: { nome: "Calabresa" },
            tamanho: "Gigante",
            preco_centavos: 4990,
          },
        ],
      },
    });
    expect(r.status).toBe(422);
    expect(r.corpo.gravou).toBe(false);
    expect(produto("calabresa-sol-pituba").pizza_size_prices_cents).toEqual({
      media: 4490,
      grande: 5490,
    });
  });
});

describe("isolamento entre lojas", () => {
  it("loja não autorizada responde 404, igual a inexistente", async () => {
    const { chave } = await novaChave();
    const r = await api(`/stores/${ALHEIA}/catalog`, { chave });
    expect(r.status).toBe(404);
    expect(r.corpo.erro.codigo).toBe("loja_nao_encontrada");
    const busca = await api("/stores?busca=cantina", { chave });
    expect(busca.corpo.lojas).toHaveLength(0);
  });

  it("id de item de outra loja não acha nada, e nada da outra loja muda", async () => {
    const { chave } = await novaChave();
    const alheiaAntes = JSON.stringify(
      db.tables.menu_products.filter((p) => p.pizzeria_id === ALHEIA),
    );
    const r = await api(`/stores/${PITUBA}/catalog/changes`, {
      chave,
      idem: novaIdem(),
      corpo: { alteracoes: [{ acao: "pausar", alvo: { id: "coca-cantina-alheia" } }] },
    });
    expect(r.status).toBe(422);
    expect(r.corpo.resultados[0].status).toBe("erro");
    expect(JSON.stringify(db.tables.menu_products.filter((p) => p.pizzeria_id === ALHEIA))).toBe(
      alheiaAntes,
    );
  });

  it("corpo citando outra loja é recusado", async () => {
    const { chave } = await novaChave();
    const r = await api(`/stores/${PITUBA}/catalog/changes`, {
      chave,
      idem: novaIdem(),
      corpo: { loja_id: BARRA, alteracoes: [{ acao: "pausar", alvo: { nome: "Coca-Cola 2 L" } }] },
    });
    expect(r.status).toBe(400);
    expect(r.corpo.erro.codigo).toBe("lojas_misturadas");
  });

  it("com “todas as lojas” habilitado expressamente, alcança qualquer loja", async () => {
    const { chave } = await novaChave({ todasAsLojas: true, lojas: [] });
    expect((await api(`/stores/${ALHEIA}/catalog`, { chave })).status).toBe(200);
  });

  it("consulta de operação de outra chave: 404", async () => {
    const a = await novaChave();
    const b = await novaChave();
    const r = await api(`/stores/${PITUBA}/catalog/changes`, {
      chave: a.chave,
      idem: novaIdem(),
      corpo: { alteracoes: [{ acao: "pausar", alvo: { nome: "Coca-Cola 2 L" } }] },
    });
    const opId = r.corpo.operacao_id;
    expect((await api(`/operations/${opId}`, { chave: a.chave })).status).toBe(200);
    expect((await api(`/operations/${opId}`, { chave: b.chave })).status).toBe(404);
  });
});

describe("repetição do mesmo pedido (timeout do lado do Muse)", () => {
  it("mesma Idempotency-Key devolve o resultado anterior sem gravar de novo", async () => {
    const { chave } = await novaChave();
    const key = novaIdem();
    const corpo = {
      alteracoes: [
        {
          acao: "criar",
          tipo: "produto",
          categoria: { nome: "Pizzas" },
          item: {
            ref: "portuguesa",
            nome: "Portuguesa",
            precos_por_tamanho_centavos: { Média: 4690, Grande: 5690 },
          },
        },
      ],
    };
    const r1 = await api(`/stores/${PITUBA}/catalog/changes`, { chave, idem: key, corpo });
    expect(r1.status).toBe(200);
    const r2 = await api(`/stores/${PITUBA}/catalog/changes`, { chave, idem: key, corpo });
    expect(r2.status).toBe(200);
    expect(r2.headers.get("Idempotent-Replayed")).toBe("true");
    expect(r2.corpo.operacao_id).toBe(r1.corpo.operacao_id);
    expect(db.tables.menu_products.filter((p) => p.name === "Portuguesa")).toHaveLength(1);
    expect(site.loja("loja-pituba").items.filter((p) => p.name === "Portuguesa")).toHaveLength(1);
  });

  it("mesma chave com conteúdo diferente é recusada", async () => {
    const { chave } = await novaChave();
    const key = novaIdem();
    await api(`/stores/${PITUBA}/catalog/changes`, {
      chave,
      idem: key,
      corpo: { alteracoes: [{ acao: "pausar", alvo: { nome: "Coca-Cola 2 L" } }] },
    });
    const r = await api(`/stores/${PITUBA}/catalog/changes`, {
      chave,
      idem: key,
      corpo: { alteracoes: [{ acao: "reativar", alvo: { nome: "Coca-Cola 2 L" } }] },
    });
    expect(r.status).toBe(422);
    expect(r.corpo.erro.codigo).toBe("idempotency_key_reutilizada");
    expect(produto("coca-sol-pituba").available).toBe(false);
  });

  it("escrita sem Idempotency-Key é recusada", async () => {
    const { chave } = await novaChave();
    const r = await api(`/stores/${PITUBA}/catalog/changes`, {
      chave,
      corpo: { alteracoes: [{ acao: "pausar", alvo: { nome: "Coca-Cola 2 L" } }] },
    });
    expect(r.status).toBe(400);
    expect(r.corpo.erro.codigo).toBe("idempotency_key_ausente");
  });

  it("importar o mesmo cardápio duas vezes (chaves diferentes) não duplica", async () => {
    const { chave } = await novaChave();
    const cardapio = {
      categorias: [
        {
          ref: "lanches",
          nome: "Lanches",
          itens: [{ ref: "x-burger", nome: "X-Burger", preco_texto: "R$ 24,90" }],
        },
      ],
    };
    const r1 = await api(`/stores/${PITUBA}/catalog/import`, {
      chave,
      idem: novaIdem(),
      corpo: { cardapio },
    });
    expect(r1.status).toBe(200);
    const r2 = await api(`/stores/${PITUBA}/catalog/import`, {
      chave,
      idem: novaIdem(),
      corpo: { cardapio },
    });
    expect(r2.status).toBe(200);
    expect(r2.corpo.estado).toBe("sem_alteracoes");
    expect(db.tables.menu_products.filter((p) => p.name === "X-Burger")).toHaveLength(1);
    expect(
      db.tables.menu_categories.filter((c) => c.name === "Lanches" && c.pizzeria_id === PITUBA),
    ).toHaveLength(1);
    expect(site.loja("loja-pituba").items.filter((p) => p.name === "X-Burger")).toHaveLength(1);
    expect(site.loja("loja-pituba").items.find((p) => p.name === "X-Burger")!.price).toBe(24.9);
  });
});

describe("preço ilegível e erros por item", () => {
  it("não vira zero: a importação inteira para e diz qual linha", async () => {
    const { chave } = await novaChave();
    const r = await api(`/stores/${PITUBA}/catalog/import`, {
      chave,
      idem: novaIdem(),
      corpo: {
        cardapio: {
          categorias: [
            {
              nome: "Lanches",
              itens: [
                { nome: "X-Salada", preco_texto: "R$ 22,90" },
                { nome: "X-Tudo", preco_ilegivel: true },
                { nome: "Misto", preco_texto: "2?,90" },
              ],
            },
          ],
        },
      },
    });
    expect(r.status).toBe(422);
    expect(r.corpo.gravou).toBe(false);
    const codigos = r.corpo.erros.map((e: any) => e.codigo);
    expect(codigos).toContain("preco_ilegivel");
    expect(r.corpo.erros.length).toBe(2);
    expect(db.tables.menu_products.some((p) => p.name === "X-Salada" || p.name === "X-Tudo")).toBe(
      false,
    );
  });

  it("com aplicar_parcial grava só o que está certo e lista o que ficou de fora", async () => {
    const { chave } = await novaChave();
    const r = await api(`/stores/${PITUBA}/catalog/import`, {
      chave,
      idem: novaIdem(),
      corpo: {
        aplicar_parcial: true,
        cardapio: {
          categorias: [
            {
              nome: "Lanches",
              itens: [
                { nome: "X-Salada", preco_texto: "R$ 22,90" },
                { nome: "X-Tudo", preco_ilegivel: true },
              ],
            },
          ],
        },
      },
    });
    expect(r.status).toBe(200);
    expect(r.corpo.ok).toBe(false);
    expect(r.corpo.erros).toHaveLength(1);
    expect(db.tables.menu_products.find((p) => p.name === "X-Salada")!.price).toBe(22.9);
    expect(db.tables.menu_products.some((p) => p.name === "X-Tudo")).toBe(false);
  });

  it("campo desconhecido é erro, não é ignorado", async () => {
    const { chave } = await novaChave();
    const r = await api(`/stores/${PITUBA}/catalog/import`, {
      chave,
      idem: novaIdem(),
      corpo: {
        cardapio: {
          categorias: [
            { nome: "Lanches", itens: [{ nome: "X", preco_centavos: 1000, valor: 10 }] },
          ],
        },
      },
    });
    expect(r.status).toBe(422);
  });
});

describe("alteração simultânea do lojista", () => {
  it("versão esperada diferente: conflito, nada sobrescrito", async () => {
    const { chave } = await novaChave();
    const cat = await api(`/stores/${PITUBA}/catalog`, { chave });
    const versao = cat.corpo.bebidas.find((b: any) => b.nome === "Coca-Cola 2 L").versao;

    // O lojista muda o preço no painel depois da leitura do Muse.
    const coca = produto("coca-sol-pituba");
    coca.price = 15;
    coca.updated_at = carimbo();

    const r = await api(`/stores/${PITUBA}/catalog/changes`, {
      chave,
      idem: novaIdem(),
      corpo: {
        alteracoes: [
          {
            acao: "alterar_preco",
            alvo: { nome: "Coca-Cola 2 L" },
            preco_centavos: 1300,
            versao_esperada: versao,
          },
        ],
      },
    });
    expect(r.status).toBe(422);
    expect(r.corpo.resultados[0].status).toBe("conflito");
    expect(produto("coca-sol-pituba").price).toBe(15);
  });
});

describe("falha do site e retomada", () => {
  it("site fora: salvo no painel, sincronização pendente; publicar depois envia só o que faltou", async () => {
    const { chave } = await novaChave();
    site.fora = 100;
    const r = await api(`/stores/${PITUBA}/catalog/changes`, {
      chave,
      idem: novaIdem(),
      corpo: {
        alteracoes: [
          {
            acao: "alterar_preco",
            alvo: { nome: "Calabresa" },
            tamanho: "Grande",
            preco_centavos: 4990,
          },
          { acao: "pausar", alvo: { nome: "Coca-Cola 2 L" } },
          {
            acao: "criar",
            tipo: "produto",
            categoria: { nome: "Pizzas" },
            item: {
              ref: "marguerita",
              nome: "Marguerita",
              precos_por_tamanho_centavos: { Média: 4290, Grande: 5290 },
            },
          },
        ],
      },
    });
    expect(r.status).toBe(200);
    expect(r.corpo.gravou).toBe(true);
    expect(r.corpo.estado).toBe("sincronizacao_pendente");
    expect(produto("coca-sol-pituba").available).toBe(false);

    const sync = await api(`/stores/${PITUBA}/sync`, { chave });
    expect(sync.corpo.pendentes.length).toBeGreaterThan(0);
    const op = await api(`/operations/${r.corpo.operacao_id}`, { chave });
    expect(op.corpo.operacao.situacao).toBe("sync_pending");

    site.fora = 0;
    const p = await api(`/stores/${PITUBA}/publish`, { chave, idem: novaIdem(), corpo: {} });
    expect(p.status).toBe(200);
    expect(p.corpo.estado).toBe("publicado");
    const remoto = site.loja("loja-pituba");
    expect(remoto.items.filter((i) => i.name === "Marguerita")).toHaveLength(1);
    expect(remoto.beverages[0].is_active).toBe(false);

    const de_novo = await api(`/stores/${PITUBA}/publish`, { chave, idem: novaIdem(), corpo: {} });
    expect(de_novo.corpo.estado).toBe("nada_pendente");
    expect(remoto.items.filter((i) => i.name === "Marguerita")).toHaveLength(1);
  });

  it("resposta perdida na criação: retomar adota o item que já entrou, sem duplicar", async () => {
    const { chave } = await novaChave();
    site.perderProximaResposta = true;
    const r = await api(`/stores/${PITUBA}/catalog/changes`, {
      chave,
      idem: novaIdem(),
      corpo: {
        alteracoes: [
          {
            acao: "criar",
            tipo: "produto",
            categoria: { nome: "Pizzas" },
            item: {
              nome: "Quatro Queijos",
              precos_por_tamanho_centavos: { Média: 4790, Grande: 5790 },
            },
          },
        ],
      },
    });
    expect(r.corpo.gravou).toBe(true);
    expect(r.corpo.estado).toBe("sincronizacao_pendente");
    expect(site.loja("loja-pituba").items.filter((i) => i.name === "Quatro Queijos")).toHaveLength(
      1,
    );

    const p = await api(`/stores/${PITUBA}/publish`, { chave, idem: novaIdem(), corpo: {} });
    expect(p.corpo.estado).toBe("publicado");
    const remotos = site.loja("loja-pituba").items.filter((i) => i.name === "Quatro Queijos");
    expect(remotos).toHaveLength(1);
    expect(db.tables.menu_products.find((x) => x.name === "Quatro Queijos")!.external_id).toBe(
      remotos[0].id,
    );
  });
});

describe("remoção em massa e substituição integral exigem autorização", () => {
  it("arquivar mais de 5 itens: precisa da simulação + token, preso à loja e à versão", async () => {
    const { chave } = await novaChave();
    const nomes = ["A", "B", "C", "D", "E", "F"];
    for (const n of nomes) {
      db.tables.menu_products.push({
        id: `extra-${n}`,
        pizzeria_id: PITUBA,
        category_id: "cat-sol-pituba",
        name: `Sabor ${n}`,
        price: 40,
        active: true,
        available: true,
        product_type: "food",
        external_id: null,
        updated_at: carimbo(),
      });
    }
    const corpo = {
      alteracoes: nomes.map((n) => ({ acao: "arquivar", alvo: { nome: `Sabor ${n}` } })),
      publicar: false,
    };
    const sem = await api(`/stores/${PITUBA}/catalog/changes`, { chave, idem: novaIdem(), corpo });
    expect(sem.status).toBe(409);
    expect(sem.corpo.erro.codigo).toBe("confirmacao_necessaria");

    const sim = await api(`/stores/${PITUBA}/catalog/changes`, {
      chave,
      idem: novaIdem(),
      corpo: { ...corpo, dry_run: true },
    });
    const token = sim.corpo.confirmacao.token;
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);

    // Token de uma loja não serve na outra.
    const outra = await api(`/stores/${BARRA}/catalog/changes`, {
      chave,
      idem: novaIdem(),
      corpo: { ...corpo, confirmacao: token },
    });
    expect(outra.status).toBe(422); // os itens nem existem lá

    const ok = await api(`/stores/${PITUBA}/catalog/changes`, {
      chave,
      idem: novaIdem(),
      corpo: { ...corpo, confirmacao: token },
    });
    expect(ok.status).toBe(200);
    expect(nomes.every((n) => produto(`extra-${n}`).active === false)).toBe(true);
    // O token não fica guardado no histórico.
    expect(JSON.stringify(db.tables.integration_operations)).not.toContain(token);
  });

  it("substituição integral: sem token recusa; com token arquiva (não apaga) o que não veio", async () => {
    const { chave } = await novaChave();
    const corpo = {
      modo: "substituir",
      publicar: false,
      cardapio: {
        categorias: [
          {
            nome: "Pizzas",
            pizza: true,
            itens: [
              { nome: "Calabresa", precos_por_tamanho_centavos: { Média: 4490, Grande: 5490 } },
            ],
          },
        ],
        tamanhos: [
          { nome: "Média", preco_centavos: 4490 },
          { nome: "Grande", preco_centavos: 5490 },
        ],
        bebidas: [{ nome: "Guaraná 2 L", preco_centavos: 1200 }],
      },
    };
    const sem = await api(`/stores/${PITUBA}/catalog/import`, { chave, idem: novaIdem(), corpo });
    expect(sem.status).toBe(409);
    const sim = await api(`/stores/${PITUBA}/catalog/import`, {
      chave,
      idem: novaIdem(),
      corpo: { ...corpo, dry_run: true },
    });
    expect(sim.corpo.confirmacao).toBeTruthy();

    // Se o cardápio mudar entre a prévia e a confirmação, a autorização cai.
    const coca = produto("coca-sol-pituba");
    coca.updated_at = carimbo();
    const velho = await api(`/stores/${PITUBA}/catalog/import`, {
      chave,
      idem: novaIdem(),
      corpo: { ...corpo, confirmacao: sim.corpo.confirmacao.token },
    });
    expect(velho.status).toBe(409);

    const sim2 = await api(`/stores/${PITUBA}/catalog/import`, {
      chave,
      idem: novaIdem(),
      corpo: { ...corpo, dry_run: true },
    });
    const ok = await api(`/stores/${PITUBA}/catalog/import`, {
      chave,
      idem: novaIdem(),
      corpo: { ...corpo, confirmacao: sim2.corpo.confirmacao.token },
    });
    expect(ok.status).toBe(200);
    expect(db.tables.menu_products.find((p) => p.id === "coca-sol-pituba")).toBeTruthy();
    expect(produto("coca-sol-pituba").active).toBe(false);
    expect(produto("calabresa-sol-pituba").active).toBe(true);
    // Na Barra, nada mudou.
    expect(produto("coca-sol-barra").active).toBe(true);
  });
});

describe("pedidos 1 e 2 — demonstração para a Pizzaria Horizonte e conversão em conta", () => {
  const cardapio = {
    tamanhos: [
      { ref: "media", nome: "Média", preco_centavos: 4490 },
      { ref: "grande", nome: "Grande", preco_texto: "R$ 54,90" },
    ],
    categorias: [
      {
        ref: "pizzas",
        nome: "Pizzas",
        pizza: true,
        itens: [
          {
            ref: "calabresa",
            nome: "Calabresa",
            precos_por_tamanho_centavos: { media: 4490, grande: 4990 },
          },
        ],
      },
      {
        ref: "lanches",
        nome: "Lanches",
        itens: [{ ref: "x-horizonte", nome: "X-Horizonte", preco_texto: "R$ 49,90" }],
      },
    ],
    bebidas: [{ ref: "coca-2l", nome: "Coca-Cola 2 L", preco_centavos: 1400 }],
  };

  it("demonstração → prévia privada → convite → cadastro oficial → cardápio na loja → publicação", async () => {
    const { chave, id: keyRowId } = await novaChave();
    const lojasAntes = db.tables.pizzerias.length;

    // 1) Demonstração: nada de loja, cobrança ou teste grátis.
    const demo = await api("/demos", {
      chave,
      idem: novaIdem(),
      corpo: {
        ref: "pizzaria-horizonte",
        loja: { nome: "Pizzaria Horizonte", cidade: "Salvador", telefone: "71999990000" },
        cardapio,
      },
    });
    expect(demo.status).toBe(201);
    expect(demo.corpo.estado).toBe("rascunho");
    expect(db.tables.pizzerias.length).toBe(lojasAntes);
    expect(db.tables.subscriptions ?? []).toHaveLength(0);
    const previaUrl: string = demo.corpo.previa.url;
    expect(previaUrl.startsWith(`${BASE}/previa/`)).toBe(true);

    const token = previaUrl.split("/").pop()!;
    const previa = await lerPreviaPublica(db as any, token);
    expect(previa!.loja.nome).toBe("Pizzaria Horizonte");
    const lanche = previa!.categorias.find((c: any) => c.nome === "Lanches")!.itens[0];
    expect(lanche.preco).toBe("R$ 49,90"); // R$ 49,90 do arquivo continua R$ 49,90
    expect(await lerPreviaPublica(db as any, "x".repeat(43))).toBeNull();

    // A repetição da criação não cria outra demo e não devolve o link de novo.
    const repet = await api("/demos", {
      chave,
      idem: demo.headers.get("X-Operation-Id") ? "nao-usado-" + idem : novaIdem(),
      corpo: { ref: "pizzaria-horizonte", loja: { nome: "Pizzaria Horizonte" }, cardapio },
    });
    expect(repet.status).toBe(409);
    expect(db.tables.integration_store_drafts).toHaveLength(1);

    // 2) Fechou: convite seguro. O responsável define senha e aceita termos.
    const demoId = demo.corpo.demonstracao.id;
    const conv = await api(`/demos/${demoId}/invite`, {
      chave,
      idem: novaIdem(),
      corpo: { email: "dono@horizonte.exemplo", nome: "Dono Fictício" },
    });
    expect(conv.status).toBe(201);
    expect(conv.corpo.pendente_com_o_responsavel.length).toBeGreaterThan(0);
    const conviteToken = conv.corpo.convite.url.split("/").pop()!;
    const pub = await lerConvitePublico(db as any, conviteToken);
    expect(pub!.email).toBe("dono@horizonte.exemplo");
    expect(pub!.loja.nome).toBe("Pizzaria Horizonte");

    await expect(
      validarConviteParaCadastro(db as any, conviteToken, "outro@exemplo.com"),
    ).rejects.toThrow(/outro e-mail/);
    await validarConviteParaCadastro(db as any, conviteToken, "DONO@horizonte.exemplo");

    const pend = await api(`/demos/${demoId}`, { chave });
    expect(pend.corpo.demonstracao.estado).toBe("aguardando_ativacao");
    expect(
      (await api(`/demos/${demoId}/resume`, { chave, idem: novaIdem(), corpo: {} })).corpo.erro
        .codigo,
    ).toBe("aguardando_cadastro");

    // Simula o que o cadastro oficial (createAccount) grava: loja pendente de ativação, sem site ainda.
    const NOVA = "44444444-4444-4444-8444-444444444444";
    db.tables.pizzerias.push(
      loja(NOVA, "Pizzaria Horizonte", "pizzaria-horizonte", "loja-horizonte", {
        status: "pending_activation",
        sync_endpoint: null,
        subscription_status: "pending_activation",
        city: null,
        phone: null,
      }),
    );
    const fim = await concluirConvite(db as any, { token: conviteToken, companyId: NOVA });
    expect(fim.ok).toBe(true);
    expect((fim as any).resumo.publicacao).toBe("aguardando_ativacao");

    // Convite não vale duas vezes.
    expect((await concluirConvite(db as any, { token: conviteToken, companyId: NOVA })).ok).toBe(
      false,
    );

    // Loja criada pela integração passa a ser autorizada para esta chave.
    expect(
      db.tables.integration_key_stores.some(
        (s) =>
          s.key_id === keyRowId && s.pizzeria_id === NOVA && s.origin === "created_by_integration",
      ),
    ).toBe(true);

    // Cardápio no painel, sem recadastro, com os valores certos (reais no painel).
    const xh = db.tables.menu_products.find(
      (p) => p.pizzeria_id === NOVA && p.name === "X-Horizonte",
    )!;
    expect(xh.price).toBe(49.9);
    const cal = db.tables.menu_products.find(
      (p) => p.pizzeria_id === NOVA && p.name === "Calabresa",
    )!;
    expect(cal.pizza_size_prices_cents).toEqual({ media: 4490, grande: 4990 });
    expect(db.tables.pizzerias.find((p) => p.id === NOVA)!.city).toBe("Salvador");

    const st = await api(`/demos/${demoId}`, { chave });
    expect(st.corpo.demonstracao.estado).toBe("convertida");
    expect(st.corpo.pendencias.join(" ")).toMatch(/ativação/);

    // Ativação (pagamento/liberação) liga o site; publicar leva o cardápio.
    novaLojaNoSite(site, "loja-horizonte", "pizzaria-horizonte");
    db.tables.pizzerias.find((p) => p.id === NOVA)!.sync_endpoint = ENDPOINT_FALSO;
    const p = await api(`/stores/${NOVA}/publish`, { chave, idem: novaIdem(), corpo: {} });
    expect(p.status).toBe(200);
    expect(p.corpo.estado).toBe("publicado");
    expect(p.corpo.link_do_cardapio).toBe("https://cardapio.flydelivery.app/pizzaria-horizonte");
    const remoto = site.loja("loja-horizonte");
    expect(remoto.items.find((i) => i.name === "X-Horizonte")!.price).toBe(49.9); // nem 4990, nem 0,499
    expect(remoto.beverages.find((b) => b.name === "Coca-Cola 2 L")!.price).toBe(14);
    // Publicar de novo não duplica nada.
    await api(`/stores/${NOVA}/publish`, { chave, idem: novaIdem(), corpo: {} });
    expect(remoto.items.filter((i) => i.name === "X-Horizonte")).toHaveLength(1);
  });

  it("demonstração com preço ilegível: nada é gravado e o erro aponta a linha", async () => {
    const { chave } = await novaChave();
    const r = await api("/demos", {
      chave,
      idem: novaIdem(),
      corpo: {
        loja: { nome: "Pizzaria Horizonte" },
        cardapio: {
          categorias: [{ nome: "Lanches", itens: [{ nome: "X-Duvida", preco_ilegivel: true }] }],
        },
      },
    });
    expect(r.status).toBe(422);
    expect(r.corpo.erros[0].codigo).toBe("preco_ilegivel");
    expect(db.tables.integration_store_drafts ?? []).toHaveLength(0);
  });

  it("a repetição da criação devolve a mesma demo sem o link (token não fica guardado)", async () => {
    const { chave } = await novaChave();
    const key = novaIdem();
    const corpo = { loja: { nome: "Pizzaria Horizonte" }, cardapio };
    const r1 = await api("/demos", { chave, idem: key, corpo });
    const r2 = await api("/demos", { chave, idem: key, corpo });
    expect(r2.status).toBe(201);
    expect(r2.corpo.demonstracao.id).toBe(r1.corpo.demonstracao.id);
    expect(r2.corpo.previa.url).not.toContain("/previa/");
    expect(db.tables.integration_store_drafts).toHaveLength(1);
    expect(JSON.stringify(db.tables.integration_operations)).not.toContain(
      r1.corpo.previa.url.split("/").pop(),
    );
  });

  it("demonstração de outra chave não é visível", async () => {
    const a = await novaChave();
    const b = await novaChave();
    const r = await api("/demos", {
      chave: a.chave,
      idem: novaIdem(),
      corpo: { loja: { nome: "Pizzaria Horizonte" }, cardapio },
    });
    expect((await api(`/demos/${r.corpo.demonstracao.id}`, { chave: b.chave })).status).toBe(404);
  });

  it("um cadastro já existente com o mesmo nome/slug NÃO vira loja autorizada", async () => {
    const { chave } = await novaChave();
    db.tables.pizzerias.push(
      loja(
        "55555555-5555-4555-8555-555555555555",
        "Pizzaria Horizonte",
        "pizzaria-horizonte-antiga",
        "x",
      ),
    );
    const r = await api("/stores?busca=horizonte", { chave });
    expect(r.corpo.lojas).toHaveLength(0);
    expect(
      (await api("/stores?slug=pizzaria-horizonte-antiga", { chave })).corpo.lojas,
    ).toHaveLength(0);
  });
});

describe("contrato e diagnóstico", () => {
  it("o OpenAPI lista todas as operações implementadas, com operationId único", () => {
    const doc: any = OPENAPI_MUSE(BASE);
    const ids: string[] = [];
    for (const caminho of Object.values(doc.paths) as any[]) {
      for (const op of Object.values(caminho) as any[])
        if (op?.operationId) ids.push(op.operationId);
    }
    expect(new Set(ids).size).toBe(ids.length);
    for (const r of ROTAS_DA_API) expect(ids).toContain(r.operationId);
    expect(doc.servers[0].url).toBe(`${BASE}${PREFIXO_DA_API}`);
    expect(JSON.stringify(doc)).not.toMatch(/fdk_live_[a-z0-9]{12}_[A-Za-z0-9_-]{43}/);
  });

  it("openapi.json é público e não exige chave", async () => {
    const r = await api("/openapi.json");
    expect(r.status).toBe(200);
    expect(r.corpo.openapi).toMatch(/^3\./);
  });

  it("diagnóstico do admin confere a chave sem usá-la e sem gravar", async () => {
    const { id } = await novaChave();
    const fetcher = (async (input: any, init?: any) =>
      atenderMuse(new Request(String(input), init), {
        db: db as any,
        baseUrl: BASE,
      })) as typeof fetch;
    const d: any = await diagnosticoDaChave(db as any, id, BASE, fetcher);
    expect(d.ok).toBe(true);
    expect(d.museJaChamou).toBe(false); // honesto: só uma chamada real do Muse muda isso
    expect(db.tables.integration_operations ?? []).toHaveLength(0);
  });
});
