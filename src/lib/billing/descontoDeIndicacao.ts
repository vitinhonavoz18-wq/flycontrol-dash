/**
 * Desconto no Premium para a loja que chegou pelo link de um consultor
 * FlyDelivery. Funções puras: nada de banco, nada de rede.
 *
 * NASCE DESLIGADO. Quem decide se vale, quanto vale e por quantas cobranças
 * é o banco (`afiliado_desconto_premium`), a partir da configuração do
 * programa. Enquanto a chave estiver desligada, o banco responde 0 e toda
 * conta daqui devolve o preço cheio — a cobrança fica exatamente como era.
 *
 * O desconto incide só sobre o valor fixo do Premium (mensalidade ou
 * anuidade). A comissão do consultor sai do que a loja de fato pagou, então
 * ela já nasce sobre o valor com desconto, sem conta extra.
 */

import type { InvoiceItemDraft } from "./billingEngine";
import type { Cents } from "./money";

/** Marca gravada na linha da fatura: é por ela que o banco conta os usos. */
export const ORIGEM_DO_DESCONTO = "indicacao_consultor";

/** Pontos-base válidos: 0 a 10.000 (0% a 100%). Qualquer outra coisa vira 0. */
function bpsValido(bps: number | null | undefined): number {
  const n = Number(bps ?? 0);
  if (!Number.isInteger(n) || n <= 0) return 0;
  return Math.min(n, 10_000);
}

/**
 * Quanto se desconta de um valor, em centavos. Arredonda PARA BAIXO: na
 * dúvida de um centavo, o desconto é um centavo menor, nunca maior que o
 * anunciado.
 */
export function descontoDeIndicacaoCents(valorCents: Cents, bps: number | null | undefined): Cents {
  const valor = Number(valorCents);
  if (!Number.isSafeInteger(valor) || valor <= 0) return 0;
  const taxa = bpsValido(bps);
  if (taxa === 0) return 0;
  return Math.floor((valor * taxa) / 10_000);
}

/** O que a loja paga depois do desconto. */
export function valorComDescontoDeIndicacao(
  valorCents: Cents,
  bps: number | null | undefined,
): Cents {
  return Math.max(0, Number(valorCents) - descontoDeIndicacaoCents(valorCents, bps));
}

/** "Desconto de indicação de consultor (40%)". */
export function descricaoDoDesconto(bps: number): string {
  const pct = (bpsValido(bps) / 100).toLocaleString("pt-BR", { maximumFractionDigits: 2 });
  return `Desconto de indicação de consultor (${pct}%)`;
}

/** A linha da fatura: valor negativo, com a marca de origem para o banco contar. */
export function itemDoDescontoDeIndicacao(descontoCents: Cents, bps: number): InvoiceItemDraft {
  return {
    itemType: "discount",
    description: descricaoDoDesconto(bps),
    quantity: 1,
    unitAmountCents: -descontoCents,
    totalAmountCents: -descontoCents,
    metadata: { origem: ORIGEM_DO_DESCONTO, bps: bpsValido(bps) },
  };
}
