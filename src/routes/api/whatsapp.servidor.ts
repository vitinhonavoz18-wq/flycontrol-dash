import { createFileRoute } from "@tanstack/react-router";
import { migrarLojasParaServidorAtual, saudeDoWhatsApp } from "@/lib/whatsapp/provisionar.server";

/**
 * A porta de suporte do WhatsApp da plataforma: "como está o servidor?" e
 * "passe todas as lojas para o servidor novo".
 *
 * DUAS CHAVES DIFERENTES, DE PROPÓSITO
 *
 *   GET  (saúde, só leitura)  → cabeçalho `x-whatsapp-monitor-secret`
 *                                (WHATSAPP_MONITOR_SECRET). Pode ficar no n8n,
 *                                que confere a saúde de tempos em tempos.
 *   POST (migração em lote)   → cabeçalho `admintoken` igual ao
 *                                UAZAPI_ADMIN_TOKEN. Quem já tem a chave mestra
 *                                da UAZAPI pode criar aparelhos de qualquer
 *                                jeito; ninguém mais pode. Ela NÃO vai para o
 *                                n8n.
 *
 * É a diferença entre o crachá do vigia, que só olha as câmeras, e a chave do
 * cofre, que fica com o dono.
 *
 * Nenhuma resposta devolve token de aparelho.
 *
 *   GET  /api/whatsapp/servidor
 *   POST /api/whatsapp/servidor   { "aplicar": false }  → ensaio: só lista
 *   POST /api/whatsapp/servidor   { "aplicar": true }   → migra de verdade
 */

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

/** Comparação em tempo constante (o tempo de resposta não entrega o segredo). */
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function confere(esperado: string | undefined, recebido: string | null): boolean {
  const e = (esperado || "").trim();
  const r = (recebido || "").trim();
  return Boolean(e) && Boolean(r) && timingSafeEqual(e, r);
}

export const Route = createFileRoute("/api/whatsapp/servidor")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        if (!(process.env.WHATSAPP_MONITOR_SECRET || "").trim()) {
          return json({ error: "not_configured" }, 503);
        }
        if (
          !confere(
            process.env.WHATSAPP_MONITOR_SECRET,
            request.headers.get("x-whatsapp-monitor-secret"),
          )
        ) {
          return json({ error: "unauthorized" }, 401);
        }
        const saude = await saudeDoWhatsApp();
        const saudavel = saude.servidorNoAr && saude.chaveAdminValida && !saude.pertoDoLimite;
        // 503 quando há problema: um monitor que só olha o código de status
        // já sabe que precisa avisar alguém.
        return json({ saudavel, ...saude }, saudavel ? 200 : 503);
      },

      POST: async ({ request }) => {
        if (!confere(process.env.UAZAPI_ADMIN_TOKEN, request.headers.get("admintoken"))) {
          return json({ error: "unauthorized" }, 401);
        }
        let corpo: { aplicar?: unknown } = {};
        try {
          corpo = (await request.json()) as { aplicar?: unknown };
        } catch {
          corpo = {};
        }
        const r = await migrarLojasParaServidorAtual(corpo.aplicar === true);
        if (!r.ok) return json({ ok: false, erro: r.erro }, 502);
        const falhas = r.itens.filter((i) => i.situacao === "falhou").length;
        return json(
          {
            ok: falhas === 0,
            aplicado: corpo.aplicar === true,
            total: r.itens.length,
            falhas,
            itens: r.itens,
          },
          falhas ? 207 : 200,
        );
      },
    },
  },
});
