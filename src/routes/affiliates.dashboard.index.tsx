import { createFileRoute } from "@tanstack/react-router";
import {
  ArrowDownToLine,
  BadgeDollarSign,
  Clock3,
  Percent,
  Store,
  TrendingUp,
  Users,
  Wallet,
} from "lucide-react";
import { CartaoDoLink } from "@/components/afiliados/portal/CartaoDoLink";
import { GraficosDoAfiliado } from "@/components/afiliados/portal/Graficos";
import {
  BotaoCompartilhar,
  CartaoDoSaldo,
  ComissoesRecentes,
} from "@/components/afiliados/portal/InicioDoConsultor";
import { InstalarApp } from "@/components/afiliados/portal/InstalarApp";
import {
  CartaoNumero,
  Carregando,
  Erro,
  TituloDaPagina,
} from "@/components/afiliados/portal/Pecas";
import { usePerfil } from "@/components/afiliados/portal/perfilContexto";
import { useRegrasPublicas, useResumoDoAfiliado } from "@/lib/afiliados/portal";
import { textoDoBeneficioDoCliente } from "@/lib/afiliados/inicioDoConsultor";
import {
  dataCurta,
  mensagemDeErro,
  porcentagemDeBps,
  proximoRepasse,
  reais,
  taxaDeConversao,
  textoDaLiberacao,
} from "@/lib/afiliados/validacao";

export const Route = createFileRoute("/affiliates/dashboard/")({ component: VisaoGeral });

function VisaoGeral() {
  const perfil = usePerfil();
  const resumo = useResumoDoAfiliado();
  const { data: regras } = useRegrasPublicas();
  const beneficio = regras?.desconto_ligado
    ? textoDoBeneficioDoCliente(regras.desconto_bps, regras.desconto_cobrancas)
    : null;
  const primeiroNome = perfil.nome.split(" ")[0];
  const proximo = proximoRepasse(perfil.dias_de_repasse);

  return (
    <div className="space-y-6 sm:space-y-8">
      <TituloDaPagina
        titulo={`Olá, ${primeiroNome}`}
        texto="Seu desempenho como consultor FlyDelivery."
      />

      <InstalarApp />

      {beneficio ? (
        <section
          aria-label="Promoção para o seu cliente"
          className="rounded-[18px] border border-[#ff5a00]/25 bg-[#ff5a00]/[0.06] p-4 sm:p-5"
        >
          <p className="flex items-center gap-2 text-sm font-semibold text-white">
            <Percent className="size-4 text-[#ff8a3d]" /> {beneficio}
          </p>
          <p className="mt-1 text-xs leading-relaxed text-white/60">
            É só ele assinar pelo seu link. E você recebe{" "}
            {porcentagemDeBps(perfil.comissao_bps)} de comissão recorrente sobre o valor que ele
            de fato paga, todo mês em que a loja estiver ativa e pagando.
          </p>
        </section>
      ) : null}

      {/* O que o consultor quer ver primeiro: quanto tem a receber e quando cai. */}
      {resumo.data ? <CartaoDoSaldo perfil={perfil} resumo={resumo.data} /> : null}

      <div className="space-y-3">
        <CartaoDoLink codigo={perfil.codigo} />
        <BotaoCompartilhar
          codigo={perfil.codigo}
          className="lg:hidden"
          descontoBps={regras?.desconto_ligado ? regras.desconto_bps : null}
          descontoCobrancas={regras?.desconto_cobrancas}
        />
      </div>

      <ComissoesRecentes />

      {resumo.isLoading ? (
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          {Array.from({ length: 8 }, (_, i) => (
            <Carregando key={i} linhas={1} altura="h-[118px]" />
          ))}
        </div>
      ) : resumo.isError ? (
        <Erro mensagem={mensagemDeErro(resumo.error)} tentarDeNovo={() => resumo.refetch()} />
      ) : resumo.data ? (
        <section aria-label="Resumo" className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          <CartaoNumero
            rotulo="A receber"
            valor={reais(resumo.data.disponivel_cents)}
            detalhe={
              proximo ? `Entra no repasse de ${dataCurta(proximo)}` : "Entra no próximo repasse"
            }
            icone={<Wallet className="size-4" />}
            tom="verde"
          />
          <CartaoNumero
            rotulo="Saldo pendente"
            valor={reais(resumo.data.pendente_cents)}
            detalhe={textoDaLiberacao(perfil.dias_para_liberar)}
            icone={<Clock3 className="size-4" />}
            tom="laranja"
          />
          <CartaoNumero
            rotulo="Total recebido"
            valor={reais(resumo.data.recebido_cents)}
            detalhe={
              resumo.data.solicitado_cents > 0
                ? `${reais(resumo.data.solicitado_cents)} em repasse`
                : "Já pago na sua conta"
            }
            icone={<ArrowDownToLine className="size-4" />}
          />
          <CartaoNumero
            rotulo="Receita gerada"
            valor={reais(resumo.data.receita_gerada_cents)}
            detalhe="Pago pelos seus indicados"
            icone={<TrendingUp className="size-4" />}
            tom="azul"
          />
          <CartaoNumero
            rotulo="Clientes ativos"
            valor={resumo.data.clientes_ativos}
            detalhe="Pagando hoje"
            icone={<Store className="size-4" />}
            tom="verde"
          />
          <CartaoNumero
            rotulo="Total de indicações"
            valor={resumo.data.total_indicacoes}
            detalhe="Lojas criadas pelo seu link"
            icone={<Users className="size-4" />}
            tom="azul"
          />
          <CartaoNumero
            rotulo="Taxa de conversão"
            valor={taxaDeConversao(resumo.data.conversao_milesimos)}
            detalhe={`${resumo.data.cliques} ${resumo.data.cliques === 1 ? "visita" : "visitas"} pelo link`}
            icone={<Percent className="size-4" />}
          />
          <CartaoNumero
            rotulo="Minha comissão"
            valor={porcentagemDeBps(resumo.data.comissao_bps)}
            detalhe={
              resumo.data.comissao_meses
                ? `Recorrente por ${resumo.data.comissao_meses} meses`
                : "Recorrente, enquanto o cliente pagar"
            }
            icone={<BadgeDollarSign className="size-4" />}
            tom="laranja"
          />
        </section>
      ) : null}

      <GraficosDoAfiliado />
    </div>
  );
}
