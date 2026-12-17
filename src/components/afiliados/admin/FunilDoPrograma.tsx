import { useState } from "react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useFunilDoPrograma } from "@/lib/afiliados/admin";
import { PERIODOS_DO_FUNIL, etapasDoFunil, taxa } from "@/lib/afiliados/funil";
import { mensagemDeErro } from "@/lib/afiliados/validacao";
import { Carregando, Erro, SeletorAdmin, Vazio } from "./PecasAdmin";

/**
 * Onde o programa perde gente: quantos clicaram no link, quantos viraram
 * loja, quantos pagaram a primeira fatura e quantos continuaram pagando.
 * A turma é a do período: lojas cadastradas nele e o que elas pagaram até hoje.
 */
export function FunilDoPrograma() {
  const [periodo, setPeriodo] = useState(PERIODOS_DO_FUNIL[0].valor);
  const dias = PERIODOS_DO_FUNIL.find((p) => p.valor === periodo)?.dias ?? null;
  const consulta = useFunilDoPrograma(dias);

  return (
    <section aria-label="Funil do programa" className="space-y-3" data-testid="funil-do-programa">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold">Funil do programa</h2>
          <p className="text-xs text-muted-foreground">
            Clique → loja cadastrada → 1ª fatura paga → recorrência. Lojas cadastradas no período e
            o que pagaram até hoje.
          </p>
        </div>
        <SeletorAdmin
          rotulo="Período do funil"
          valor={periodo}
          aoMudar={setPeriodo}
          className="sm:w-48"
          opcoes={PERIODOS_DO_FUNIL.map((p) => ({ valor: p.valor, rotulo: p.rotulo }))}
        />
      </div>

      {consulta.isLoading ? (
        <Carregando linhas={3} />
      ) : consulta.isError || !consulta.data ? (
        <Erro mensagem={mensagemDeErro(consulta.error)} tentarDeNovo={() => consulta.refetch()} />
      ) : (
        <>
          <ol className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {etapasDoFunil(consulta.data.totais).map((e) => (
              <li key={e.chave} className="rounded-lg border bg-card p-4">
                <p className="text-2xl font-bold tabular-nums">{e.valor}</p>
                <p className="text-xs text-muted-foreground">{e.rotulo}</p>
                {e.passagem ? (
                  <p className="mt-1 text-xs font-medium text-primary">
                    {e.passagem} da etapa anterior
                  </p>
                ) : null}
              </li>
            ))}
          </ol>

          {consulta.data.linhas.length === 0 ? (
            <Vazio
              titulo="Nenhum consultor ativo ainda"
              texto="Quando os consultores começarem a divulgar o link, o funil de cada um aparece aqui."
            />
          ) : (
            <div className="overflow-x-auto rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Consultor</TableHead>
                    <TableHead className="text-right">Cliques</TableHead>
                    <TableHead className="text-right">Lojas</TableHead>
                    <TableHead className="text-right">Pagaram</TableHead>
                    <TableHead className="text-right">Recorrentes</TableHead>
                    <TableHead className="text-right">Clique → pagante</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {consulta.data.linhas.map((l) => (
                    <TableRow key={l.afiliado_id}>
                      <TableCell>
                        <p className="font-medium">{l.nome}</p>
                        <p className="font-mono text-xs text-muted-foreground">{l.codigo}</p>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{l.cliques}</TableCell>
                      <TableCell className="text-right tabular-nums">{l.cadastros}</TableCell>
                      <TableCell className="text-right tabular-nums">{l.pagantes}</TableCell>
                      <TableCell className="text-right tabular-nums">{l.recorrentes}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {taxa(l.pagantes, l.cliques)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </>
      )}
    </section>
  );
}
