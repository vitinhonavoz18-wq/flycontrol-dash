import { createFileRoute, Link } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { BadgeDollarSign, ChevronRight, Store, Wallet } from "lucide-react";
import { useEffect, useRef } from "react";
import {
  Carregando,
  Erro,
  Painel,
  TituloDaPagina,
  Vazio,
} from "@/components/afiliados/portal/Pecas";
import { textoDoAviso } from "@/lib/afiliados/avisos";
import { marcarAvisosLidos, useAvisos, type AvisoDoConsultor } from "@/lib/afiliados/portal";
import { dataCurta, mensagemDeErro } from "@/lib/afiliados/validacao";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/affiliates/dashboard/avisos")({ component: Avisos });

const ICONE: Record<AvisoDoConsultor["tipo"], typeof Store> = {
  loja_cadastrada: Store,
  comissao_liberada: BadgeDollarSign,
  repasse_pago: Wallet,
};

/**
 * A central de avisos: loja nova pelo link, comissão liberada e repasse
 * pago. Abrir a tela marca tudo como lido (o destaque some na próxima
 * visita, não na hora, para o consultor ver o que era novo).
 */
function Avisos() {
  const consulta = useAvisos();
  const qc = useQueryClient();
  const marcado = useRef(false);

  useEffect(() => {
    if (marcado.current || !consulta.data || consulta.data.novos === 0) return;
    marcado.current = true;
    marcarAvisosLidos()
      .then(() => qc.setQueryData(["afiliado", "avisos"], { ...consulta.data, novos: 0 }))
      .catch(() => {
        marcado.current = false;
      });
  }, [consulta.data, qc]);

  return (
    <div>
      <TituloDaPagina titulo="Avisos" texto="O que aconteceu com as suas lojas e o seu dinheiro." />
      {consulta.isLoading ? (
        <Carregando linhas={4} />
      ) : consulta.isError ? (
        <Erro mensagem={mensagemDeErro(consulta.error)} tentarDeNovo={() => consulta.refetch()} />
      ) : !consulta.data || consulta.data.itens.length === 0 ? (
        <Vazio
          titulo="Nenhum aviso ainda"
          texto="Quando uma loja criar a conta pelo seu link, uma comissão for liberada ou um repasse for pago, você vê aqui."
        />
      ) : (
        <ul className="space-y-2" data-testid="lista-de-avisos">
          {consulta.data.itens.map((a) => {
            const t = textoDoAviso(a);
            const Icone = ICONE[a.tipo] ?? Store;
            const corpo = (
              <Painel
                className={cn(
                  "flex items-start gap-3",
                  a.novo && "border-[#ff5a00]/35 bg-[#ff5a00]/[0.04]",
                )}
              >
                <span className="grid size-9 shrink-0 place-items-center rounded-full bg-white/5 text-[#ff8a3d]">
                  <Icone className="size-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-white">
                    {t.titulo}
                    {a.novo ? (
                      <span className="ml-2 rounded-full bg-[#ff5a00] px-2 py-0.5 text-[10px] font-semibold uppercase text-white">
                        Novo
                      </span>
                    ) : null}
                  </p>
                  <p className="mt-0.5 text-sm text-white/60">{t.detalhe}</p>
                  <p className="mt-1 text-xs text-white/40">{dataCurta(a.quando)}</p>
                </div>
                {a.indicacao_id ? (
                  <ChevronRight className="mt-2 size-4 shrink-0 text-white/30" />
                ) : null}
              </Painel>
            );
            return (
              <li key={a.chave}>
                {a.indicacao_id ? (
                  <Link
                    to="/affiliates/dashboard/lojas/$referralId"
                    params={{ referralId: a.indicacao_id }}
                    className="block"
                  >
                    {corpo}
                  </Link>
                ) : a.tipo === "repasse_pago" ? (
                  <Link to="/affiliates/dashboard/withdrawals" className="block">
                    {corpo}
                  </Link>
                ) : (
                  corpo
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
