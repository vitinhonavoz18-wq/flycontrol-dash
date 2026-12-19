/**
 * Dinheiro na integração: SEMPRE em centavos inteiros.
 *
 * O Muse manda `preco_centavos: 4990` para R$ 49,90. Nunca 49.9, nunca
 * "49,90" no campo de centavos. Quem lê um cardápio impresso e não tem
 * certeza do número manda `preco_texto` com o que leu ("R$ 49,90"), e o
 * servidor converte — ou recusa, se o texto for ambíguo.
 *
 * Por que tanto cuidado: R$ 49,90 que vira 4990 reais em algum ponto do
 * caminho é uma pizza de quase cinco mil reais no cardápio. É o erro de
 * vírgula do caixa que ninguém percebe até o cliente reclamar.
 *
 * O painel guarda o preço de produto em REAIS (coluna `price`, ex.: 49.9) e o
 * preço por tamanho em CENTAVOS (`pizza_size_prices_cents`). As duas
 * conversões ficam aqui, num lugar só.
 */

export const PRECO_MAXIMO_CENTAVOS = 10_000_000; // R$ 100.000,00

export type LeituraDePreco = { ok: true; centavos: number } | { ok: false; motivo: string };

export function lerCentavos(valor: unknown): LeituraDePreco {
  if (typeof valor !== "number" || !Number.isFinite(valor)) {
    return {
      ok: false,
      motivo: "preco_centavos precisa ser um número inteiro de centavos (ex.: 4990 para R$ 49,90).",
    };
  }
  if (!Number.isInteger(valor)) {
    return {
      ok: false,
      motivo: `preco_centavos (${valor}) tem casas decimais. Use centavos inteiros: R$ 49,90 = 4990.`,
    };
  }
  if (valor < 0) return { ok: false, motivo: "Preço negativo não é permitido." };
  if (valor > PRECO_MAXIMO_CENTAVOS) {
    return { ok: false, motivo: `Preço acima do limite de R$ 100.000,00 (${valor} centavos).` };
  }
  return { ok: true, centavos: valor };
}

/**
 * Lê um preço escrito como no cardápio: "R$ 49,90", "49,90", "49.90",
 * "1.234,56", "R$ 49". Recusa o que tiver duas leituras possíveis
 * ("1.234" pode ser mil duzentos e trinta e quatro ou um real e vinte e três)
 * e qualquer caractere estranho ("4?,90", "49,9O").
 */
export function lerPrecoEscrito(texto: unknown): LeituraDePreco {
  if (typeof texto !== "string") return { ok: false, motivo: "preco_texto precisa ser texto." };
  const limpo = texto
    .trim()
    .replace(/^R\$\s*/i, "")
    .replace(/\s+/g, "");
  if (!limpo) return { ok: false, motivo: "Preço em branco." };

  let reais: string;
  let centavos: string;
  let m: RegExpExecArray | null;
  if ((m = /^(\d{1,3}(?:\.\d{3})+|\d+),(\d{2})$/.exec(limpo))) {
    reais = m[1].replace(/\./g, "");
    centavos = m[2];
  } else if ((m = /^(\d+)\.(\d{2})$/.exec(limpo))) {
    reais = m[1];
    centavos = m[2];
  } else if ((m = /^(\d{1,3}(?:\.\d{3})+),?$/.exec(limpo))) {
    return {
      ok: false,
      motivo: `"${texto}" é ambíguo (milhar ou centavos?). Escreva com vírgula e centavos, ex.: "1.234,00".`,
    };
  } else if ((m = /^(\d+)$/.exec(limpo))) {
    reais = m[1];
    centavos = "00";
  } else {
    return {
      ok: false,
      motivo: `Não consegui ler o preço "${texto}". Confira no cardápio original.`,
    };
  }
  return lerCentavos(Number(reais) * 100 + Number(centavos));
}

/**
 * Preço de um item: aceita `preco_centavos` OU `preco_texto`. Se vierem os
 * dois e discordarem, é erro — não escolhemos um no chute.
 */
export function lerPrecoDoItem(item: {
  preco_centavos?: unknown;
  preco_texto?: unknown;
}): LeituraDePreco | null {
  const temCentavos = item.preco_centavos !== undefined && item.preco_centavos !== null;
  const temTexto = item.preco_texto !== undefined && item.preco_texto !== null;
  if (!temCentavos && !temTexto) return null;
  const a = temCentavos ? lerCentavos(item.preco_centavos) : null;
  const b = temTexto ? lerPrecoEscrito(item.preco_texto) : null;
  if (a && !a.ok) return a;
  if (b && !b.ok) return b;
  if (a?.ok && b?.ok && a.centavos !== b.centavos) {
    return {
      ok: false,
      motivo: `preco_centavos (${a.centavos}) e preco_texto ("${String(item.preco_texto)}") não batem.`,
    };
  }
  return (a ?? b) as LeituraDePreco;
}

/** Centavos → reais, para a coluna `price` do painel. 4990 → 49.9. */
export function centavosParaReais(centavos: number): number {
  return Math.round(centavos) / 100;
}

/** Reais da coluna `price` → centavos. 49.9 → 4990 (arredonda o ruído do ponto flutuante). */
export function reaisParaCentavos(reais: unknown): number {
  const n = typeof reais === "number" ? reais : Number(reais);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

export function formatarReais(centavos: number): string {
  const negativo = centavos < 0;
  const abs = Math.abs(Math.round(centavos));
  const reais = Math.floor(abs / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${negativo ? "-" : ""}R$ ${reais},${String(abs % 100).padStart(2, "0")}`;
}
