import { ConnectflySignature } from "@/components/landing/ConnectflySignature";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight, Link2, MessageCircle, Repeat, Smartphone, Wallet } from "lucide-react";
import { TopoPublico } from "@/components/afiliados/portal/Casca";
import { useAuth } from "@/lib/auth";
import { useRegrasPublicas } from "@/lib/afiliados/portal";
import { regrasDoPrograma } from "@/lib/afiliados/termos";
import {
  TERMOS_DO_AFILIADO_VERSAO,
  nosDias,
  porcentagemDeBps,
  reais,
} from "@/lib/afiliados/validacao";

export const Route = createFileRoute("/affiliates/")({ component: Apresentacao });

/**
 * A porta de entrada do programa. Os números (porcentagem, prazo, dias de
 * repasse, mínimo) vêm do banco — se a equipe mudar a regra, a página muda junto.
 * Enquanto carregam, os números simplesmente não aparecem: melhor um texto
 * sem número do que um número errado.
 */
function Apresentacao() {
  const { user } = useAuth();
  const { data: regras } = useRegrasPublicas();

  const comissao = regras ? porcentagemDeBps(regras.comissao_bps) : null;
  const fechado = regras && !regras.programa_ativo;

  return (
    <>
      <TopoPublico
        direita={
          user ? (
            <Link
              to="/affiliates/dashboard"
              className="inline-flex h-10 items-center rounded-full bg-white px-4 text-sm font-semibold text-black"
            >
              Meu painel
            </Link>
          ) : (
            <Link
              to="/affiliates/login"
              className="inline-flex h-10 items-center rounded-full border border-white/15 px-4 text-sm font-medium text-white hover:bg-white/5"
            >
              Entrar
            </Link>
          )
        }
      />

      <main className="mx-auto w-full max-w-6xl px-4 pb-20 sm:px-6">
        <section className="pt-8 sm:pt-16">
          <span className="fly-label text-[#ff8a3d]">Programa de consultores</span>
          <h1 className="fly-headline mt-4 max-w-4xl">
            Seja consultor FlyDelivery.
            <br />
            <span className="text-white/45">Comissão sobre cada mensalidade paga.</span>
          </h1>
          <p className="fly-body mt-6 max-w-xl text-white/60">
            Você apresenta o FlyDelivery a restaurantes. Cada loja que entra pelo seu link gera{" "}
            {comissao ? (
              <strong className="font-semibold text-white">{comissao} de comissão</strong>
            ) : (
              "comissão"
            )}{" "}
            sobre o que ela paga, todo mês em que continuar ativa e pagando.
          </p>
          {regras?.desconto_ligado && regras.desconto_bps ? (
            <p className="mt-3 max-w-xl text-sm leading-relaxed text-white/75">
              E o seu cliente ainda ganha{" "}
              <strong className="font-semibold text-white">
                {porcentagemDeBps(regras.desconto_bps)} de desconto na mensalidade do Premium
                Mensal
              </strong>
              {regras.desconto_cobrancas == null
                ? ", em todas as renovações enquanto a assinatura estiver ativa"
                : regras.desconto_cobrancas === 1
                  ? ", na primeira mensalidade"
                  : `, nas primeiras ${regras.desconto_cobrancas} mensalidades`}
              , assinando pelo seu link.
            </p>
          ) : null}
          <p className="mt-3 max-w-xl text-xs leading-relaxed text-white/40">
            Não existe ganho fixo nem garantido: você recebe uma parte do que as lojas indicadas
            efetivamente pagam. Sem loja pagando, não há comissão.
          </p>

          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            {fechado ? (
              <p className="rounded-full border border-white/10 px-5 py-3 text-sm text-white/60">
                O programa está fechado para novos cadastros no momento.
              </p>
            ) : (
              <Link
                to="/affiliates/register"
                className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-[#ff5a00] px-6 text-sm font-semibold text-white hover:bg-[#ff7a2b]"
              >
                Quero ser consultor <ArrowRight className="size-4" />
              </Link>
            )}
            <Link
              to="/affiliates/login"
              className="inline-flex h-12 items-center justify-center rounded-full border border-white/15 px-6 text-sm font-medium text-white hover:bg-white/5"
            >
              Já sou consultor
            </Link>
          </div>
        </section>

        <section className="mt-16 grid gap-4 sm:mt-24 sm:grid-cols-3" aria-label="Como funciona">
          {[
            {
              icone: <Link2 className="size-5" />,
              titulo: "1. Pegue seu link",
              texto:
                "Depois que a equipe aprova o seu cadastro, você recebe um link e um código só seus.",
            },
            {
              icone: <Repeat className="size-5" />,
              titulo: "2. Indique restaurantes",
              texto:
                regras && regras.dias_do_link
                  ? `Quem clicar no seu link e criar a conta em até ${regras.dias_do_link} dias fica ligado a você.`
                  : "Quem clicar no seu link e criar a conta fica ligado a você, sem prazo para expirar.",
            },
            {
              icone: <Wallet className="size-5" />,
              titulo: "3. Receba por Pix",
              texto: regras
                ? `A equipe faz o Pix do seu saldo ${nosDias(regras.dias_de_repasse)} de cada mês, a partir de ${reais(regras.saque_minimo_cents)}. Você não precisa pedir.`
                : "A equipe faz o Pix do seu saldo em dias fixos do mês. Você não precisa pedir.",
            },
          ].map((passo) => (
            <div
              key={passo.titulo}
              className="rounded-[18px] border border-white/[0.08] bg-[#080808] p-5 sm:p-6"
            >
              <span className="grid size-10 place-items-center rounded-full bg-[#ff5a00]/12 text-[#ff8a3d]">
                {passo.icone}
              </span>
              <h2 className="mt-4 text-lg font-medium">{passo.titulo}</h2>
              <p className="mt-1.5 text-sm leading-relaxed text-white/55">{passo.texto}</p>
            </div>
          ))}
        </section>

        <section
          id="eu-quero"
          aria-label="Veio do workshop ou do EU QUERO"
          className="mt-16 rounded-[24px] border border-[#ff5a00]/25 bg-[#ff5a00]/[0.04] p-5 sm:mt-24 sm:p-8"
        >
          <span className="fly-label text-[#ff8a3d]">Workshop Affiliate FlyDelivery</span>
          <h2 className="fly-subheading mt-3">Comentou “EU QUERO”? Siga por aqui.</h2>
          <ol className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[
              {
                icone: <MessageCircle className="size-5" />,
                titulo: "Comentou “EU QUERO”",
                texto: "Você recebe no direct o link desta página.",
              },
              {
                icone: <ArrowRight className="size-5" />,
                titulo: "Faz o cadastro",
                texto: "Nome, e-mail, celular, senha e o aceite das regras. Leva poucos minutos.",
              },
              {
                icone: <Link2 className="size-5" />,
                titulo: "A equipe analisa",
                texto: "Com o cadastro aprovado, você recebe o seu link e o seu código.",
              },
              {
                icone: <Smartphone className="size-5" />,
                titulo: "Acompanha no celular",
                texto:
                  "No app FlyDelivery Consultor você vê cada loja que trouxe e a comissão de cada uma.",
              },
            ].map((passo, i) => (
              <li
                key={passo.titulo}
                className="rounded-[18px] border border-white/[0.08] bg-[#080808] p-5"
              >
                <span className="grid size-10 place-items-center rounded-full bg-[#ff5a00]/12 text-[#ff8a3d]">
                  {passo.icone}
                </span>
                <h3 className="mt-4 font-medium">
                  {i + 1}. {passo.titulo}
                </h3>
                <p className="mt-1.5 text-sm leading-relaxed text-white/55">{passo.texto}</p>
              </li>
            ))}
          </ol>
          {fechado ? null : (
            <Link
              to="/affiliates/register"
              className="mt-6 inline-flex h-12 items-center justify-center gap-2 rounded-full bg-[#ff5a00] px-6 text-sm font-semibold text-white hover:bg-[#ff7a2b]"
            >
              Fazer meu cadastro <ArrowRight className="size-4" />
            </Link>
          )}
        </section>

        <section
          id="regras"
          className="mt-16 rounded-[24px] border border-white/[0.08] bg-[#080808] p-5 sm:mt-24 sm:p-8"
        >
          <h2 className="fly-subheading">Regras do programa</h2>
          <ul className="mt-5 space-y-3 text-sm leading-relaxed text-white/65">
            {regrasDoPrograma(regras).map((regra) => (
              <li key={regra}>• {regra}</li>
            ))}
          </ul>
          <p className="mt-5 text-xs text-white/40">
            Versão das regras: {TERMOS_DO_AFILIADO_VERSAO}
          </p>
        </section>
      </main>
      <footer className="px-5 pb-8 text-center text-xs text-white/65">
        <ConnectflySignature />
      </footer>
    </>
  );
}
