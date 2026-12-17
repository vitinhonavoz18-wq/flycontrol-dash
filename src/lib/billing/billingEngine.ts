/**
 * Motor de cobrança da FlyControl.
 *
 * Funções puras: recebem o estado do ciclo e devolvem o cálculo. Nada de
 * React, nada de rede, nada de data implícita — o que entra determina o que
 * sai, e por isso dá para testar cada regra comercial isoladamente.
 *
 * O frontend pode usar estas funções para MOSTRAR estimativas. O valor
 * oficial de uma fatura é sempre calculado no servidor, sobre dados lidos do
 * banco — nunca sobre números enviados pelo navegador.
 */

import { descontoDeIndicacaoCents, itemDoDescontoDeIndicacao } from "./descontoDeIndicacao";
import { assertCents, multiplyCents, sumCents, type Cents } from "./money";
import {
  POLITICA_CENTS_V2,
  custoTotalCents,
  distribuirPorFaixa,
  faixaDoPedido,
} from "./centsTiers";
import { getPlanPricing, type BillingModel, type PlanCode } from "./plans";

// ---------------------------------------------------------------------------
// Pedido faturável
// ---------------------------------------------------------------------------

/**
 * Status em que o pedido já entrou no fluxo operacional real.
 *
 * `novo` fica de fora de propósito: um pedido recém-chegado ainda pode ser
 * recusado, e cobrar por ele seria cobrar por algo que não virou operação.
 * A contagem começa quando o estabelecimento aceita — que no FlyControl é a
 * transição para `preparando`.
 *
 * Os valores em inglês e as variantes legadas existem porque pedidos entram
 * por integrações externas que não seguem o vocabulário interno.
 */
export const BILLABLE_STATUSES: ReadonlySet<string> = new Set([
  "preparando",
  "saiu",
  "saiu_entrega",
  "pronto",
  "entregue",
  "concluido",
  "ready",
  "delivered",
  "completed",
]);

/** Status que nunca geram cobrança, mesmo que já tenham sido faturáveis antes. */
const NON_BILLABLE_STATUSES = new Set([
  "novo",
  "pendente",
  "cancelado",
  "cancelled",
  "canceled",
  "deleted",
  "recusado",
  "rejected",
]);

export type BillableOrderInput = {
  status: string | null | undefined;
  /** Marcação explícita de pedido de teste/demonstração. */
  is_test?: boolean | null;
  /** Escape hatch auditável para excluir um pedido específico da cobrança. */
  is_billable_override?: boolean | null;
  total?: number | string | null;
  items?: unknown;
  customer_name?: string | null;
};

/**
 * Decide se um pedido conta para a cobrança por uso.
 *
 * Ponto único da regra: se um dia a definição comercial mudar, muda aqui e em
 * nenhum outro lugar.
 */
export function isBillableOrder(order: BillableOrderInput): boolean {
  // A marcação explícita vence qualquer heurística, nos dois sentidos.
  if (order.is_billable_override === false) return false;
  if (order.is_test === true) return false;

  const status = String(order.status ?? "")
    .trim()
    .toLowerCase();
  if (!status) return false;
  if (NON_BILLABLE_STATUSES.has(status)) return false;
  if (!BILLABLE_STATUSES.has(status)) return false;

  // Pedidos-fantasma: o site cria um registro vazio ao abrir uma sessão de
  // mesa. Total zero, sem itens e sem cliente identificado não é operação.
  const total = Number(order.total ?? 0);
  const itemCount = Array.isArray(order.items) ? order.items.length : 0;
  const hasCustomer = !!order.customer_name && order.customer_name !== "Cliente Site";
  if (total === 0 && itemCount === 0 && !hasCustomer) return false;

  return true;
}

// ---------------------------------------------------------------------------
// Preço vigente do ciclo
// ---------------------------------------------------------------------------

export type CycleInput = {
  planCode: PlanCode;
  /**
   * Preço unitário CONGELADO na abertura do ciclo. Nunca é recalculado
   * durante o ciclo: é isso que impede alteração retroativa.
   */
  unitPriceCents: Cents;
  promotionThresholdOrders: number;
  /** Pedidos faturáveis contados por eventos de uso, não por um contador solto. */
  billableOrderCount: number;
  /**
   * `true` quando a taxa de cadastro JÁ foi faturada em algum ciclo anterior.
   * Deriva de item de fatura existente, e não do número do ciclo — um ciclo
   * pode ser reprocessado, mas a taxa continua sendo uma só.
   */
  setupFeeAlreadyCharged: boolean;
  /**
   * Qual política de preço do CENTS este ciclo contratou.
   *
   * Ausente = a política antiga (um preço só, o congelado em
   * `unitPriceCents`). É o que mantém intacta a conta de todo ciclo que já
   * estava aberto antes das faixas existirem: mudar a regra no meio do mês
   * seria mudar o preço depois de o cliente já ter vendido.
   */
  centsPolicy?: string;
  /**
   * Valor fixo do ciclo CONTRATADO — o `monthly_fee_cents` da versão de preço
   * gravada na assinatura (R$ 375,00 para quem contratou antes, R$ 89,90 ou
   * R$ 598,80 para quem contrata agora).
   *
   * O fechamento de ciclo SEMPRE informa este valor, lido do banco. Ele
   * existe porque o catálogo (`PLAN_PRICING`) muda quando o preço de tabela
   * muda, e cobrar pelo catálogo seria reajustar todo assinante antigo no
   * dia da troca de preço — como reimprimir a comanda de um cliente que já
   * pediu com o cardápio novo.
   *
   * Ausente só em estimativas de tela; aí vale o catálogo.
   */
  contractedCycleFeeCents?: Cents;
  /**
   * Desconto de indicação de consultor, em pontos-base (4000 = 40%), sobre o
   * valor fixo do Premium. Quem decide é o banco (`afiliado_desconto_premium`);
   * com o programa desligado ele responde 0. Ausente = sem desconto.
   */
  referralDiscountBps?: number;
};

export type CycleTotals = {
  billingModel: BillingModel;
  unitPriceCents: Cents;
  billableOrderCount: number;
  /** Consumo: pedidos × preço unitário. Zero em plano mensal fixo. */
  usageAmountCents: Cents;
  setupFeeAmountCents: Cents;
  monthlyFeeAmountCents: Cents;
  discountAmountCents: Cents;
  /** Pontos-base do desconto de indicação aplicado (0 = nenhum). */
  discountBps?: number;
  totalAmountCents: Cents;
  /** A política de faixas usada, quando houve. Vira o detalhe da fatura. */
  centsPolicy?: string;
  /** Se o ciclo atingiu a meta e libera o preço promocional para o PRÓXIMO. */
  qualifiedForNextCycle: boolean;
};

/**
 * Calcula os totais de um ciclo.
 *
 * O preço unitário usado é o do ciclo, congelado na abertura. Atingir a meta
 * durante o ciclo NÃO barateia o próprio ciclo — só o seguinte.
 */
/** A política de faixas que vale para este ciclo, ou `null` se ele não usa faixas. */
function politicaDoCiclo(usageBased: boolean, centsPolicy?: string) {
  return usageBased && centsPolicy === POLITICA_CENTS_V2.versao ? POLITICA_CENTS_V2 : null;
}

/**
 * Quanto os PEDIDOS de um ciclo custam — a "cobrança por pedido" propriamente
 * dita, sem mensalidade nem taxa de cadastro.
 *
 * POR QUE ISSO É UMA FUNÇÃO SEPARADA
 *
 * Esta é a única conta que transforma "quantos pedidos" em "quantos reais".
 * A fatura da loja usa ela, e o total da plataforma (Insights Globais) usa a
 * MESMA. Se cada tela fizesse sua própria conta, um dia a loja veria R$ 0,60,
 * a fatura cobraria R$ 0,60 e o painel do administrador somaria R$ 0,70 —
 * dois cadernos para a mesma pergunta sempre acabam discordando.
 *
 * Em plano mensal fixo o pedido é métrica, não dinheiro: devolve zero.
 *
 * Com faixas, a conta é progressiva, como conta de luz: os primeiros 100
 * pedidos custam R$ 0,70 cada, os seguintes R$ 0,60, e assim por diante.
 * Quem fez 600 pedidos NÃO paga R$ 0,40 nos 600.
 *
 * Sem faixas (regra antiga), é o preço congelado do ciclo vezes a quantidade.
 */
export function consumoDoCicloCents(input: {
  usageBased: boolean;
  unitPriceCents: Cents;
  billableOrderCount: number;
  centsPolicy?: string;
}): Cents {
  if (!input.usageBased) return 0;
  const politica = politicaDoCiclo(true, input.centsPolicy);
  return politica
    ? custoTotalCents(politica, input.billableOrderCount)
    : multiplyCents(input.unitPriceCents, input.billableOrderCount);
}

export function calculateCycle(input: CycleInput): CycleTotals {
  const pricing = getPlanPricing(input.planCode);
  const unitPriceCents = assertCents(input.unitPriceCents, "unitPriceCents");

  if (!Number.isSafeInteger(input.billableOrderCount) || input.billableOrderCount < 0) {
    throw new Error(`[billing] billableOrderCount inválido: ${String(input.billableOrderCount)}`);
  }

  const isUsageBased = pricing.billingModel === "usage_per_order";

  const politicaDeFaixas = politicaDoCiclo(isUsageBased, input.centsPolicy);

  const usageAmountCents = consumoDoCicloCents({
    usageBased: isUsageBased,
    unitPriceCents,
    billableOrderCount: input.billableOrderCount,
    centsPolicy: input.centsPolicy,
  });

  const setupFeeAmountCents =
    !input.setupFeeAlreadyCharged && pricing.setupFeeCents > 0 ? pricing.setupFeeCents : 0;

  const monthlyFeeAmountCents =
    pricing.billingModel === "monthly_fixed"
      ? assertCents(
          input.contractedCycleFeeCents ?? pricing.cycleFeeCents,
          "contractedCycleFeeCents",
        )
      : 0;

  // Único desconto que existe: o de indicação de consultor, sobre o valor
  // fixo do Premium. Nunca sobre pedidos nem sobre a taxa de cadastro.
  const discountAmountCents =
    pricing.billingModel === "monthly_fixed"
      ? descontoDeIndicacaoCents(monthlyFeeAmountCents, input.referralDiscountBps)
      : 0;

  const totalAmountCents = sumCents(
    usageAmountCents,
    setupFeeAmountCents,
    monthlyFeeAmountCents,
    -discountAmountCents,
  );

  return {
    billingModel: pricing.billingModel,
    unitPriceCents,
    billableOrderCount: input.billableOrderCount,
    centsPolicy: politicaDeFaixas?.versao,
    usageAmountCents,
    setupFeeAmountCents,
    monthlyFeeAmountCents,
    discountAmountCents,
    discountBps: discountAmountCents > 0 ? input.referralDiscountBps : 0,
    totalAmountCents,
    // Com faixas, a promoção antiga NÃO existe mais.
    //
    // A regra velha dava R$ 0,45 no mês seguinte a quem batesse 500 pedidos.
    // Se ela continuasse rodando por baixo, o ciclo novo abriria marcado como
    // promocional e guardaria R$ 0,45 na ficha — um preço que a conta das
    // faixas nunca usa, mas que apareceria em tela e em relatório. É a
    // etiqueta antiga esquecida no produto depois da troca de preço: ninguém
    // cobra por ela, mas todo mundo que passa lê e pergunta.
    //
    // Nas faixas todo ciclo começa do zero, na primeira faixa. O desconto se
    // conquista dentro do mês e não é herdado pelo mês seguinte.
    qualifiedForNextCycle: politicaDeFaixas ? false : qualifiesForPromotion(input),
  };
}

/**
 * A meta foi atingida?
 *
 * Só planos por uso com meta configurada podem qualificar. O PREMIUM nunca
 * qualifica porque não tem promoção por volume.
 */
export function qualifiesForPromotion(input: {
  planCode: PlanCode;
  promotionThresholdOrders: number;
  billableOrderCount: number;
}): boolean {
  const pricing = getPlanPricing(input.planCode);
  if (pricing.billingModel !== "usage_per_order") return false;
  if (input.promotionThresholdOrders <= 0) return false;
  return input.billableOrderCount >= input.promotionThresholdOrders;
}

/**
 * Preço unitário com que o PRÓXIMO ciclo abre.
 *
 * Com faixas (CENTS V2): sempre o preço da primeira faixa. Cada mês recomeça
 * na largada — é o cartão de fidelidade que zera quando vira o mês.
 *
 * Regra antiga (V1), mantida só para quem ainda não entrou nas faixas:
 * - Atingiu a meta neste ciclo  → próximo ciclo a R$ 0,45.
 * - Não atingiu                 → próximo ciclo a R$ 0,70, mesmo que este
 *                                 ciclo esteja no preço promocional.
 */
export function determineNextCycleUnitPrice(input: {
  planCode: PlanCode;
  qualifiedForNextCycle: boolean;
  centsPolicy?: string;
}): Cents {
  const pricing = getPlanPricing(input.planCode);
  if (pricing.billingModel !== "usage_per_order") return 0;
  if (input.centsPolicy === POLITICA_CENTS_V2.versao) {
    return faixaDoPedido(POLITICA_CENTS_V2, 1).precoCents;
  }
  return input.qualifiedForNextCycle
    ? pricing.promotionalOrderUnitPriceCents
    : pricing.defaultOrderUnitPriceCents;
}

/** Preço unitário do primeiro ciclo de uma assinatura nova. */
export function initialUnitPriceCents(planCode: PlanCode): Cents {
  return getPlanPricing(planCode).defaultOrderUnitPriceCents;
}

// ---------------------------------------------------------------------------
// Itens da fatura
// ---------------------------------------------------------------------------

export type InvoiceItemDraft = {
  itemType: "monthly_fee" | "setup_fee" | "usage" | "discount";
  description: string;
  quantity: number;
  unitAmountCents: Cents;
  totalAmountCents: Cents;
  /** Vai para `invoice_items.metadata` (ex.: a origem de um desconto). */
  metadata?: Record<string, unknown>;
};

/**
 * Traduz os totais de um ciclo em linhas de fatura.
 *
 * Item de valor zero não é emitido: uma fatura CENTS não deve exibir
 * "Mensalidade R$ 0,00", nem uma fatura PREMIUM exibir consumo.
 */
export function buildInvoiceItems(planCode: PlanCode, totals: CycleTotals): InvoiceItemDraft[] {
  const pricing = getPlanPricing(planCode);
  const items: InvoiceItemDraft[] = [];

  if (totals.monthlyFeeAmountCents > 0) {
    items.push({
      itemType: "monthly_fee",
      // "Anuidade" no anual: a linha da fatura precisa dizer que aquele valor
      // vale por 12 meses, e não parecer uma mensalidade de R$ 598,80.
      description:
        pricing.billingIntervalMonths === 12
          ? `Anuidade do plano ${pricing.name} (12 meses)`
          : `Mensalidade do plano ${pricing.name}`,
      quantity: 1,
      unitAmountCents: totals.monthlyFeeAmountCents,
      totalAmountCents: totals.monthlyFeeAmountCents,
    });
  }

  if (totals.setupFeeAmountCents > 0) {
    items.push({
      itemType: "setup_fee",
      description: `Taxa única de cadastro do plano ${pricing.name}`,
      quantity: 1,
      unitAmountCents: totals.setupFeeAmountCents,
      totalAmountCents: totals.setupFeeAmountCents,
    });
  }

  if (totals.billingModel === "usage_per_order" && totals.billableOrderCount > 0) {
    // Com faixas, a fatura sai discriminada: uma linha por faixa usada. Uma
    // linha só, com um preço médio, faria o cliente conferir a conta e não
    // conseguir refazê-la — é o tipo de fatura que gera ligação para o
    // suporte.
    if (totals.centsPolicy === POLITICA_CENTS_V2.versao) {
      for (const pedaco of distribuirPorFaixa(POLITICA_CENTS_V2, totals.billableOrderCount)) {
        const ate = pedaco.faixa.ate === null ? "+" : `–${pedaco.faixa.ate}`;
        items.push({
          itemType: "usage",
          description: `Pedidos ${pedaco.faixa.de}${ate} (${pedaco.faixa.rotulo})`,
          quantity: pedaco.quantidade,
          unitAmountCents: pedaco.faixa.precoCents,
          totalAmountCents: pedaco.subtotalCents,
        });
      }
    } else {
      items.push({
        itemType: "usage",
        description: "Pedidos válidos no ciclo",
        quantity: totals.billableOrderCount,
        unitAmountCents: totals.unitPriceCents,
        totalAmountCents: totals.usageAmountCents,
      });
    }
  }

  if (totals.discountAmountCents > 0) {
    items.push(itemDoDescontoDeIndicacao(totals.discountAmountCents, totals.discountBps ?? 0));
  }

  return items;
}

// ---------------------------------------------------------------------------
// Idempotência
// ---------------------------------------------------------------------------

/**
 * Chave que identifica unicamente "este pedido, contado neste ciclo".
 *
 * Vai para uma restrição UNIQUE no banco: reprocessar a mesma entrada é um
 * conflito silencioso em vez de uma cobrança duplicada. A proteção real está
 * no banco — esta função só monta a chave.
 */
export function usageIdempotencyKey(billingCycleId: string, orderId: string): string {
  return `order_billable:${billingCycleId}:${orderId}`;
}

// ---------------------------------------------------------------------------
// Ciclo mensal
// ---------------------------------------------------------------------------

/**
 * Início do próximo ciclo: mesmo dia do mês seguinte, ancorado na data de
 * ativação e não no mês civil.
 *
 * Quando o dia âncora não existe no mês seguinte (29, 30 ou 31 caindo em
 * fevereiro), o próximo ciclo começa no primeiro dia do mês subsequente. A
 * alternativa — encurtar para o último dia do mês — deixaria esse último dia
 * sem pertencer a ciclo nenhum, e um pedido feito nele não seria cobrado.
 */
export function computeNextCycleStart(cycleStart: Date): Date {
  const year = cycleStart.getUTCFullYear();
  const month = cycleStart.getUTCMonth();
  const day = cycleStart.getUTCDate();

  const daysInNextMonth = new Date(Date.UTC(year, month + 2, 0)).getUTCDate();

  return day > daysInNextMonth
    ? new Date(Date.UTC(year, month + 2, 1))
    : new Date(Date.UTC(year, month + 1, day));
}

/**
 * Fim do ciclo: o último instante antes do próximo começar.
 *
 * Derivar o fim do início do próximo garante que os ciclos sejam contíguos e
 * sem sobreposição — nenhum instante fica de fora nem é contado duas vezes.
 */
export function computeCycleEnd(cycleStart: Date): Date {
  return new Date(computeNextCycleStart(cycleStart).getTime() - 1);
}
