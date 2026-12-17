/**
 * Boas-vindas ao consultor aprovado e a fila de aprovação do admin.
 * Puro: sem React, sem rede.
 *
 * O FlyDelivery ainda não tem um número de WhatsApp próprio da plataforma
 * nem envio de e-mail. Então quem aprova manda a mensagem do próprio
 * WhatsApp, com um toque: o link já abre a conversa com o texto pronto.
 * É como o recado que o gerente deixa escrito para o novo funcionário:
 * ninguém precisa lembrar o que dizer, e ninguém esquece um passo.
 */

import type { BaseDaComissao } from "./admin";
import { linkDoWhatsApp } from "./adminRotulos";
import { linkDoAfiliado, nosDias, porcentagemDeBps, reais } from "./validacao";

/** Onde o consultor entra no portal. */
export const PORTAL_DO_CONSULTOR = "https://flydelivery.app/affiliates/login";

/** Passado este tempo na fila, o cadastro aparece em destaque no admin. */
export const PRAZO_DA_ANALISE_HORAS = 48;

/** O que a comissão cobre, em palavras, conforme a base escolhida no admin. */
export const SOBRE_O_QUE_INCIDE: Record<BaseDaComissao, string> = {
  cents_usage: "da cobrança por pedido paga por cada loja que você indicar",
  recurring: "da mensalidade e da cobrança por pedido pagas por cada loja que você indicar",
  invoice_total: "de tudo o que cada loja que você indicar pagar (mensalidade, pedidos e adesão)",
};

export type DadosDasBoasVindas = {
  nome: string;
  codigo: string;
  comissaoBps: number;
  minimoCents: number;
  diasDeRepasse: readonly number[];
  base: BaseDaComissao;
};

/** "Maria Clara Souza" → "Maria". Nome vazio vira cumprimento sem nome. */
export function primeiroNome(nome: string | null | undefined): string {
  return (nome ?? "").trim().split(/\s+/)[0] ?? "";
}

/**
 * A mensagem que o consultor recebe ao ser aprovado: código, link, portal
 * e os próximos passos. As regras saem das configurações do programa, então
 * a mensagem nunca promete um percentual ou um dia de repasse diferente do
 * que o sistema realmente aplica.
 */
export function mensagemDeBoasVindas(d: DadosDasBoasVindas): string {
  const nome = primeiroNome(d.nome);
  const saudacao = nome ? `Olá, ${nome}!` : "Olá!";
  const incide = SOBRE_O_QUE_INCIDE[d.base] ?? SOBRE_O_QUE_INCIDE.recurring;
  return [
    `${saudacao} Seu cadastro de consultor FlyDelivery foi aprovado. Boas-vindas ao time!`,
    "",
    `Seu código: ${d.codigo}`,
    `Seu link de indicação: ${linkDoAfiliado(d.codigo)}`,
    `Seu portal: ${PORTAL_DO_CONSULTOR}`,
    "",
    "Próximos passos:",
    "1. Entre no portal com o e-mail do seu cadastro.",
    "2. Em Configurações, cadastre sua chave Pix. Sem ela, o repasse não é feito.",
    "3. Envie seu link para donos de restaurantes, lanchonetes e deliveries. A loja que criar a conta pelo seu link fica ligada a você.",
    `4. Você recebe ${porcentagemDeBps(d.comissaoBps)} ${incide}, todo mês, enquanto a loja estiver ativa e pagando. Não há valor fixo garantido: a comissão depende dos pagamentos das lojas.`,
    `5. O repasse é feito por Pix ${nosDias(d.diasDeRepasse)} de cada mês, a partir de ${reais(d.minimoCents)} de saldo. Abaixo disso, o valor acumula para o repasse seguinte.`,
    "",
    "No portal você acompanha as lojas que indicou e a comissão de cada uma.",
    "Ficou com dúvida? É só responder esta mensagem.",
    "Equipe FlyDelivery",
  ].join("\n");
}

/**
 * Link que abre o WhatsApp do consultor já com a mensagem escrita.
 * `null` quando o celular do cadastro não parece um celular brasileiro.
 */
export function linkDasBoasVindas(
  telefone: string | null | undefined,
  mensagem: string,
): string | null {
  const conversa = linkDoWhatsApp(telefone);
  if (!conversa) return null;
  return `${conversa}?text=${encodeURIComponent(mensagem)}`;
}

/** Quantas horas inteiras o cadastro está esperando. */
export function horasDeEspera(desde: string | null | undefined, agora: Date = new Date()): number {
  const inicio = new Date(desde ?? "").getTime();
  if (Number.isNaN(inicio)) return 0;
  return Math.max(0, Math.floor((agora.getTime() - inicio) / 3_600_000));
}

/**
 * "há 20 min" / "há 5 h" / "há 3 dias" — quanto tempo o cadastro está na
 * fila. Texto curto para caber no cartão do celular.
 */
export function tempoDeEspera(desde: string | null | undefined, agora: Date = new Date()): string {
  const inicio = new Date(desde ?? "").getTime();
  if (Number.isNaN(inicio)) return "—";
  const minutos = Math.max(0, Math.floor((agora.getTime() - inicio) / 60_000));
  if (minutos < 1) return "agora há pouco";
  if (minutos < 60) return `há ${minutos} min`;
  const horas = Math.floor(minutos / 60);
  if (horas < 24) return `há ${horas} h`;
  const dias = Math.floor(horas / 24);
  return `há ${dias} ${dias === 1 ? "dia" : "dias"}`;
}

/** Passou do prazo combinado para analisar o cadastro? */
export function esperaAtrasada(
  desde: string | null | undefined,
  agora: Date = new Date(),
): boolean {
  return horasDeEspera(desde, agora) >= PRAZO_DA_ANALISE_HORAS;
}

/** A fila: quem chegou primeiro aparece primeiro. Não altera a lista recebida. */
export function filaPorChegada<T extends { criado_em: string }>(itens: readonly T[]): T[] {
  return [...itens].sort(
    (a, b) => new Date(a.criado_em).getTime() - new Date(b.criado_em).getTime(),
  );
}
