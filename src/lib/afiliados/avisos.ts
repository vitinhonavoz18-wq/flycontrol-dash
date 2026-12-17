/**
 * O texto de cada aviso do consultor. Um lugar só, para a central de avisos
 * do app e, quando a plataforma tiver um número de WhatsApp ou e-mail
 * próprio, para a mensagem automática dizerem a mesma coisa.
 */

import type { AvisoDoConsultor } from "./portal";
import { reais } from "./validacao";

export type TextoDoAviso = { titulo: string; detalhe: string };

export function textoDoAviso(
  a: Pick<AvisoDoConsultor, "tipo" | "loja" | "valor_cents">,
): TextoDoAviso {
  const loja = a.loja?.trim() || "Uma loja";
  switch (a.tipo) {
    case "loja_cadastrada":
      return {
        titulo: "Nova loja pelo seu link",
        detalhe: `${loja} criou a conta no FlyDelivery pelo seu link. A comissão começa quando ela pagar a primeira fatura.`,
      };
    case "comissao_liberada":
      return {
        titulo: `Comissão liberada: ${reais(a.valor_cents ?? 0)}`,
        detalhe: `A comissão da fatura paga por ${loja} está liberada e entra no próximo repasse.`,
      };
    case "repasse_pago":
      return {
        titulo: `Repasse pago: ${reais(a.valor_cents ?? 0)}`,
        detalhe: "A equipe FlyDelivery fez o Pix na sua chave cadastrada.",
      };
  }
}

/** A mesma notícia em uma mensagem de WhatsApp/e-mail (para o envio automático). */
export function mensagemDoAviso(
  nome: string,
  a: Pick<AvisoDoConsultor, "tipo" | "loja" | "valor_cents">,
): string {
  const t = textoDoAviso(a);
  const primeiro = nome.trim().split(/\s+/)[0];
  return `${primeiro ? `Olá, ${primeiro}! ` : ""}${t.titulo}. ${t.detalhe}\nVeja no app FlyDelivery Consultor: https://flydelivery.app/affiliates/dashboard`;
}
