/**
 * A rotina dos dias de repasse (10 e 20) no admin: o passo a passo, o
 * lembrete da véspera e o aviso de "Pix feito" ao consultor. Puro: sem
 * React, sem rede.
 *
 * O sistema monta os repasses sozinho às 4h do dia. O Pix é feito por
 * gente, no banco. É como o fechamento do caixa: a máquina soma, mas alguém
 * confere, paga o motoboy e anota no caderno — e precisa ser lembrado na
 * véspera para não esquecer.
 */

import type { PrevisaoDeRepasse, ResumoAdmin } from "./admin";
import { primeiroNome } from "./boasVindas";
import { reais } from "./validacao";

/** Endereço do extrato de repasses do consultor no portal. */
export const EXTRATO_DE_REPASSES = "https://flydelivery.app/affiliates/dashboard/withdrawals";

/** O dia de hoje no calendário de Brasília (o Brasil não tem mais horário de verão). */
function diaEmBrasilia(agora: Date, somarDias = 0): { ano: number; mes: number; dia: number } {
  const brasilia = new Date(agora.getTime() - 3 * 60 * 60 * 1000 + somarDias * 86_400_000);
  return {
    ano: brasilia.getUTCFullYear(),
    mes: brasilia.getUTCMonth() + 1,
    dia: brasilia.getUTCDate(),
  };
}

function diasValidos(dias: readonly number[] | null | undefined): number[] {
  return (Array.isArray(dias) ? dias : []).filter((d) => Number.isInteger(d) && d >= 1 && d <= 28);
}

/** Hoje (em Brasília) é dia de repasse? */
export function hojeEhDiaDeRepasse(
  dias: readonly number[] | null | undefined,
  agora: Date = new Date(),
): boolean {
  return diasValidos(dias).includes(diaEmBrasilia(agora).dia);
}

/** Se amanhã (em Brasília) é dia de repasse, a data dele ("10/01"); senão `null`. */
export function vesperaDeRepasse(
  dias: readonly number[] | null | undefined,
  agora: Date = new Date(),
): string | null {
  const amanha = diaEmBrasilia(agora, 1);
  if (!diasValidos(dias).includes(amanha.dia)) return null;
  return `${String(amanha.dia).padStart(2, "0")}/${String(amanha.mes).padStart(2, "0")}`;
}

type ResumoDaRotina = Pick<
  ResumoAdmin,
  | "saques_em_analise"
  | "saques_em_analise_cents"
  | "saques_a_pagar"
  | "saques_a_pagar_cents"
  | "com_saldo_sem_pix"
  | "dias_de_repasse"
  | "previsao_repasse"
>;

/** "3 consultores · R$ 450,00" — a previsão em uma linha. */
export function textoDaPrevisao(p: PrevisaoDeRepasse | null | undefined): string | null {
  if (!p) return null;
  if (p.consultores <= 0) return "Ninguém atinge o mínimo para receber, por enquanto.";
  return `${p.consultores} ${p.consultores === 1 ? "consultor" : "consultores"} · ${reais(p.valor_cents)}`;
}

/**
 * O lembrete da véspera: aparece no dia 9 e no dia 19 para a conta
 * administrativa. `null` quando amanhã não é dia de repasse.
 */
export function lembreteDaVespera(
  r: ResumoDaRotina | null | undefined,
  agora: Date = new Date(),
): { titulo: string; detalhe: string } | null {
  if (!r) return null;
  const data = vesperaDeRepasse(r.dias_de_repasse, agora);
  if (!data) return null;
  const partes: string[] = [];
  const previsao = textoDaPrevisao(r.previsao_repasse);
  if (previsao) partes.push(`Previsão: ${previsao}`);
  const emAberto = Number(r.previsao_repasse?.com_repasse_em_aberto ?? 0);
  if (emAberto > 0) {
    partes.push(
      `${emAberto} ${emAberto === 1 ? "fica" : "ficam"} de fora por ter repasse anterior ainda não pago`,
    );
  }
  const semPix = Number(r.com_saldo_sem_pix ?? 0);
  if (semPix > 0) partes.push(`${semPix} com saldo e sem chave Pix`);
  return {
    titulo: `Amanhã (${data}) é dia de repasse dos consultores`,
    detalhe: partes.length ? partes.join(" · ") : "Confira a lista de repasses amanhã cedo.",
  };
}

export type PassoDaRotina = {
  titulo: string;
  detalhe: string;
  feito: boolean;
  /** Filtro da lista de repasses que resolve este passo. */
  filtro?: "requested" | "approved" | "paid";
};

/**
 * O passo a passo do dia de repasse, com a situação de cada passo lida do
 * banco. Quem paga não precisa lembrar a ordem: a tela mostra o que falta.
 */
export function passosDaRotina(r: ResumoDaRotina): PassoDaRotina[] {
  const conferir = Number(r.saques_em_analise ?? 0);
  const pagar = Number(r.saques_a_pagar ?? 0);
  const semPix = Number(r.com_saldo_sem_pix ?? 0);
  return [
    {
      titulo: "1. Conferir os repasses montados e aprovar",
      detalhe:
        conferir > 0
          ? `${conferir} para conferir (${reais(Number(r.saques_em_analise_cents ?? 0))}). Confira valor, chave Pix e alertas.`
          : "Nada esperando conferência.",
      feito: conferir === 0,
      filtro: "requested",
    },
    {
      titulo: "2. Fazer o Pix no banco e marcar como pago",
      detalhe:
        pagar > 0
          ? `${pagar} ${pagar === 1 ? "aprovado esperando" : "aprovados esperando"} o Pix (${reais(Number(r.saques_a_pagar_cents ?? 0))}). Marque como pago só depois da transferência, com o comprovante.`
          : "Nenhum aprovado esperando o Pix.",
      feito: pagar === 0 && conferir === 0,
      filtro: "approved",
    },
    {
      titulo: "3. Avisar cada consultor que o Pix foi feito",
      detalhe:
        'Na lista de pagos, o botão "Avisar no WhatsApp" abre a conversa com a mensagem pronta.',
      feito: false,
      filtro: "paid",
    },
    {
      titulo: "4. Resolver pendências para o próximo repasse",
      detalhe:
        semPix > 0
          ? `${semPix} ${semPix === 1 ? "consultor tem" : "consultores têm"} saldo e não cadastrou chave Pix. Peça para cadastrar no portal.`
          : "Nenhum consultor com saldo e sem chave Pix.",
      feito: semPix === 0,
    },
  ];
}

/** A mensagem de "Pix feito" que o consultor recebe no WhatsApp. */
export function mensagemDeRepassePago(d: {
  nome: string;
  valorCents: number;
  referencia?: string | null;
}): string {
  const nome = primeiroNome(d.nome);
  return [
    `${nome ? `Olá, ${nome}!` : "Olá!"} O repasse de ${reais(d.valorCents)} das suas comissões de consultor FlyDelivery foi pago por Pix.`,
    d.referencia ? `Comprovante: ${d.referencia}` : null,
    `O extrato completo está no seu portal: ${EXTRATO_DE_REPASSES}`,
    "Obrigado pela parceria!",
  ]
    .filter(Boolean)
    .join("\n");
}
