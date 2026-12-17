/**
 * Pergunta ao banco se esta loja tem direito ao desconto de indicação de
 * consultor neste Premium. Servidor apenas.
 *
 * O banco (`afiliado_desconto_premium`) responde em pontos-base: 0 quando o
 * desconto está desligado, quando o plano não é Premium, quando a loja não
 * veio pelo link de um consultor ou quando ela já usou as cobranças com
 * desconto a que tinha direito.
 *
 * Qualquer falha vira 0: na dúvida, cobra-se o preço normal — nunca se
 * deixa de emitir uma fatura por causa do desconto.
 */

import { isPremiumPlanCode } from "./plans";

type ComRpc = {
  rpc: (
    fn: string,
    args?: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
};

export async function descontoDeIndicacaoDoBanco(
  db: ComRpc,
  companyId: string,
  planCode: string | null | undefined,
): Promise<number> {
  if (!isPremiumPlanCode(planCode)) return 0;
  try {
    const { data, error } = await db.rpc("afiliado_desconto_premium", {
      p_company_id: companyId,
      p_plan_code: planCode,
    });
    if (error) {
      console.warn(`[desconto] consulta falhou para ${companyId}: ${error.message}`);
      return 0;
    }
    const bps = Number(data ?? 0);
    return Number.isInteger(bps) && bps > 0 ? Math.min(bps, 10_000) : 0;
  } catch (erro) {
    console.warn(`[desconto] consulta falhou para ${companyId}:`, erro);
    return 0;
  }
}
