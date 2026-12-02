import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { garantirInstanciaDaLoja, limiteDeInstancias, tokenNaoReconhecido } from "./uazapi";

/**
 * As regras da troca de servidor da UAZAPI (dezembro de 2026).
 *
 * Cada teste existe por causa de um estrago concreto:
 *   - aparelho duplicado = a mesma loja ocupando duas vagas das 100 pagas, e
 *     metade das mensagens indo para o aparelho errado;
 *   - criar aparelho novo porque o servidor só estava LENTO = o lojista que
 *     estava conectado perde a conexão sem motivo;
 *   - a 101ª loja recebendo um erro genérico em vez de "limite atingido".
 */

type Chamada = { url: string; metodo: string; cabecalhos: Record<string, string> };

function servidorFalso(instancias: unknown[], opcoes: { listaStatus?: number } = {}) {
  const chamadas: Chamada[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const metodo = init.method ?? "GET";
    chamadas.push({ url, metodo, cabecalhos: (init.headers ?? {}) as Record<string, string> });
    if (url.endsWith("/instance/all")) {
      return new Response(JSON.stringify(instancias), { status: opcoes.listaStatus ?? 200 });
    }
    if (url.endsWith("/instance/create")) {
      return new Response(
        JSON.stringify({ token: "token-novo", instance: { id: "id-novo", token: "token-novo" } }),
        { status: 200 },
      );
    }
    return new Response("{}", { status: 404 });
  });
  return chamadas;
}

describe("garantir o aparelho da loja no servidor atual", () => {
  const original = { ...process.env };

  beforeEach(() => {
    process.env.UAZAPI_BASE_URL = "https://novo.uazapi.test";
    process.env.UAZAPI_ADMIN_TOKEN = "chave-admin";
    delete process.env.UAZAPI_MAX_INSTANCES;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    process.env = { ...original };
  });

  it("reaproveita o aparelho que já é da loja em vez de criar outro", async () => {
    const chamadas = servidorFalso([
      { id: "x1", token: "token-da-loja", name: "flycontrol-loja", adminField01: "loja-1" },
    ]);
    const r = await garantirInstanciaDaLoja("flycontrol-loja", "loja-1");
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.dados.token).toBe("token-da-loja");
      expect(r.dados.reaproveitada).toBe(true);
    }
    expect(chamadas.some((c) => c.url.endsWith("/instance/create"))).toBe(false);
  });

  it("cria quando a loja ainda não tem aparelho neste servidor", async () => {
    const chamadas = servidorFalso([{ id: "x1", token: "t", adminField01: "outra-loja" }]);
    const r = await garantirInstanciaDaLoja("flycontrol-loja", "loja-1");
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.dados.token).toBe("token-novo");
    const criar = chamadas.find((c) => c.url.endsWith("/instance/create"));
    // Criar exige a chave de ADMINISTRADOR; listar também.
    expect(criar?.cabecalhos.admintoken).toBe("chave-admin");
  });

  it("recusa com mensagem clara quando o limite contratado foi atingido", async () => {
    process.env.UAZAPI_MAX_INSTANCES = "2";
    const chamadas = servidorFalso([
      { token: "a", adminField01: "l1" },
      { token: "b", adminField01: "l2" },
    ]);
    const r = await garantirInstanciaDaLoja("flycontrol-loja", "loja-3");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.erro).toMatch(/limite/i);
    expect(chamadas.some((c) => c.url.endsWith("/instance/create"))).toBe(false);
  });

  it("não cria nada se não conseguiu listar (servidor fora do ar)", async () => {
    const chamadas = servidorFalso([], { listaStatus: 503 });
    const r = await garantirInstanciaDaLoja("flycontrol-loja", "loja-1");
    expect(r.ok).toBe(false);
    expect(chamadas.some((c) => c.url.endsWith("/instance/create"))).toBe(false);
  });

  it("o limite padrão é o plano contratado: 100 aparelhos", () => {
    expect(limiteDeInstancias()).toBe(100);
  });
});

describe("token de outro servidor", () => {
  it("só 401 conta como 'token não é deste servidor'", () => {
    expect(
      tokenNaoReconhecido({ ok: false, erro: "x", status: 401, podeTentarDeNovo: false }),
    ).toBe(true);
    // Lentidão e queda NÃO podem ser confundidas com token inválido: isso
    // faria a plataforma recriar o aparelho de quem estava funcionando.
    for (const status of [500, 502, 503, 429, undefined]) {
      expect(tokenNaoReconhecido({ ok: false, erro: "x", status, podeTentarDeNovo: true })).toBe(
        false,
      );
    }
    expect(tokenNaoReconhecido({ ok: true, dados: {} })).toBe(false);
  });

  it("o preparo só troca de aparelho quando o token foi recusado (401)", () => {
    const codigo = readFileSync(
      join(process.cwd(), "src/lib/whatsapp/provisionar.server.ts"),
      "utf8",
    );
    const posChecagem = codigo.indexOf("if (!tokenNaoReconhecido(s)) return");
    const posCriacao = codigo.indexOf("garantirInstanciaDaLoja(nome, tenantId)");
    expect(posChecagem).toBeGreaterThan(0);
    expect(posCriacao).toBeGreaterThan(posChecagem);
  });
});

describe("a porta de suporte do WhatsApp", () => {
  const codigo = readFileSync(join(process.cwd(), "src/routes/api/whatsapp.servidor.ts"), "utf8");

  it("a migração em lote só abre com a chave de administrador", () => {
    expect(codigo).toMatch(
      /confere\(process\.env\.UAZAPI_ADMIN_TOKEN, request\.headers\.get\("admintoken"\)\)/,
    );
  });

  it("a saúde usa uma chave própria, que não é a de administrador", () => {
    expect(codigo).toContain("process.env.WHATSAPP_MONITOR_SECRET");
  });

  it("nunca devolve token de aparelho", () => {
    const provisionar = readFileSync(
      join(process.cwd(), "src/lib/whatsapp/provisionar.server.ts"),
      "utf8",
    );
    const tipoItem = provisionar.slice(provisionar.indexOf("export type ItemMigracao"));
    expect(tipoItem.slice(0, tipoItem.indexOf("};"))).not.toMatch(/token/i);
  });
});
