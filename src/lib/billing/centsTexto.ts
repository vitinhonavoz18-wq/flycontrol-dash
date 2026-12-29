/**
 * As faixas do CENTS em português, para as páginas públicas.
 *
 * A página inicial, o cadastro, a comparação de planos e os Termos de Uso
 * prometiam a regra antiga (R$ 0,45 no mês seguinte a 500 pedidos) enquanto a
 * fatura já cobrava por faixas. Aqui o texto nasce da mesma tabela que a
 * fatura usa: se a faixa mudar lá, as quatro páginas mudam juntas.
 */

import { POLITICA_CENTS_VIGENTE, type PoliticaCents } from "./centsTiers";
import { formatCents } from "./money";

export type LinhaDaFaixa = { nivel: number; pedidos: string; preco: string };

/** Uma linha por faixa: "Do 101º ao 250º pedido" e "R$ 0,60". */
export function linhasDasFaixas(politica: PoliticaCents = POLITICA_CENTS_VIGENTE): LinhaDaFaixa[] {
  return politica.faixas.map((f) => ({
    nivel: f.nivel,
    pedidos:
      f.ate === null
        ? `Do ${f.de}º pedido em diante`
        : f.de === 1
          ? `Até o ${f.ate}º pedido`
          : `Do ${f.de}º ao ${f.ate}º pedido`,
    preco: formatCents(f.precoCents),
  }));
}

/** As faixas numa frase só: "R$ 0,70 até o 100º pedido, R$ 0,60 do 101º ao...". */
export function faixasEmFrase(politica: PoliticaCents = POLITICA_CENTS_VIGENTE): string {
  const partes = linhasDasFaixas(politica).map(
    (l) => `${l.preco} ${l.pedidos.charAt(0).toLowerCase()}${l.pedidos.slice(1)}`,
  );
  const ultima = partes.pop() ?? "";
  return partes.length > 0 ? `${partes.join(", ")} e ${ultima}` : ultima;
}
