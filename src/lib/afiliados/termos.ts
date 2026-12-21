/**
 * As regras do programa de consultores FlyDelivery, em texto. Puro: sem
 * React, sem rede.
 *
 * Os números (percentual, mínimo, dias de repasse, prazo do link) e a base
 * da comissão saem das configurações do programa no banco. Se a equipe
 * mudar uma regra no admin, o texto muda junto — o regulamento nunca promete
 * algo diferente do que o sistema calcula. É como o cardápio que puxa o
 * preço do caixa: não existe "preço da placa" e "preço do caixa".
 *
 * Mudou o SENTIDO de uma regra (não só um número)? Troque a versão em
 * `TERMOS_DO_AFILIADO_VERSAO` (validacao.ts): cada consultor fica com o
 * registro da versão que aceitou.
 */

import type { BaseDaComissao } from "./admin";
import { nosDias, porcentagemDeBps, reais, type RegrasPublicas } from "./validacao";

/** Sobre o que a comissão incide, conforme a base escolhida no admin. */
export const BASE_NAS_REGRAS: Record<BaseDaComissao, string> = {
  cents_usage:
    "a cobrança por pedido que a loja indicada paga ao FlyDelivery. A mensalidade dos planos de valor fixo e a taxa de adesão não entram na conta",
  recurring:
    "a mensalidade e a cobrança por pedido que a loja indicada paga ao FlyDelivery, incluindo o primeiro pagamento adiantado do Premium (o mês, ou o ano inteiro no plano anual). A taxa de adesão, cobrada uma vez só, não entra na conta",
  invoice_total:
    "tudo o que a loja indicada paga ao FlyDelivery: mensalidade, cobrança por pedido e taxa de adesão, incluindo o primeiro pagamento adiantado do Premium",
};

/**
 * A promoção do cliente: desconto na mensalidade do Premium Mensal para
 * quem assina pelo link do consultor. Só entra no texto quando o banco
 * diz que está ligada — desligada, os termos não prometem nada.
 */
function regraDoDesconto(r: RegrasPublicas | null | undefined): string | null {
  if (!r?.desconto_ligado || !r.desconto_bps) return null;
  const percentual = porcentagemDeBps(r.desconto_bps);
  const duracao =
    r.desconto_cobrancas == null
      ? "em todas as renovações, enquanto a assinatura estiver ativa"
      : r.desconto_cobrancas === 1
        ? "na primeira cobrança"
        : `nas primeiras ${r.desconto_cobrancas} cobranças`;
  return (
    `Quem assinar o Premium Mensal pelo seu link ganha ${percentual} de desconto na mensalidade, ${duracao}. ` +
    "O desconto não vale no Premium Anual nem acumula com outra promoção, e acaba se a assinatura for cancelada. " +
    "Sua comissão sai sobre o valor que a loja de fato pagou, já com o desconto."
  );
}

function liberacao(dias: number | null | undefined): string {
  if (!dias) return "A comissão fica disponível assim que o pagamento da loja é confirmado.";
  return `A comissão fica disponível ${dias} ${dias === 1 ? "dia" : "dias"} depois do pagamento da loja.`;
}

/**
 * A lista de regras que o consultor lê antes de aceitar. Sem as regras do
 * banco (ainda carregando), devolve o texto sem números — melhor um texto
 * sem número do que um número errado.
 */
export function regrasDoPrograma(r: RegrasPublicas | null | undefined): string[] {
  const percentual = r ? porcentagemDeBps(r.comissao_bps) : "um percentual";
  const base =
    r?.comissao_base && BASE_NAS_REGRAS[r.comissao_base]
      ? BASE_NAS_REGRAS[r.comissao_base]
      : "o que a loja indicada paga ao FlyDelivery";
  const duracao = r?.comissao_meses
    ? `, por até ${r.comissao_meses} ${r.comissao_meses === 1 ? "mês" : "meses"} contados do cadastro da loja`
    : ", sem prazo para acabar";
  const prazoDoLink =
    r && r.dias_do_link
      ? `, desde que a loja crie a conta em até ${r.dias_do_link} dias depois do clique`
      : ", sem prazo para expirar";
  const dias = r ? nosDias(r.dias_de_repasse) : "nos dias de repasse";
  const minimo = r ? reais(r.saque_minimo_cents) : "o valor mínimo";

  const regras = [
    `A comissão é de ${percentual} sobre ${base}.`,
    `A comissão é recorrente: vale mês a mês, enquanto a loja estiver ativa e pagando${duracao}.`,
    "Só conta o que a loja de fato pagou. Fatura em aberto, atrasada ou cancelada não gera comissão.",
    "Não existe ganho fixo nem garantido. O valor depende das lojas que você indicar e do que elas pagarem.",
    "Se um pagamento for devolvido à loja (estorno), a comissão daquele pagamento é revertida. Se ela já tinha sido repassada, o valor é descontado dos próximos repasses. Nada é apagado: tudo fica no seu extrato.",
    `Cada loja fica com um consultor só: vale o primeiro link válido que o dono da loja clicou${prazoDoLink}. Depois disso, a loja não muda de consultor. A única exceção é uma troca feita pela equipe FlyDelivery, com motivo registrado; o que a loja já gerou continua com quem a trouxe.`,
    "Não vale indicar a si mesmo nem uma loja que você administra.",
  ];
  const desconto = regraDoDesconto(r);
  if (desconto) regras.push(desconto);
  if (!r || r.aprovacao_manual) {
    regras.push("Todo cadastro de consultor passa por análise da equipe antes de liberar o link.");
  }
  regras.push(
    "Consultor suspenso ou bloqueado não gera comissão nem recebe repasse. Faturas pagas nesse período não geram comissão depois.",
    liberacao(r?.dias_para_liberar),
    `O repasse é feito ${dias} de cada mês: o sistema junta o seu saldo liberado e a equipe FlyDelivery faz o Pix na chave cadastrada no seu portal. Você não precisa pedir.`,
    `Saldo abaixo de ${minimo} fica guardado e soma no repasse seguinte. Sem chave Pix cadastrada, o repasse espera até você cadastrar.`,
    "A equipe pode mudar estas regras. Mudança de percentual vale só para as comissões seguintes; as que já existem mantêm o percentual do dia em que nasceram.",
  );
  return regras;
}
