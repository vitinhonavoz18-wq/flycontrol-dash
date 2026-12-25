/** Os textos da jornada do teste grátis. Quem decide QUANDO é o banco. */

import { formatRemaining } from "./trialClock";
import { trialDurationLabel } from "./trial";

export type TrialMoment =
  "welcome" | "help_products" | "last_24h" | "last_6h" | "expired" | "followup";

export type TrialMessageRow = {
  id: string;
  moment: TrialMoment;
  store_name: string;
  phone: string;
  trial_hours: number;
  trial_ends_at: string;
};

/**
 * O horário de silêncio pode empurrar uma mensagem para a manhã seguinte. Por
 * isso "24 horas" sai do que falta de verdade, e não de um texto fixo.
 */
export function trialMessageText(row: TrialMessageRow, now: Date): string {
  switch (row.moment) {
    case "welcome":
      return (
        "Bem-vindo ao FlyDelivery! 🚀\n\n" +
        `Seu acesso gratuito de ${trialDurationLabel(row.trial_hours)} já está disponível. ` +
        "Comece configurando seu cardápio e descubra como facilitar a rotina do seu negócio."
      );
    case "help_products":
      return (
        "Precisa de ajuda para configurar seu cardápio? " +
        "Nossa equipe está disponível para ajudar você a começar."
      );
    case "last_24h": {
      const hours = Math.round((new Date(row.trial_ends_at).getTime() - now.getTime()) / 3_600_000);
      const left =
        hours >= 1
          ? trialDurationLabel(hours)
          : formatRemaining(new Date(row.trial_ends_at).getTime() - now.getTime());
      return (
        `Você ainda tem ${left} para explorar o FlyDelivery. ` +
        "Aproveite para compartilhar seu cardápio e experimentar as funcionalidades da plataforma."
      );
    }
    case "last_6h":
      return (
        "Seu período gratuito está chegando ao fim. " +
        "Escolha seu plano e continue utilizando tudo o que você já configurou."
      );
    case "expired":
      return (
        "Seu período gratuito terminou, mas suas configurações continuam salvas. " +
        "Escolha um plano para reativar seu estabelecimento."
      );
    case "followup":
      return (
        "Ficou alguma dúvida sobre o FlyDelivery? " +
        "Podemos ajudar você a encontrar o plano ideal para o seu negócio."
      );
  }
}

/** Só dígitos, com o 55 do Brasil na frente. */
export function whatsappNumber(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return digits.length <= 11 ? `55${digits}` : digits;
}
