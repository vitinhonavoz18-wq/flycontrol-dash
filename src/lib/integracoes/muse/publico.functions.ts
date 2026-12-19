/**
 * Leituras públicas da prévia e do convite. Não usam a chave do Muse: o
 * token do link é o passe, como o canhoto de uma comanda — quem tem o papel
 * vê aquela mesa, e só ela. Token vencido, trocado ou usado não mostra nada.
 */
import { createServerFn } from "@tanstack/react-start";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { lerConvitePublico, lerPreviaPublica } from "./demonstracoes.server";
import type { Db } from "./db";

const token = (d: { token?: unknown }) => {
  const t = String(d?.token ?? "");
  return { token: /^[A-Za-z0-9_-]{43}$/.test(t) ? t : "" };
};

export const lerPrevia = createServerFn({ method: "GET" })
  .inputValidator(token)
  .handler(async ({ data }) =>
    data.token ? lerPreviaPublica(supabaseAdmin as unknown as Db, data.token) : null,
  );

export const lerConvite = createServerFn({ method: "GET" })
  .inputValidator(token)
  .handler(async ({ data }) =>
    data.token ? lerConvitePublico(supabaseAdmin as unknown as Db, data.token) : null,
  );
