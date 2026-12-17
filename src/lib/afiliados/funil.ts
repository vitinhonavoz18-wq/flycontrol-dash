/**
 * O funil do programa: clique → loja cadastrada → primeira fatura paga →
 * recorrência. Puro: sem React, sem rede.
 */

export type EtapasDoFunil = {
  cliques: number;
  cadastros: number;
  pagantes: number;
  recorrentes: number;
};

export type LinhaDoFunil = EtapasDoFunil & {
  afiliado_id: string;
  nome: string;
  codigo: string;
  situacao: string;
};

export type FunilDoPrograma = {
  dias: number | null;
  linhas: LinhaDoFunil[];
  totais: EtapasDoFunil & { consultores_ativos: number; consultores_com_clique: number };
};

export const PERIODOS_DO_FUNIL: { valor: string; rotulo: string; dias: number | null }[] = [
  { valor: "30", rotulo: "Últimos 30 dias", dias: 30 },
  { valor: "7", rotulo: "Últimos 7 dias", dias: 7 },
  { valor: "90", rotulo: "Últimos 90 dias", dias: 90 },
  { valor: "180", rotulo: "Últimos 6 meses", dias: 180 },
  { valor: "365", rotulo: "Últimos 12 meses", dias: 365 },
  { valor: "tudo", rotulo: "Desde o início", dias: null },
];

/** Quanto passou de uma etapa para a outra: 3 de 5 → "60%". Sem base, "—". */
export function taxa(parte: number, base: number): string {
  if (!base) return "—";
  const p = Math.round((parte / base) * 1000) / 10;
  return `${String(p).replace(".", ",")}%`;
}

/** As quatro etapas, cada uma com a passagem a partir da anterior. */
export function etapasDoFunil(e: EtapasDoFunil) {
  return [
    { chave: "cliques", rotulo: "Cliques no link", valor: e.cliques, passagem: null },
    {
      chave: "cadastros",
      rotulo: "Lojas cadastradas",
      valor: e.cadastros,
      passagem: taxa(e.cadastros, e.cliques),
    },
    {
      chave: "pagantes",
      rotulo: "Pagaram a 1ª fatura",
      valor: e.pagantes,
      passagem: taxa(e.pagantes, e.cadastros),
    },
    {
      chave: "recorrentes",
      rotulo: "Pagaram 2 meses ou mais",
      valor: e.recorrentes,
      passagem: taxa(e.recorrentes, e.pagantes),
    },
  ] as const;
}
