/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Issue 67 — imagem da categoria Bebidas, fila travada por item arquivado ou
 * sem categoria, e adicional com imagem.
 *
 * Ambiente ISOLADO: banco em memória e SiteCreatorFly falso. Nenhuma loja
 * real, nenhuma rede real. O caso que motivou (uma adega com 21 pizzas
 * arquivadas e sem categoria presas na fila) foi reproduzido com dados
 * inventados.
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
import { processarFila } from "./sincronizacao.server";

const BASE = "https://flydelivery.app";
const ADEGA = "44444444-4444-4444-8444-444444444444";
const IMG_BEBIDAS = "https://imagens.exemplo/bebidas.webp";
const IMG_BACON = "https://imagens.exemplo/bacon.webp";

let db: FakeMuseDb;
let site: SiteFalso;

async function api(caminho: string, c: { corpo?: unknown; chave?: string; idem?: string } = {}) {
  const headers: Record<string, string> = {};
  if (c.chave) headers.Authorization = `Bearer ${c.chave}`;
  if (c.idem) headers["Idempotency-Key"] = c.idem;
  if (c.corpo !== undefined) headers["Content-Type"] = "application/json";
  const req = new Request(`${BASE}${PREFIXO_DA_API}${caminho}`, {
    method: c.corpo !== undefined ? "POST" : "GET",
    headers,
    body: c.corpo !== undefined ? JSON.stringify(c.corpo) : undefined,
  });
  const res = await atenderMuse(req, { db: db as any, baseUrl: BASE });
  return { status: res.status, corpo: (await res.json()) as any };
}

async function novaChave() {
  const { chave } = await emitirChave(db as any, "admin-teste", {
    nome: "Muse (teste)",
    escopos: [...ESCOPOS],
    todasAsLojas: false,
    incluirLojasCriadas: true,
    expiraEm: null,
    limitePorMinuto: 600,
    lojas: [ADEGA],
  });
  return chave;
}

let n = 0;
const novaIdem = () => `issue67-${++n}-${Math.random().toString(36).slice(2)}`;
const remoto = () => site.loja("loja-adega");
const mudar = (chave: string, corpo: unknown) =>
  api(`/stores/${ADEGA}/catalog/changes`, { chave, idem: novaIdem(), corpo });

beforeEach(() => {
  site = criarSiteFalso();
  vi.stubGlobal("fetch", site.fetch);
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});

  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  db = criarBancoMuse({
    pizzerias: [
      {
        id: ADEGA,
        name: "Adega Teste",
        slug: "adega-teste",
        status: "active",
        owner_id: "dono-adega",
        public_url: null,
        sync_endpoint: ENDPOINT_FALSO,
        api_key: "loja-adega",
        provision_status: "ready",
        subscription_status: "active",
        updated_at: carimbo(),
      },
    ],
  });
  const r = novaLojaNoSite(site, "loja-adega", "adega-teste");
  r.categories.push(
    { id: "rc-bebidas", name: "Bebidas", is_active: true, image_url: null },
    { id: "rc-petiscos", name: "Petiscos", is_active: true },
    { id: "rc-adicionais", name: "Adicionais", is_active: true },
  );
  r.beverages.push({ id: "rb-heineken", name: "Heineken Long", price: 8, is_active: true });
  r.items.push({
    id: "ra-bacon",
    category_id: "rc-adicionais",
    name: "Bacon extra",
    price: 4,
    is_active: true,
  });

  const t = db.tables;
  (t.menu_categories ??= []).push(
    {
      id: "cat-bebidas",
      pizzeria_id: ADEGA,
      name: "Bebidas",
      is_pizza: false,
      active: true,
      order_index: 0,
      image_url: null,
      external_id: "rc-bebidas",
      updated_at: carimbo(),
    },
    {
      id: "cat-petiscos",
      pizzeria_id: ADEGA,
      name: "Petiscos",
      is_pizza: false,
      active: true,
      order_index: 1,
      external_id: "rc-petiscos",
      updated_at: carimbo(),
    },
  );
  (t.menu_products ??= []).push({
    id: "heineken",
    pizzeria_id: ADEGA,
    category_id: null,
    name: "Heineken Long",
    price: 8,
    active: true,
    available: true,
    product_type: "beverage",
    external_id: "rb-heineken",
    updated_at: carimbo(),
  });
  (t.menu_extras ??= []).push({
    id: "bacon",
    pizzeria_id: ADEGA,
    name: "Bacon extra",
    price: 4,
    extra_type: "adicional",
    active: true,
    image_url: null,
    external_id: "ra-bacon",
    updated_at: carimbo(),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Pizzas antigas: arquivadas, sem categoria, nunca publicadas, presas na fila. */
function pizzasArquivadasNaFila(qtd: number) {
  for (let i = 0; i < qtd; i++) {
    db.tables.menu_products.push({
      id: `pizza-velha-${i}`,
      pizzeria_id: ADEGA,
      category_id: null,
      name: `PIZZA VELHA ${i}`,
      price: 40,
      active: false,
      available: true,
      product_type: "product",
      external_id: null,
      updated_at: carimbo(),
    });
    (db.tables.integration_sync_queue ??= []).push({
      id: `fila-velha-${i}`,
      pizzeria_id: ADEGA,
      operation_id: null,
      entity: "product",
      entity_id: `pizza-velha-${i}`,
      action: "create",
      status: "pending",
      attempts: 3,
      last_error: "A categoria deste produto ainda não está no site.",
      created_at: "2026-12-19T20:37:00.000Z",
    });
  }
}

describe("categoria Bebidas com imagem", () => {
  it("a imagem gravada no painel chega ao site e aparece na consulta", async () => {
    const chave = await novaChave();
    const r = await mudar(chave, {
      alteracoes: [
        {
          acao: "alterar",
          alvo: { nome: "Bebidas", tipo: "categoria" },
          campos: { imagem_url: IMG_BEBIDAS },
        },
      ],
    });
    expect(r.status).toBe(200);
    expect(r.corpo.gravou).toBe(true);
    expect(r.corpo.estado).toBe("publicado");
    expect(remoto().categories.find((c) => c.id === "rc-bebidas")!.image_url).toBe(IMG_BEBIDAS);

    const cat = await api(`/stores/${ADEGA}/catalog`, { chave });
    const bebidas = cat.corpo.categorias.find((c: any) => c.nome === "Bebidas");
    expect(bebidas.imagem_url).toBe(IMG_BEBIDAS);
    expect(bebidas.publicado_no_site).toBe(true);
  });

  it("sem a imagem na leitura do site, a conferência é parcial e diz isso (não finge)", async () => {
    const chave = await novaChave();
    const r = await mudar(chave, {
      alteracoes: [
        {
          acao: "alterar",
          alvo: { nome: "Bebidas", tipo: "categoria" },
          campos: { imagem_url: IMG_BEBIDAS },
        },
      ],
    });
    expect(r.corpo.publicacao.verificacao.nivel).toBe("parcial");
    expect(r.corpo.publicacao.verificacao.observacoes.join(" ")).toContain("imagem");
  });

  it("com a imagem na leitura do site, confere e aponta divergência", async () => {
    site.leituraComImagem = true;
    const chave = await novaChave();
    const ok = await mudar(chave, {
      alteracoes: [
        {
          acao: "alterar",
          alvo: { nome: "Bebidas", tipo: "categoria" },
          campos: { imagem_url: IMG_BEBIDAS },
        },
      ],
    });
    expect(ok.corpo.estado).toBe("publicado");
    expect(ok.corpo.publicacao.verificacao.nivel).toBe("completa");

    // O site "perde" a imagem por fora: a próxima conferência acusa.
    const sombra = remoto().categories.find((c) => c.id === "rc-bebidas")!;
    const trocar = await mudar(chave, {
      alteracoes: [
        {
          acao: "alterar",
          alvo: { nome: "Bebidas", tipo: "categoria" },
          campos: { descricao: "Geladas" },
        },
      ],
    });
    expect(trocar.corpo.estado).toBe("publicado");
    sombra.image_url = "";
    const { verificarNoSite } = await import("./sincronizacao.server");
    const v = await verificarNoSite(db as any, ADEGA, [{ entity: "category", id: "cat-bebidas" }]);
    expect(v.divergencias.map((d) => d.motivo).join(" ")).toContain("imagem");
  });
});

describe("fila com item arquivado ou sem categoria", () => {
  it("não trava: as pizzas velhas saem da fila com registro e o resto é publicado", async () => {
    pizzasArquivadasNaFila(21);
    const chave = await novaChave();
    const r = await mudar(chave, {
      alteracoes: [
        {
          acao: "alterar",
          alvo: { nome: "Bebidas", tipo: "categoria" },
          campos: { imagem_url: IMG_BEBIDAS },
        },
      ],
    });
    expect(r.status).toBe(200);
    expect(r.corpo.estado).toBe("publicado");
    expect(r.corpo.publicacao.pendentes).toBe(0);
    expect(r.corpo.publicacao.ignorados).toHaveLength(21);
    expect(r.corpo.publicacao.ignorados[0].motivo).toContain("arquivado");
    expect(remoto().categories.find((c) => c.id === "rc-bebidas")!.image_url).toBe(IMG_BEBIDAS);

    // Nenhuma pizza arquivada foi criada no site; a fila guardou o motivo.
    expect(remoto().items.filter((i) => String(i.name).startsWith("PIZZA VELHA"))).toHaveLength(0);
    const velhas = db.tables.integration_sync_queue.filter((q) =>
      String(q.id).startsWith("fila-velha-"),
    );
    expect(velhas.every((q) => q.status === "done")).toBe(true);
    expect(velhas[0].last_error).toMatch(/^Ignorado: /);

    // Publicar de novo: nada pendente.
    const p = await api(`/stores/${ADEGA}/publish`, { chave, idem: novaIdem(), corpo: {} });
    expect(p.corpo.estado).toBe("nada_pendente");
  });

  it("produto ativo sem categoria é registrado e não segura a publicação", async () => {
    db.tables.menu_products.push({
      id: "orfao",
      pizzeria_id: ADEGA,
      category_id: null,
      name: "Porção sem lugar",
      price: 30,
      active: true,
      available: true,
      product_type: "standard",
      external_id: null,
      updated_at: carimbo(),
    });
    (db.tables.integration_sync_queue ??= []).push({
      id: "fila-orfao",
      pizzeria_id: ADEGA,
      entity: "product",
      entity_id: "orfao",
      action: "create",
      status: "pending",
      attempts: 0,
      created_at: "2026-12-19T10:00:00.000Z",
    });
    const res = await processarFila(db as any, ADEGA);
    expect(res.pendentes).toBe(0);
    expect(res.ignorados).toEqual([
      expect.objectContaining({ id: "orfao", motivo: expect.stringContaining("sem categoria") }),
    ]);
  });

  it("produto já publicado que perdeu a categoria: só liga/desliga no site, não trava", async () => {
    db.tables.menu_products.push({
      id: "petisco",
      pizzeria_id: ADEGA,
      category_id: null,
      name: "Batata",
      price: 20,
      active: false,
      available: true,
      product_type: "standard",
      external_id: "rp-batata",
      updated_at: carimbo(),
    });
    remoto().items.push({
      id: "rp-batata",
      category_id: "rc-petiscos",
      name: "Batata",
      price: 20,
      is_active: true,
    });
    (db.tables.integration_sync_queue ??= []).push({
      id: "fila-batata",
      pizzeria_id: ADEGA,
      entity: "product",
      entity_id: "petisco",
      action: "update",
      status: "pending",
      attempts: 0,
      created_at: "2026-12-19T10:00:00.000Z",
    });
    const res = await processarFila(db as any, ADEGA);
    expect(res.pendentes).toBe(0);
    expect(res.processados).toBe(1);
    const batata = remoto().items.find((i) => i.id === "rp-batata")!;
    expect(batata.is_active).toBe(false);
    expect(batata.category_id).toBe("rc-petiscos");
  });

  it("erro de banco num item vira pendência daquele item, não erro_interno da publicação", async () => {
    pizzasArquivadasNaFila(1);
    (db.tables.integration_sync_queue ??= []).push({
      id: "fila-quebrada",
      pizzeria_id: ADEGA,
      entity: "category",
      entity_id: "cat-petiscos",
      action: "update",
      status: "pending",
      attempts: 0,
      created_at: "2026-12-19T09:00:00.000Z",
    });
    const original = db.from.bind(db);
    let quebrou = false;
    const dbQuebrado = {
      ...db,
      rpc: db.rpc.bind(db),
      from: (tabela: string) => {
        if (tabela === "menu_categories" && !quebrou) {
          quebrou = true;
          throw new Error("conexão com o banco caiu");
        }
        return original(tabela);
      },
    };
    const res = await processarFila(dbQuebrado as any, ADEGA);
    expect(res.pendentes).toBe(1);
    expect(res.falhas[0].erro).toContain("conexão com o banco caiu");
    expect(res.ignorados).toHaveLength(1);
  });
});

describe("adicional com imagem", () => {
  it("dry_run mostra o antes/depois e não grava", async () => {
    const chave = await novaChave();
    const r = await mudar(chave, {
      dry_run: true,
      alteracoes: [
        {
          acao: "alterar",
          alvo: { nome: "Bacon extra", tipo: "adicional" },
          campos: { imagem_url: IMG_BACON },
        },
      ],
    });
    expect(r.status).toBe(200);
    expect(r.corpo.estado).toBe("simulacao");
    expect(r.corpo.resultados[0].status).toBe("ok");
    expect(r.corpo.resultados[0].diferencas).toEqual([
      { campo: "imagem_url", antes: null, depois: IMG_BACON },
    ]);
    expect(db.tables.menu_extras.find((e) => e.id === "bacon")!.image_url).toBeNull();
  });

  it("grava, publica e confere no site", async () => {
    site.leituraComImagem = true;
    const chave = await novaChave();
    const r = await mudar(chave, {
      alteracoes: [
        {
          acao: "alterar",
          alvo: { nome: "Bacon extra", tipo: "adicional" },
          campos: { imagem_url: IMG_BACON },
        },
      ],
    });
    expect(r.status).toBe(200);
    expect(r.corpo.estado).toBe("publicado");
    expect(r.corpo.publicacao.verificacao.nivel).toBe("completa");
    expect(db.tables.menu_extras.find((e) => e.id === "bacon")!.image_url).toBe(IMG_BACON);
    expect(remoto().items.find((i) => i.id === "ra-bacon")!.image_url).toBe(IMG_BACON);

    const cat = await api(`/stores/${ADEGA}/catalog`, { chave });
    expect(cat.corpo.adicionais.find((a: any) => a.nome === "Bacon extra").imagem_url).toBe(
      IMG_BACON,
    );
  });

  it("borda continua sem imagem (o site não mostra foto de borda)", async () => {
    db.tables.menu_extras.push({
      id: "borda",
      pizzeria_id: ADEGA,
      name: "Catupiry",
      price: 8,
      extra_type: "borda",
      active: true,
      updated_at: carimbo(),
    });
    const chave = await novaChave();
    const r = await mudar(chave, {
      dry_run: true,
      alteracoes: [
        {
          acao: "alterar",
          alvo: { nome: "Catupiry", tipo: "borda" },
          campos: { imagem_url: IMG_BACON },
        },
      ],
    });
    expect(r.corpo.resultados[0].codigo).toBe("campo_nao_permitido");
  });

  it("o contrato (OpenAPI) diz que adicional aceita imagem_url", () => {
    expect(JSON.stringify(OPENAPI_MUSE(BASE))).toContain("adicional aceita imagem_url");
  });
});

describe("item que sumiu do site (404 do item, não do endereço)", () => {
  it("adicional com código antigo do site: volta para o site com a foto, sem 404 e sem duplicar", async () => {
    // O painel guarda um código do site que não existe mais lá.
    db.tables.menu_extras.push({
      id: "canudos",
      pizzeria_id: ADEGA,
      name: "Canudos - 10 unidades",
      price: 2,
      extra_type: "adicional",
      active: true,
      image_url: null,
      external_id: "codigo-que-sumiu",
      updated_at: carimbo(),
    });
    site.leituraComImagem = true;
    const chave = await novaChave();
    const r = await mudar(chave, {
      alteracoes: [
        {
          acao: "alterar",
          alvo: { nome: "Canudos - 10 unidades", tipo: "adicional" },
          campos: { imagem_url: IMG_BACON },
        },
      ],
    });
    expect(r.status).toBe(200);
    expect(r.corpo.publicacao.falhas).toEqual([]);
    expect(r.corpo.estado).toBe("publicado");
    const noSite = remoto().items.filter((i) => i.name === "Canudos - 10 unidades");
    expect(noSite).toHaveLength(1);
    expect(noSite[0].image_url).toBe(IMG_BACON);
    // O item do painel é o mesmo; só o código do site foi atualizado.
    const painel = db.tables.menu_extras.find((e) => e.id === "canudos")!;
    expect(painel.external_id).toBe(noSite[0].id);
    expect(painel.name).toBe("Canudos - 10 unidades");
  });

  it("se já existe um igual no site sem dono, adota em vez de criar outro", async () => {
    db.tables.menu_extras.push({
      id: "canudos",
      pizzeria_id: ADEGA,
      name: "Canudos - 10 unidades",
      price: 2,
      extra_type: "adicional",
      active: true,
      image_url: null,
      external_id: "codigo-que-sumiu",
      updated_at: carimbo(),
    });
    remoto().items.push({
      id: "ra-canudos",
      category_id: "rc-adicionais",
      name: "Canudos - 10 unidades",
      price: 2,
      is_active: true,
    });
    (db.tables.integration_sync_queue ??= []).push({
      id: "fila-canudos",
      pizzeria_id: ADEGA,
      entity: "extra",
      entity_id: "canudos",
      action: "update",
      status: "pending",
      attempts: 0,
      created_at: "2026-12-19T10:00:00.000Z",
    });
    const fila = await processarFila(db as any, ADEGA);
    expect(fila.pendentes).toBe(0);
    expect(fila.processados).toBe(1);
    expect(remoto().items.filter((i) => i.name === "Canudos - 10 unidades")).toHaveLength(1);
    expect(db.tables.menu_extras.find((e) => e.id === "canudos")!.external_id).toBe("ra-canudos");
  });

  it("endereço do site errado continua sendo tratado como site fora (não recria nada)", async () => {
    db.tables.pizzerias[0].sync_endpoint = "https://outro.exemplo/api/menu-sync";
    (db.tables.integration_sync_queue ??= []).push({
      id: "fila-bacon",
      pizzeria_id: ADEGA,
      entity: "extra",
      entity_id: "bacon",
      action: "update",
      status: "pending",
      attempts: 0,
      created_at: "2026-12-19T10:00:00.000Z",
    });
    const antes = remoto().items.length;
    const fila = await processarFila(db as any, ADEGA);
    expect(fila.estadoDoSite).toBe("indisponivel");
    expect(fila.pendentes).toBe(1);
    expect(remoto().items.length).toBe(antes);
  });
});

describe("leitura de conferência pela porta reserva", () => {
  it("se /api/menu-sync recusa a leitura, confere pelo endereço com token da loja", async () => {
    db.tables.pizzerias[0].sync_endpoint =
      "https://site.exemplo/api/public/menu-sync/adega-teste/tok-adega-teste";
    site.leituraPrincipalFalha = 403;
    const chave = await novaChave();
    const r = await mudar(chave, {
      alteracoes: [
        {
          acao: "alterar",
          alvo: { nome: "Bacon extra", tipo: "adicional" },
          campos: { imagem_url: IMG_BACON },
        },
        {
          acao: "alterar",
          alvo: { nome: "Bebidas", tipo: "categoria" },
          campos: { imagem_url: IMG_BEBIDAS },
        },
      ],
    });
    expect(r.status).toBe(200);
    expect(r.corpo.estado).toBe("publicado");
    expect(r.corpo.publicacao.verificacao.nivel).toBe("completa");
    expect(r.corpo.publicacao.verificacao.divergencias).toEqual([]);
  });

  it("com as duas portas fechadas, a conferência sai indisponível (não finge)", async () => {
    db.tables.pizzerias[0].sync_endpoint =
      "https://site.exemplo/api/public/menu-sync/adega-teste/token-errado";
    site.leituraPrincipalFalha = 403;
    const chave = await novaChave();
    const r = await mudar(chave, {
      alteracoes: [
        {
          acao: "alterar",
          alvo: { nome: "Bebidas", tipo: "categoria" },
          campos: { imagem_url: IMG_BEBIDAS },
        },
      ],
    });
    expect(r.corpo.publicacao.verificacao.nivel).toBe("indisponivel");
    expect(r.corpo.estado).toBe("sincronizacao_pendente");
  });
});
