/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Capa do cardápio (hero) pela integração Muse — em ambiente ISOLADO:
 * banco em memória, armazém de arquivos em memória e SiteCreatorFly falso.
 * Nenhum cliente real, nenhuma rede real.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { criarBancoMuse, carimbo, type FakeMuseDb } from "@/test/fakeMuseDb";
import {
  criarSiteFalso,
  ENDPOINT_FALSO,
  novaLojaNoSite,
  type SiteFalso,
} from "@/test/fakeSiteCreatorFly";
import { paraEnderecoComCache } from "@/lib/midia/enderecoComCache";
import { atenderMuse, PREFIXO_DA_API } from "./api.server";
import { emitirChave } from "./admin.server";
import { ESCOPOS } from "./escopos";
import { conferirArquivo, conferirCapaNoSite, duracaoDoMp4, formatoPeloConteudo } from "./capa";
import { enderecoPermitido, type ArmazemDeMidia } from "./capa.server";
import { OPENAPI_MUSE } from "./openapi";

const BASE = "https://flydelivery.app";
const PITUBA = "11111111-1111-4111-8111-111111111111";
const BARRA = "22222222-2222-4222-8222-222222222222";
const ALHEIA = "33333333-3333-4333-8333-333333333333";
const PROJETO = "https://knhenchgntttraaeewlj.supabase.co/storage/v1/object/sign/menu-images/";

// ---------------------------------------------------------------------------
// Arquivos de mentira, com a "assinatura" verdadeira de cada formato
// ---------------------------------------------------------------------------

function caixa(tipo: string, conteudo: Uint8Array): Uint8Array {
  const b = new Uint8Array(8 + conteudo.length);
  new DataView(b.buffer).setUint32(0, b.length);
  b.set(new TextEncoder().encode(tipo), 4);
  b.set(conteudo, 8);
  return b;
}
function juntar(...partes: Uint8Array[]): Uint8Array {
  const total = partes.reduce((n, p) => n + p.length, 0);
  const b = new Uint8Array(total);
  let i = 0;
  for (const p of partes) {
    b.set(p, i);
    i += p.length;
  }
  return b;
}
/** MP4 mínimo com a duração gravada na "ficha técnica" (mvhd). */
function mp4(segundos: number, marca = "isom", recheio = 0): Uint8Array {
  const ftyp = caixa("ftyp", new TextEncoder().encode(`${marca}\0\0\0\0isomavc1`));
  const mvhd = new Uint8Array(100);
  const dv = new DataView(mvhd.buffer);
  dv.setUint32(12, 1000); // escala: milésimos
  dv.setUint32(16, Math.round(segundos * 1000));
  const moov = caixa("moov", caixa("mvhd", mvhd));
  return juntar(ftyp, moov, caixa("mdat", new Uint8Array(recheio)));
}
const webm = () => juntar(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]), new Uint8Array(64));
const jpeg = (n = 1) => juntar(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), new Uint8Array(64 + n));
const html = () => new TextEncoder().encode("<!doctype html><html>erro</html>");

// ---------------------------------------------------------------------------
// Ambiente
// ---------------------------------------------------------------------------

function criarArmazem() {
  const arquivos = new Map<string, { bytes: Uint8Array; tipo: string }>();
  const armazem: ArmazemDeMidia = {
    guardar: async (caminho, bytes, tipo) => {
      if (!arquivos.has(caminho)) arquivos.set(caminho, { bytes, tipo });
    },
    endereco: async (caminho) =>
      arquivos.has(caminho) ? `${PROJETO}${caminho}?token=assinatura-de-teste` : null,
  };
  return { arquivos, armazem };
}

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
    site_settings: {},
    updated_at: carimbo(),
  };
}

let db: FakeMuseDb;
let site: SiteFalso;
let arm: ReturnType<typeof criarArmazem>;
/** Endereços públicos de onde o Muse pode mandar baixar arquivos. */
let internet: Map<string, { status?: number; tipo: string; bytes: Uint8Array }>;
let downloads: string[];

const baixar = (async (input: any) => {
  const url = String(input);
  downloads.push(url);
  const a = internet.get(url);
  if (!a) return new Response("not found", { status: 404 });
  return new Response(a.bytes as any, {
    status: a.status ?? 200,
    headers: { "content-type": a.tipo },
  });
}) as typeof fetch;

async function api(
  caminho: string,
  c: {
    metodo?: string;
    corpo?: unknown;
    arquivo?: { bytes: Uint8Array; tipo: string };
    chave?: string;
    idem?: string;
  } = {},
) {
  const headers: Record<string, string> = {};
  if (c.chave) headers.Authorization = `Bearer ${c.chave}`;
  if (c.idem) headers["Idempotency-Key"] = c.idem;
  let body: any;
  if (c.arquivo) {
    headers["Content-Type"] = c.arquivo.tipo;
    body = c.arquivo.bytes;
  } else if (c.corpo !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(c.corpo);
  }
  const req = new Request(`${BASE}${PREFIXO_DA_API}${caminho}`, {
    method: c.metodo ?? (body !== undefined ? "POST" : "GET"),
    headers,
    body,
  });
  const res = await atenderMuse(req, {
    db: db as any,
    baseUrl: BASE,
    armazem: arm.armazem,
    baixar,
  });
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
const novaIdem = () => `capa-${++n}-${Math.random().toString(36).slice(2)}`;
const pituba = () => db.tables.pizzerias.find((p) => p.id === PITUBA)!;
const sitePituba = () => site.loja("loja-pituba").restaurant;
const putsDaLoja = () =>
  site.chamadas.filter((c) => c.metodo === "PUT" && c.caminho.endsWith("/restaurant"));

async function enviar(chave: string, bytes: Uint8Array, tipo: string, lojaId = PITUBA) {
  return api(`/stores/${lojaId}/hero/media`, {
    chave,
    idem: novaIdem(),
    arquivo: { bytes, tipo },
  });
}

beforeEach(() => {
  site = criarSiteFalso();
  vi.stubGlobal("fetch", site.fetch);
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  arm = criarArmazem();
  internet = new Map();
  downloads = [];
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

// ---------------------------------------------------------------------------

describe("leitura da capa", () => {
  it("consultarLoja e buscarLojas mostram o estado da capa, sem api_key nem token de sincronização", async () => {
    const chave = await novaChave(["stores:read"]);
    const r = await api(`/stores/${PITUBA}`, { chave });
    expect(r.status).toBe(200);
    expect(r.corpo.loja.capa).toMatchObject({
      tipo: "nenhum",
      video_url: null,
      imagem_url: null,
      programacao_ativa: false,
    });
    expect(r.corpo.loja.capa.versao).toBe(pituba().updated_at);
    const b = await api(`/stores?slug=sol-pituba`, { chave });
    expect(b.corpo.lojas[0].capa.tipo).toBe("nenhum");
    const texto = JSON.stringify([r.corpo, b.corpo]);
    expect(texto).not.toContain("loja-pituba"); // api_key da loja
  });

  it("vídeo gravado pelo painel aparece como tipo video, no endereço que o cliente recebe", async () => {
    const original = `${PROJETO}hero/123-abc.mp4?token=t`;
    Object.assign(pituba(), {
      hero_media_type: "video",
      hero_video_url: original,
      hero_image_url: `${PROJETO}hero/poster.webp?token=t`,
      site_settings: { hero_schedule: { modo: "programado", automacaoLigada: true, periodos: [] } },
    });
    const chave = await novaChave(["stores:read"]);
    const r = await api(`/stores/${PITUBA}`, { chave });
    expect(r.corpo.loja.capa.tipo).toBe("video");
    expect(r.corpo.loja.capa.video_url).toBe(paraEnderecoComCache(original));
    expect(r.corpo.loja.capa.programacao_ativa).toBe(true);
  });
});

describe("colocar um vídeo na capa (fluxo completo)", () => {
  it("envia o arquivo, simula, aplica, aparece no painel e no cardápio online (conferido)", async () => {
    const chave = await novaChave();
    const video = mp4(12, "isom", 2048);
    const up = await enviar(chave, video, "video/mp4");
    expect(up.status).toBe(201);
    expect(up.corpo.midia).toMatchObject({
      tipo: "video",
      tipo_conteudo: "video/mp4",
      duracao_segundos: 12,
      duracao_conferida: true,
      ja_existia: false,
    });
    const midiaId = up.corpo.midia.midia_id;
    expect([...arm.arquivos.keys()]).toEqual([`hero/${PITUBA}/${midiaId}`]);
    // Guardar o arquivo NÃO muda a capa.
    expect(pituba().hero_video_url).toBeNull();

    const poster = jpeg();
    internet.set("https://cdn.exemplo.com.br/capa.jpg", { tipo: "image/jpeg", bytes: poster });
    const corpo = {
      tipo: "video",
      video: { midia_id: midiaId },
      imagem: { url: "https://cdn.exemplo.com.br/capa.jpg" },
      versao_esperada: pituba().updated_at,
    };

    const sim = await api(`/stores/${PITUBA}/hero`, {
      metodo: "PATCH",
      chave,
      idem: novaIdem(),
      corpo: { ...corpo, dry_run: true },
    });
    expect(sim.status).toBe(200);
    expect(sim.corpo.estado).toBe("simulacao");
    expect(sim.corpo.diferencas.map((d: any) => d.campo).sort()).toEqual([
      "hero_image_url",
      "hero_media_type",
      "hero_video_url",
    ]);
    expect(sim.corpo.diferencas.find((d: any) => d.campo === "hero_media_type")).toEqual({
      campo: "hero_media_type",
      antes: "image",
      depois: "video",
    });
    // Simulação: nada gravado (nem no painel, nem no armazém, nem no site).
    expect(pituba().hero_media_type).toBe("image");
    expect(arm.arquivos.size).toBe(1);
    expect(putsDaLoja()).toHaveLength(0);

    const r = await api(`/stores/${PITUBA}/hero`, {
      metodo: "PATCH",
      chave,
      idem: novaIdem(),
      corpo,
    });
    expect(r.status).toBe(200);
    expect(r.corpo.estado).toBe("publicado");
    expect(r.corpo.publicacao.capa_no_site).toEqual({ nivel: "completa", divergencias: [] });

    // Painel: as mesmas colunas da aba Capa.
    const p = pituba();
    expect(p.hero_media_type).toBe("video");
    expect(p.hero_video_url).toBe(`${PROJETO}hero/${PITUBA}/${midiaId}?token=assinatura-de-teste`);
    expect(p.hero_image_url).toMatch(
      new RegExp(`^${PROJETO}hero/${PITUBA}/muse-[0-9a-f]{32}\\.jpg`),
    );
    expect(arm.arquivos.size).toBe(2);

    // Cardápio online: o site recebeu o mesmo que o painel mandaria.
    const s = sitePituba();
    expect(s.hero_media_type).toBe("video");
    expect(s.hero_video_url).toBe(paraEnderecoComCache(p.hero_video_url));
    expect(s.hero_image_url).toBe(paraEnderecoComCache(p.hero_image_url));
    expect(r.corpo.capa).toMatchObject({ tipo: "video", video_url: s.hero_video_url });

    // Consulta depois mostra a capa nova.
    const c = await api(`/stores/${PITUBA}`, { chave });
    expect(c.corpo.loja.capa.tipo).toBe("video");
    expect(c.corpo.loja.capa.versao).toBe(p.updated_at);
  });

  it("vídeo direto por URL pública (WEBM): baixa, confere, guarda e publica", async () => {
    const chave = await novaChave();
    internet.set("https://videos.exemplo.com.br/horizonte.webm", {
      tipo: "video/webm",
      bytes: webm(),
    });
    const r = await api(`/stores/${PITUBA}/hero`, {
      metodo: "PATCH",
      chave,
      idem: novaIdem(),
      corpo: { tipo: "video", video: { url: "https://videos.exemplo.com.br/horizonte.webm" } },
    });
    expect(r.status).toBe(200);
    expect(r.corpo.estado).toBe("publicado");
    expect(pituba().hero_video_url).toMatch(/\.webm\?token=/);
    expect(r.corpo.avisos.join(" ")).toMatch(/imagem/);
    expect(r.corpo.avisos.join(" ")).toMatch(/duração/);
  });

  it("trocar para imagem e remover a capa", async () => {
    const chave = await novaChave();
    const v = await enviar(chave, mp4(8), "video/mp4");
    await api(`/stores/${PITUBA}/hero`, {
      metodo: "PATCH",
      chave,
      idem: novaIdem(),
      corpo: { tipo: "video", video: { midia_id: v.corpo.midia.midia_id } },
    });
    const img = await enviar(chave, jpeg(), "image/jpeg");
    const r = await api(`/stores/${PITUBA}/hero`, {
      metodo: "PATCH",
      chave,
      idem: novaIdem(),
      corpo: { tipo: "imagem", imagem: { midia_id: img.corpo.midia.midia_id } },
    });
    expect(r.corpo.estado).toBe("publicado");
    expect(pituba().hero_media_type).toBe("image");
    expect(sitePituba().hero_media_type).toBe("image");

    const rem = await api(`/stores/${PITUBA}/hero`, {
      metodo: "PATCH",
      chave,
      idem: novaIdem(),
      corpo: { tipo: "nenhum" },
    });
    expect(rem.corpo.estado).toBe("publicado");
    expect(pituba()).toMatchObject({ hero_image_url: null, hero_video_url: null });
    expect(sitePituba()).toMatchObject({ hero_image_url: null, hero_video_url: null });
    expect(rem.corpo.capa.tipo).toBe("nenhum");
  });
});

describe("repetição e concorrência", () => {
  it("mesma Idempotency-Key: devolve o resultado anterior, sem segundo arquivo, segunda gravação ou segundo envio ao site", async () => {
    const chave = await novaChave();
    const video = mp4(10);
    const idemUp = novaIdem();
    const a = await api(`/stores/${PITUBA}/hero/media`, {
      chave,
      idem: idemUp,
      arquivo: { bytes: video, tipo: "video/mp4" },
    });
    const b = await api(`/stores/${PITUBA}/hero/media`, {
      chave,
      idem: idemUp,
      arquivo: { bytes: video, tipo: "video/mp4" },
    });
    expect(b.headers.get("Idempotent-Replayed")).toBe("true");
    expect(b.corpo.midia.midia_id).toBe(a.corpo.midia.midia_id);
    expect(arm.arquivos.size).toBe(1);

    const idem = novaIdem();
    const corpo = { tipo: "video", video: { midia_id: a.corpo.midia.midia_id } };
    const r1 = await api(`/stores/${PITUBA}/hero`, { metodo: "PATCH", chave, idem, corpo });
    const versao = pituba().updated_at;
    const r2 = await api(`/stores/${PITUBA}/hero`, { metodo: "PATCH", chave, idem, corpo });
    expect(r2.headers.get("Idempotent-Replayed")).toBe("true");
    expect(r2.corpo.estado).toBe(r1.corpo.estado);
    expect(r2.corpo.operacao_id).toBe(r1.corpo.operacao_id);
    expect(pituba().updated_at).toBe(versao);
    expect(putsDaLoja()).toHaveLength(1);
    expect((db.tables.integration_sync_queue ?? []).length).toBe(1);

    // Mesma chave de repetição com outro conteúdo: recusada.
    const r3 = await api(`/stores/${PITUBA}/hero`, {
      metodo: "PATCH",
      chave,
      idem,
      corpo: { tipo: "nenhum" },
    });
    expect(r3.corpo.erro.codigo).toBe("idempotency_key_reutilizada");
    expect(pituba().hero_media_type).toBe("video");
  });

  it("o mesmo arquivo enviado de novo (outra Idempotency-Key) cai no mesmo midia_id, sem cópia", async () => {
    const chave = await novaChave();
    const a = await enviar(chave, mp4(10), "video/mp4");
    const b = await enviar(chave, mp4(10), "video/mp4");
    expect(b.corpo.midia.midia_id).toBe(a.corpo.midia.midia_id);
    expect(b.corpo.midia.ja_existia).toBe(true);
    expect(arm.arquivos.size).toBe(1);
  });

  it("lojista mexeu na loja depois da leitura: 409, nada sobrescrito", async () => {
    const chave = await novaChave();
    const v = await enviar(chave, mp4(10), "video/mp4");
    const lida = pituba().updated_at;
    pituba().name = "Pizzaria Sol - Pituba (editado no painel)";
    pituba().updated_at = carimbo();
    const r = await api(`/stores/${PITUBA}/hero`, {
      metodo: "PATCH",
      chave,
      idem: novaIdem(),
      corpo: { tipo: "video", video: { midia_id: v.corpo.midia.midia_id }, versao_esperada: lida },
    });
    expect(r.status).toBe(409);
    expect(pituba().hero_media_type).toBe("image");
    expect(putsDaLoja()).toHaveLength(0);
  });
});

describe("permissões e lojas", () => {
  it("chave sem 'Editar perfil comercial' é recusada nas duas operações", async () => {
    const chave = await novaChave(["stores:read", "menu:read", "menu:write", "menu:publish"]);
    const up = await enviar(chave, mp4(5), "video/mp4");
    expect(up.status).toBe(403);
    expect(up.corpo.erro.codigo).toBe("sem_permissao");
    const r = await api(`/stores/${PITUBA}/hero`, {
      metodo: "PATCH",
      chave,
      idem: novaIdem(),
      corpo: { tipo: "nenhum" },
    });
    expect(r.status).toBe(403);
    expect(arm.arquivos.size).toBe(0);
    expect(pituba().hero_media_type).toBe("image");
  });

  it("sem 'Publicar': grava no painel e NÃO envia ao site", async () => {
    const chave = await novaChave(["stores:read", "stores:write"]);
    const v = await enviar(chave, mp4(5), "video/mp4");
    const r = await api(`/stores/${PITUBA}/hero`, {
      metodo: "PATCH",
      chave,
      idem: novaIdem(),
      corpo: { tipo: "video", video: { midia_id: v.corpo.midia.midia_id } },
    });
    expect(r.corpo.estado).toBe("salvo_no_painel");
    expect(pituba().hero_media_type).toBe("video");
    expect(putsDaLoja()).toHaveLength(0);
  });

  it("loja não autorizada: 404; arquivo enviado para outra loja não serve", async () => {
    const chave = await novaChave();
    const alheia = await enviar(chave, mp4(5), "video/mp4", ALHEIA);
    expect(alheia.status).toBe(404);
    const daBarra = await enviar(chave, mp4(7), "video/mp4", BARRA);
    const r = await api(`/stores/${PITUBA}/hero`, {
      metodo: "PATCH",
      chave,
      idem: novaIdem(),
      corpo: { tipo: "video", video: { midia_id: daBarra.corpo.midia.midia_id } },
    });
    expect(r.status).toBe(422);
    expect(r.corpo.erro.detalhes[0]).toMatchObject({
      campo: "video.midia_id",
      codigo: "midia_nao_encontrada",
    });
    const misturado = await api(`/stores/${PITUBA}/hero`, {
      metodo: "PATCH",
      chave,
      idem: novaIdem(),
      corpo: { tipo: "nenhum", loja_id: BARRA },
    });
    expect(misturado.corpo.erro.codigo).toBe("lojas_misturadas");
    expect(pituba().hero_video_url).toBeNull();
  });
});

describe("validação no servidor (nada gravado em caso de erro)", () => {
  it("arquivo enviado: formato real, cabeçalho divergente, MOV, longo demais, grande demais", async () => {
    const chave = await novaChave();
    const casos: [Uint8Array, string, number, string][] = [
      [html(), "video/mp4", 422, "formato_invalido"],
      [jpeg(), "video/mp4", 422, "tipo_divergente"],
      [mp4(10, "qt  "), "video/mp4", 422, "formato_invalido"],
      [mp4(90), "video/mp4", 422, "video_longo_demais"],
      [new Uint8Array(10), "application/pdf", 415, "formato_invalido"],
      [new Uint8Array(26 * 1024 * 1024), "video/mp4", 413, "arquivo_grande_demais"],
    ];
    for (const [bytes, tipo, status, codigo] of casos) {
      const r = await enviar(chave, bytes, tipo);
      expect([r.status, r.corpo.erro.codigo]).toEqual([status, codigo]);
    }
    expect(arm.arquivos.size).toBe(0);
  });

  it("definirHero: erros por campo, e um arquivo ruim impede gravar o outro", async () => {
    const chave = await novaChave();
    const patch = (corpo: unknown) =>
      api(`/stores/${PITUBA}/hero`, { metodo: "PATCH", chave, idem: novaIdem(), corpo });

    let r = await patch({ tipo: "gif", extra: 1 });
    expect(r.status).toBe(422);
    expect(r.corpo.erro.detalhes.map((d: any) => d.campo).sort()).toEqual(["extra", "tipo"]);

    r = await patch({ tipo: "video" });
    expect(r.corpo.erro.detalhes[0]).toMatchObject({ campo: "video", codigo: "obrigatorio" });

    r = await patch({ tipo: "video", video: { url: "http://inseguro.com.br/v.mp4" } });
    expect(r.corpo.erro.detalhes[0]).toMatchObject({ campo: "video.url", codigo: "url_invalida" });

    r = await patch({ tipo: "video", video: { url: "https://127.0.0.1/v.mp4" } });
    expect(r.corpo.erro.detalhes[0].codigo).toBe("url_invalida");

    internet.set("https://exemplo.com.br/pagina.mp4", { tipo: "video/mp4", bytes: html() });
    internet.set("https://exemplo.com.br/ok.mp4", { tipo: "video/mp4", bytes: mp4(5) });
    r = await patch({
      tipo: "video",
      video: { url: "https://exemplo.com.br/ok.mp4" },
      imagem: { url: "https://exemplo.com.br/pagina.mp4" },
    });
    expect(r.corpo.erro.detalhes).toEqual([
      expect.objectContaining({ campo: "imagem.url", codigo: "formato_invalido" }),
    ]);

    r = await patch({ tipo: "imagem", imagem: { url: "https://exemplo.com.br/ok.mp4" } });
    expect(r.corpo.erro.detalhes[0]).toMatchObject({ campo: "imagem.url", codigo: "tipo_trocado" });

    r = await patch({ tipo: "video", video: { url: "https://exemplo.com.br/sumiu.mp4" } });
    expect(r.corpo.erro.detalhes[0].codigo).toBe("url_inacessivel");

    r = await patch({ tipo: "nenhum", video: { midia_id: "x" } });
    expect(r.corpo.erro.detalhes[0].codigo).toBe("nao_combina");

    // Nada foi gravado: nem arquivo (o vídeo bom não foi guardado), nem painel, nem site.
    expect(arm.arquivos.size).toBe(0);
    expect(pituba().hero_media_type).toBe("image");
    expect(putsDaLoja()).toHaveLength(0);
  });
});

describe("site fora do ar e retomada", () => {
  it("grava no painel, fica pendente e /publish envia só o que faltou", async () => {
    const chave = await novaChave();
    const v = await enviar(chave, mp4(5), "video/mp4");
    site.fora = 5;
    const r = await api(`/stores/${PITUBA}/hero`, {
      metodo: "PATCH",
      chave,
      idem: novaIdem(),
      corpo: { tipo: "video", video: { midia_id: v.corpo.midia.midia_id } },
    });
    expect(r.corpo.estado).toBe("sincronizacao_pendente");
    expect(pituba().hero_media_type).toBe("video");
    expect(sitePituba().hero_media_type).toBeUndefined();

    site.fora = 0;
    const p = await api(`/stores/${PITUBA}/publish`, { chave, idem: novaIdem(), corpo: {} });
    expect(p.corpo.estado).toBe("publicado");
    expect(p.corpo.publicacao.capa_no_site).toEqual({ nivel: "completa", divergencias: [] });
    expect(sitePituba().hero_video_url).toBe(paraEnderecoComCache(pituba().hero_video_url));
  });
});

describe("regras puras", () => {
  it("lê formato pelo conteúdo e a duração do MP4", () => {
    expect(formatoPeloConteudo(mp4(3))).toBe("video/mp4");
    expect(formatoPeloConteudo(mp4(3, "qt  "))).toBe("video/quicktime");
    expect(formatoPeloConteudo(webm())).toBe("video/webm");
    expect(formatoPeloConteudo(jpeg())).toBe("image/jpeg");
    expect(formatoPeloConteudo(html())).toBeNull();
    expect(duracaoDoMp4(mp4(12.5))).toBe(12.5);
    expect(duracaoDoMp4(webm())).toBeNull();
    expect(conferirArquivo(mp4(61)).ok).toBe(false);
    expect(conferirArquivo(mp4(60)).ok).toBe(true);
  });

  it("só baixa de https público", () => {
    expect(enderecoPermitido("https://cdn.exemplo.com.br/a.mp4")).not.toBeNull();
    for (const u of [
      "http://cdn.exemplo.com.br/a.mp4",
      "https://localhost/a.mp4",
      "https://10.0.0.1/a.mp4",
      "https://[::1]/a.mp4",
      "https://servidor/a.mp4",
      "https://user:senha@cdn.exemplo.com.br/a.mp4",
      "ftp://cdn.exemplo.com.br/a.mp4",
    ])
      expect(enderecoPermitido(u)).toBeNull();
  });

  it("conferência no site: divergência e ficha ausente", () => {
    const painel = {
      hero_media_type: "video",
      hero_video_url: `${PROJETO}a.mp4`,
      hero_image_url: null,
    };
    expect(conferirCapaNoSite(painel, undefined)).toMatchObject({
      nivel: "indisponivel",
      divergencias: [],
    });
    expect(
      conferirCapaNoSite(painel, {
        hero_media_type: "image",
        hero_video_url: "outro",
        hero_image_url: "",
      }).divergencias,
    ).toHaveLength(2);
  });

  it("o contrato publica as operações novas sem segredos", () => {
    const oa = JSON.stringify(OPENAPI_MUSE(BASE));
    expect(oa).toContain('"operationId":"definirHero"');
    expect(oa).toContain('"operationId":"enviarMidiaDaCapa"');
    expect(oa).not.toMatch(/fdk_live_[A-Za-z0-9]{6,}/);
  });
});
