import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { BadgeDollarSign, Banknote, Download, RotateCcw, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Carregando,
  Erro,
  Kpi,
  SeletorAdmin,
  Vazio,
} from "@/components/afiliados/admin/PecasAdmin";
import { useRelatorioMensal } from "@/lib/afiliados/admin";
import {
  mesesParaEscolher,
  nomeDoArquivo,
  nomeDoMes,
  planilhaDoRelatorio,
  type RelatorioMensal,
} from "@/lib/afiliados/relatorioMensal";
import { mensagemDeErro, reais } from "@/lib/afiliados/validacao";

export const Route = createFileRoute("/_app/admin/affiliates/report")({
  component: RelatorioAdmin,
});

/**
 * O fechamento do mês: quanto cada consultor gerou, quanto foi estornado e
 * quanto saiu do caixa em Pix. A planilha vai para a contabilidade e serve
 * para bater com o extrato do banco.
 */
function RelatorioAdmin() {
  const meses = useMemo(() => mesesParaEscolher(new Date(), 12), []);
  const [mes, setMes] = useState(meses[0].valor);
  const consulta = useRelatorioMensal(mes);

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <SeletorAdmin
          rotulo="Mês do relatório"
          valor={mes}
          aoMudar={setMes}
          className="sm:w-56"
          opcoes={meses.map((m) => ({ valor: m.valor, rotulo: m.rotulo }))}
        />
        <Button
          variant="outline"
          disabled={!consulta.data}
          onClick={() => consulta.data && baixarPlanilha(consulta.data)}
        >
          <Download className="mr-2 h-4 w-4" /> Baixar planilha
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Mês fechado pelo horário de Brasília. "Gerada" é a comissão que nasceu no mês; "Pix pagos" é
        o que saiu do caixa no mês e deve bater com o extrato do banco. Abre direto no Excel.
      </p>

      {consulta.isLoading ? (
        <Carregando />
      ) : consulta.isError || !consulta.data ? (
        <Erro mensagem={mensagemDeErro(consulta.error)} tentarDeNovo={() => consulta.refetch()} />
      ) : (
        <Quadro r={consulta.data} />
      )}
    </div>
  );
}

function Quadro({ r }: { r: RelatorioMensal }) {
  const t = r.totais;
  return (
    <div className="space-y-4" data-testid="relatorio-mensal">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi
          rotulo="Comissão gerada"
          valor={reais(t.gerada_cents)}
          detalhe={`${t.faturas} ${t.faturas === 1 ? "fatura paga" : "faturas pagas"}`}
          icone={BadgeDollarSign}
          destaque
        />
        <Kpi rotulo="Estornos" valor={reais(t.estornada_cents)} icone={RotateCcw} />
        <Kpi
          rotulo="Pix pagos no mês"
          valor={reais(t.paga_cents)}
          detalhe={`${t.repasses} ${t.repasses === 1 ? "repasse" : "repasses"}`}
          icone={Banknote}
        />
        <Kpi rotulo="Saldo a pagar hoje" valor={reais(t.saldo_atual_cents)} icone={Wallet} />
      </div>

      {r.linhas.length === 0 ? (
        <Vazio
          titulo={`Nenhum movimento em ${nomeDoMes(r.mes)}`}
          texto="Nenhum consultor teve comissão, estorno ou Pix neste mês."
        />
      ) : (
        <div className="overflow-x-auto rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Consultor</TableHead>
                <TableHead className="text-right">Faturas</TableHead>
                <TableHead className="text-right">Gerada</TableHead>
                <TableHead className="text-right">Estornos</TableHead>
                <TableHead className="text-right">Líquida</TableHead>
                <TableHead className="text-right">Pix pagos</TableHead>
                <TableHead className="text-right">Saldo hoje</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {r.linhas.map((l) => (
                <TableRow key={l.afiliado_id}>
                  <TableCell>
                    <p className="font-medium">{l.nome}</p>
                    <p className="font-mono text-xs text-muted-foreground">{l.codigo}</p>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{l.faturas}</TableCell>
                  <TableCell className="text-right tabular-nums">{reais(l.gerada_cents)}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {reais(l.estornada_cents)}
                  </TableCell>
                  <TableCell className="text-right font-semibold tabular-nums">
                    {reais(l.liquida_cents)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{reais(l.paga_cents)}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {reais(l.saldo_atual_cents)}
                  </TableCell>
                </TableRow>
              ))}
              <TableRow className="bg-muted/50 font-semibold">
                <TableCell>Total ({t.consultores})</TableCell>
                <TableCell className="text-right tabular-nums">{t.faturas}</TableCell>
                <TableCell className="text-right tabular-nums">{reais(t.gerada_cents)}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {reais(t.estornada_cents)}
                </TableCell>
                <TableCell className="text-right tabular-nums">{reais(t.liquida_cents)}</TableCell>
                <TableCell className="text-right tabular-nums">{reais(t.paga_cents)}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {reais(t.saldo_atual_cents)}
                </TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}

function baixarPlanilha(r: RelatorioMensal) {
  // O "\uFEFF" no começo faz o Excel ler os acentos certo.
  const arquivo = new Blob([`\uFEFF${planilhaDoRelatorio(r)}`], {
    type: "text/csv;charset=utf-8",
  });
  const url = URL.createObjectURL(arquivo);
  const a = document.createElement("a");
  a.href = url;
  a.download = nomeDoArquivo(r.mes);
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
