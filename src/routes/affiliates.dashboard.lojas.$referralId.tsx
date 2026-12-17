import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import {
  CartaoNumero,
  Carregando,
  Erro,
  Painel,
  Selo,
  TituloDaPagina,
  Vazio,
} from "@/components/afiliados/portal/Pecas";
import { useExtratoDaLoja } from "@/lib/afiliados/portal";
import {
  LOJA_TRANSFERIDA,
  SITUACAO_DA_COMISSAO,
  SITUACAO_DA_LOJA,
} from "@/lib/afiliados/situacoes";
import { dataCurta, mensagemDeErro, porcentagemDeBps, reais } from "@/lib/afiliados/validacao";

export const Route = createFileRoute("/affiliates/dashboard/lojas/$referralId")({
  component: ExtratoDaLoja,
});

/**
 * O extrato de uma loja indicada: cada fatura que ela pagou, quanto rendeu
 * de comissão e em que pé está esse dinheiro. O banco só entrega lojas do
 * próprio consultor; loja de outro responde "não encontrada".
 */
function ExtratoDaLoja() {
  const { referralId } = Route.useParams();
  const consulta = useExtratoDaLoja(referralId);

  const voltar = (
    <Link
      to="/affiliates/dashboard/referrals"
      className="mb-4 inline-flex items-center gap-1.5 text-sm text-white/55 hover:text-white"
    >
      <ArrowLeft className="size-4" /> Minhas lojas
    </Link>
  );

  if (consulta.isLoading) {
    return (
      <div>
        {voltar}
        <Carregando linhas={4} altura="h-20" />
      </div>
    );
  }
  if (consulta.isError || !consulta.data) {
    return (
      <div>
        {voltar}
        <Erro mensagem={mensagemDeErro(consulta.error)} tentarDeNovo={() => consulta.refetch()} />
      </div>
    );
  }

  const e = consulta.data;
  const situacaoDaLoja =
    e.situacao === "TRANSFERIDA"
      ? LOJA_TRANSFERIDA
      : (SITUACAO_DA_LOJA[e.situacao] ?? SITUACAO_DA_LOJA.CADASTRADO);

  return (
    <div className="space-y-5">
      {voltar}
      <TituloDaPagina
        titulo={e.loja}
        texto={e.desde ? `Indicada em ${dataCurta(e.desde)}` : undefined}
        acao={
          <span title={situacaoDaLoja.explica}>
            <Selo tom={situacaoDaLoja.tom}>{situacaoDaLoja.rotulo}</Selo>
          </span>
        }
      />

      <section aria-label="Totais desta loja" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <CartaoNumero rotulo="Pendente" valor={reais(e.totais.pendente_cents)} tom="laranja" />
        <CartaoNumero rotulo="A receber" valor={reais(e.totais.a_receber_cents)} tom="verde" />
        <CartaoNumero rotulo="Em repasse" valor={reais(e.totais.em_repasse_cents)} tom="azul" />
        <CartaoNumero
          rotulo="Já paga"
          valor={reais(e.totais.paga_cents)}
          detalhe={`A loja já pagou ${e.totais.faturas_pagas} ${e.totais.faturas_pagas === 1 ? "fatura" : "faturas"}`}
        />
      </section>

      {e.itens.length === 0 ? (
        <Vazio
          titulo="Nenhuma fatura paga ainda"
          texto="A comissão nasce quando a loja paga a fatura. Assim que isso acontecer, aparece aqui."
        />
      ) : (
        <ul className="space-y-3" data-testid="extrato-da-loja">
          {e.itens.map((i) => {
            const s = SITUACAO_DA_COMISSAO[i.situacao] ?? SITUACAO_DA_COMISSAO.pending;
            const ajuste = i.tipo === "adjustment";
            return (
              <li key={i.id}>
                <Painel className="space-y-2">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-medium text-white">
                        {ajuste
                          ? "Estorno de comissão"
                          : `Fatura${i.fatura_numero ? ` nº ${i.fatura_numero}` : ""} paga`}
                      </p>
                      <p className="text-xs text-white/45">
                        {dataCurta(i.fatura_paga_em ?? i.data)}
                      </p>
                    </div>
                    <Selo tom={s.tom}>{s.rotulo}</Selo>
                  </div>
                  <dl className="grid grid-cols-2 gap-3 border-t border-white/[0.06] pt-2 text-sm">
                    <div>
                      <dt className="text-[11px] uppercase tracking-[0.1em] text-white/40">
                        {ajuste ? "Valor estornado" : "Loja pagou"}
                      </dt>
                      <dd className="mt-0.5 text-white/85 tabular-nums">
                        {reais(ajuste ? i.valor_elegivel_cents : i.fatura_total_cents)}
                      </dd>
                    </div>
                    <div className="text-right">
                      <dt className="text-[11px] uppercase tracking-[0.1em] text-white/40">
                        Sua comissão ({porcentagemDeBps(i.bps)})
                      </dt>
                      <dd className="mt-0.5 font-semibold text-white tabular-nums">
                        {reais(i.comissao_cents)}
                      </dd>
                    </div>
                  </dl>
                  {i.situacao === "pending" && i.libera_em ? (
                    <p className="text-xs text-white/45">Libera em {dataCurta(i.libera_em)}</p>
                  ) : null}
                  {i.situacao === "paid" && i.paga_em ? (
                    <p className="text-xs text-white/45">Paga em {dataCurta(i.paga_em)}</p>
                  ) : null}
                </Painel>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
