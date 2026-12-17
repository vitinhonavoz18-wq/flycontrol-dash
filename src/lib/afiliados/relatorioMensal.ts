/**
 * Relatório financeiro mensal dos consultores: contas e planilha.
 * Puro: sem React, sem rede. O dinheiro chega em centavos e só vira texto aqui.
 */

export type LinhaDoRelatorio = {
  afiliado_id: string;
  nome: string;
  codigo: string;
  documento: string | null;
  situacao: string;
  faturas: number;
  faturas_cents: number;
  base_cents: number;
  gerada_cents: number;
  estornada_cents: number;
  liquida_cents: number;
  paga_cents: number;
  repasses: number;
  saldo_atual_cents: number;
};

export type TotaisDoRelatorio = Omit<
  LinhaDoRelatorio,
  "afiliado_id" | "nome" | "codigo" | "documento" | "situacao"
> & { consultores: number };

export type RelatorioMensal = {
  mes: string; // "2026-12"
  gerado_em: string;
  linhas: LinhaDoRelatorio[];
  totais: TotaisDoRelatorio;
};

const MESES = [
  "janeiro",
  "fevereiro",
  "março",
  "abril",
  "maio",
  "junho",
  "julho",
  "agosto",
  "setembro",
  "outubro",
  "novembro",
  "dezembro",
];

/** "2026-12" → "dezembro de 2026". */
export function nomeDoMes(mes: string): string {
  const [ano, m] = mes.split("-").map(Number);
  return `${MESES[(m ?? 1) - 1]} de ${ano}`;
}

/** Ano e mês de hoje no horário de Brasília (UTC−3, sem horário de verão). */
function mesDeBrasilia(agora: Date): { ano: number; mes: number } {
  const b = new Date(agora.getTime() - 3 * 60 * 60 * 1000);
  return { ano: b.getUTCFullYear(), mes: b.getUTCMonth() + 1 };
}

/** Os últimos `quantidade` meses, do atual para trás: valor "AAAA-MM-01" para o banco. */
export function mesesParaEscolher(
  agora: Date,
  quantidade = 12,
): { valor: string; mes: string; rotulo: string }[] {
  let { ano, mes } = mesDeBrasilia(agora);
  const lista: { valor: string; mes: string; rotulo: string }[] = [];
  for (let i = 0; i < quantidade; i++) {
    const m = `${ano}-${String(mes).padStart(2, "0")}`;
    lista.push({ valor: `${m}-01`, mes: m, rotulo: nomeDoMes(m) });
    mes -= 1;
    if (mes === 0) {
      mes = 12;
      ano -= 1;
    }
  }
  return lista;
}

/** Centavos → "1.234,56" (sem "R$", para a planilha somar). */
export function valorDaPlanilha(cents: number): string {
  const negativo = cents < 0;
  const abs = Math.abs(Math.trunc(cents));
  const inteiro = Math.floor(abs / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const centavos = String(abs % 100).padStart(2, "0");
  return `${negativo ? "-" : ""}${inteiro},${centavos}`;
}

/**
 * Um campo da planilha: entre aspas quando precisa, e sem deixar o Excel
 * tratar um nome que começa com "=" como fórmula.
 */
export function campoDaPlanilha(valor: string | number | null | undefined): string {
  let t = valor === null || valor === undefined ? "" : String(valor);
  if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`;
  return /[";\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

const COLUNAS: { titulo: string; valor: (l: LinhaDoRelatorio) => string | number | null }[] = [
  { titulo: "Consultor", valor: (l) => l.nome },
  { titulo: "Código", valor: (l) => l.codigo },
  { titulo: "CPF/CNPJ", valor: (l) => l.documento },
  { titulo: "Faturas pagas no mês", valor: (l) => l.faturas },
  { titulo: "Valor das faturas (R$)", valor: (l) => valorDaPlanilha(l.faturas_cents) },
  { titulo: "Base da comissão (R$)", valor: (l) => valorDaPlanilha(l.base_cents) },
  { titulo: "Comissão gerada (R$)", valor: (l) => valorDaPlanilha(l.gerada_cents) },
  { titulo: "Estornos (R$)", valor: (l) => valorDaPlanilha(l.estornada_cents) },
  { titulo: "Comissão líquida (R$)", valor: (l) => valorDaPlanilha(l.liquida_cents) },
  { titulo: "Pix pagos no mês (R$)", valor: (l) => valorDaPlanilha(l.paga_cents) },
  { titulo: "Quantidade de Pix", valor: (l) => l.repasses },
  { titulo: "Saldo a pagar hoje (R$)", valor: (l) => valorDaPlanilha(l.saldo_atual_cents) },
];

/**
 * A planilha do mês, separada por ";" (o Excel em português abre direto),
 * com uma linha de TOTAL no fim.
 */
export function planilhaDoRelatorio(r: RelatorioMensal): string {
  const linhas = [COLUNAS.map((c) => campoDaPlanilha(c.titulo)).join(";")];
  for (const l of r.linhas) linhas.push(COLUNAS.map((c) => campoDaPlanilha(c.valor(l))).join(";"));
  const t = r.totais;
  const total: LinhaDoRelatorio = {
    ...t,
    afiliado_id: "",
    nome: "TOTAL",
    codigo: "",
    documento: null,
    situacao: "",
  };
  linhas.push(COLUNAS.map((c) => campoDaPlanilha(c.valor(total))).join(";"));
  return `${linhas.join("\r\n")}\r\n`;
}

export function nomeDoArquivo(mes: string): string {
  return `consultores-flydelivery-${mes}.csv`;
}
