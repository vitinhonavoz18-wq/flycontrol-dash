import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { atenderMuse } from "@/lib/integracoes/muse/api.server";
import { enderecoPublicoDoPainel } from "@/lib/integracoes/muse/enderecoPublico";

/**
 * Porta da integração Muse: /api/integrations/muse/v1/*
 *
 * Toda a conferência (chave, permissão, loja, Idempotency-Key, limite por
 * minuto) acontece dentro de `atenderMuse`, antes de qualquer leitura ou
 * escrita com a chave de serviço. Ver `src/lib/integracoes/muse/api.server.ts`
 * e o guia `docs/INTEGRACAO-MUSE.md`.
 *
 * Sem CORS de propósito: quem chama é o servidor do Muse, não um navegador.
 */
async function atender({ request }: { request: Request }) {
  return atenderMuse(request, {
    db: supabaseAdmin as never,
    baseUrl: enderecoPublicoDoPainel(request),
  });
}

export const Route = createFileRoute("/api/integrations/muse/v1/$")({
  server: {
    handlers: {
      GET: atender,
      POST: atender,
      PATCH: atender,
      OPTIONS: atender,
    },
  },
});
