/**
 * A tela inicial do consultor no celular: quanto ele tem a receber, quando
 * cai o próximo Pix e quanto deve cair. Puro: sem React, sem rede.
 *
 * Os nomes seguem o caminho do dinheiro, como a comanda na cozinha:
 * pendente (a loja pagou, a comissão ainda está em espera) → a receber
 * (liberada, entra no próximo repasse) → em repasse (separada, esperando o
 * Pix da equipe) → paga.
 */

import type { ResumoDoAfiliado } from "./portal";
import { dataCurta, linkDoAfiliado, porcentagemDeBps, reais } from "./validacao";

type Saldos = Pick<ResumoDoAfiliado, "disponivel_cents" | "pendente_cents" | "solicitado_cents">;

/** Tudo que ainda vai cair na conta do consultor (pendente + a receber + em repasse). */
export function totalAReceber(r: Saldos | null | undefined): number {
  if (!r) return 0;
  return (
    Math.max(0, Number(r.disponivel_cents ?? 0)) +
    Math.max(0, Number(r.pendente_cents ?? 0)) +
    Math.max(0, Number(r.solicitado_cents ?? 0))
  );
}

export type PrevisaoDoMeuRepasse = {
  /** "Próximo repasse: 20/12" */
  titulo: string;
  /** Valor previsto; `null` quando não dá para prever (ex.: sem Pix). */
  valorCents: number | null;
  detalhe: string;
  tom: "verde" | "laranja" | "azul";
};

/**
 * O próximo Pix, com a mesma regra do repasse automático: precisa de chave
 * Pix, de saldo no mínimo e de nenhum repasse anterior ainda em aberto.
 */
export function previsaoDoMeuRepasse(a: {
  resumo: Saldos;
  minimoCents: number;
  temPix: boolean;
  diasParaLiberar: number;
  proximo: string | null;
}): PrevisaoDoMeuRepasse {
  const quando = a.proximo ? dataCurta(a.proximo) : null;
  const titulo = quando ? `Próximo repasse: ${quando}` : "Próximo repasse";
  const emRepasse = Math.max(0, Number(a.resumo.solicitado_cents ?? 0));
  const disponivel = Math.max(0, Number(a.resumo.disponivel_cents ?? 0));
  const pendente = Math.max(0, Number(a.resumo.pendente_cents ?? 0));

  if (emRepasse > 0) {
    return {
      titulo: "Repasse em andamento",
      valorCents: emRepasse,
      detalhe:
        "Este valor já foi separado e a equipe FlyDelivery está fazendo o Pix. O saldo novo entra no repasse seguinte.",
      tom: "azul",
    };
  }
  if (!a.temPix) {
    return {
      titulo,
      valorCents: null,
      detalhe: "Cadastre sua chave Pix em Configurações. Sem ela o repasse não pode ser feito.",
      tom: "laranja",
    };
  }
  // Com liberação imediata, o que está pendente vira "a receber" antes do dia.
  const previsto = disponivel + (a.diasParaLiberar <= 0 ? pendente : 0);
  if (previsto <= 0) {
    return {
      titulo,
      valorCents: 0,
      detalhe: "Ainda sem saldo. A comissão nasce quando a loja indicada paga a fatura.",
      tom: "laranja",
    };
  }
  if (previsto < a.minimoCents) {
    return {
      titulo,
      valorCents: 0,
      detalhe: `Faltam ${reais(a.minimoCents - previsto)} para o mínimo de ${reais(a.minimoCents)}. Seu saldo não se perde: acumula para o próximo repasse.`,
      tom: "laranja",
    };
  }
  return {
    titulo,
    valorCents: previsto,
    detalhe:
      a.diasParaLiberar > 0 && pendente > 0
        ? `Previsto${quando ? ` para ${quando}` : ""}. Pode aumentar se comissões pendentes forem liberadas até lá.`
        : `Previsto${quando ? ` para ${quando}` : ""}, por Pix na sua chave cadastrada.`,
    tom: "verde",
  };
}

/**
 * O benefício que o consultor pode anunciar ao cliente, com o percentual
 * vindo do banco. `null` quando a promoção está desligada — aí não se
 * promete desconto nenhum.
 */
export function textoDoBeneficioDoCliente(
  descontoBps: number | null | undefined,
  descontoCobrancas?: number | null,
): string | null {
  if (!descontoBps || descontoBps <= 0) return null;
  const duracao =
    descontoCobrancas == null
      ? "para sempre, enquanto a assinatura estiver ativa"
      : descontoCobrancas === 1
        ? "na primeira mensalidade"
        : `nas primeiras ${descontoCobrancas} mensalidades`;
  return `Seu cliente ganha ${porcentagemDeBps(descontoBps)} de desconto na mensalidade do Premium Mensal, ${duracao}.`;
}

/** O texto que vai junto do link quando o consultor compartilha. */
export function mensagemParaCompartilhar(
  codigo: string,
  descontoBps?: number | null,
  descontoCobrancas?: number | null,
): {
  titulo: string;
  texto: string;
  url: string;
} {
  const beneficio = textoDoBeneficioDoCliente(descontoBps, descontoCobrancas);
  return {
    titulo: "FlyDelivery",
    texto:
      "Conheça o FlyDelivery: pedidos, cardápio digital e gestão do delivery num lugar só." +
      (beneficio
        ? ` Assinando o Premium Mensal pelo meu link, sua loja ganha ${porcentagemDeBps(descontoBps)} de desconto na mensalidade, ${
            descontoCobrancas == null
              ? "para sempre enquanto a assinatura estiver ativa"
              : descontoCobrancas === 1
                ? "na primeira mensalidade"
                : `nas primeiras ${descontoCobrancas} mensalidades`
          }.`
        : "") +
      " Cadastre sua loja pelo meu link:",
    url: linkDoAfiliado(codigo),
  };
}
