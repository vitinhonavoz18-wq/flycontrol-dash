/**
 * "Esta loja está parada porque o teste grátis acabou?" — pergunta única para
 * todas as portas de entrada de pedido.
 */

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { asBillingDb } from "./supabaseBridge";

/** O que o CONSUMIDOR lê. Neutro de propósito: não fala de plano nem de cobrança. */
export const MENSAGEM_LOJA_INDISPONIVEL =
  "Este estabelecimento está temporariamente indisponível para novos pedidos. Tente novamente mais tarde.";

/**
 * Na dúvida (banco fora, regra ainda não instalada) responde NÃO: uma falha de
 * leitura nunca fecha a loja de quem está vendendo. Se a loja estiver mesmo
 * parada, o próprio banco recusa a gravação do pedido logo adiante.
 */
export async function lojaPausadaPorTeste(companyId: string): Promise<boolean> {
  try {
    const { data, error } = await asBillingDb(supabaseAdmin).rpc("store_trial_blocked", {
      p_company_id: companyId,
    });
    return !error && data === true;
  } catch {
    return false;
  }
}
