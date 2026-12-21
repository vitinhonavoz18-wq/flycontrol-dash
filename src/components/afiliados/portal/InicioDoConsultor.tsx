import { Link } from "@tanstack/react-router";
import { CalendarClock, ChevronRight, Share2 } from "lucide-react";
import { useState } from "react";
import { copiar } from "@/lib/afiliados/copiar";
import {
  mensagemParaCompartilhar,
  previsaoDoMeuRepasse,
  totalAReceber,
} from "@/lib/afiliados/inicioDoConsultor";
import { useComissoes, type PerfilDoAfiliado, type ResumoDoAfiliado } from "@/lib/afiliados/portal";
import { SITUACAO_DA_COMISSAO } from "@/lib/afiliados/situacoes";
import { dataCurta, mensagemDeErro, proximoRepasse, reais } from "@/lib/afiliados/validacao";
import { cn } from "@/lib/utils";
import { Carregando, Erro, Painel, Selo, Vazio } from "./Pecas";

/**
 * O cartão principal do celular: quanto o consultor tem a receber e quando
 * cai o próximo Pix. É a pergunta que ele faz toda vez que abre o app.
 */
export function CartaoDoSaldo({
  perfil,
  resumo,
}: {
  perfil: PerfilDoAfiliado;
  resumo: ResumoDoAfiliado;
}) {
  const proximo = proximoRepasse(perfil.dias_de_repasse);
  const previsao = previsaoDoMeuRepasse({
    resumo,
    minimoCents: perfil.saque_minimo_cents,
    temPix: Boolean(perfil.pix_chave?.trim()),
    diasParaLiberar: perfil.dias_para_liberar,
    proximo,
  });
  const partes = [
    { rotulo: "Pendente", valor: resumo.pendente_cents, cor: "text-[#ff8a3d]" },
    { rotulo: "A receber", valor: resumo.disponivel_cents, cor: "text-emerald-400" },
    { rotulo: "Em repasse", valor: resumo.solicitado_cents, cor: "text-[#5cb8ff]" },
  ];

  return (
    <Painel destaque className="space-y-4">
      <div data-testid="cartao-do-saldo">
        <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-white/50">
          Total a receber
        </p>
        <p
          className="mt-1 text-[2.4rem] font-semibold leading-none tracking-[-0.03em] text-white tabular-nums"
          data-testid="total-a-receber"
        >
          {reais(totalAReceber(resumo))}
        </p>
        <p className="mt-1 text-xs text-white/45">
          Já recebido no total: {reais(resumo.recebido_cents)}
        </p>
      </div>

      <dl className="grid grid-cols-3 gap-2 border-t border-white/[0.06] pt-3">
        {partes.map((p) => (
          <div key={p.rotulo} className="min-w-0">
            <dt className="text-[10px] uppercase tracking-[0.1em] text-white/40">{p.rotulo}</dt>
            <dd className={cn("mt-0.5 truncate text-sm font-semibold tabular-nums", p.cor)}>
              {reais(p.valor)}
            </dd>
          </div>
        ))}
      </dl>

      <div
        className={cn(
          "rounded-[14px] border p-3",
          previsao.tom === "verde"
            ? "border-emerald-500/25 bg-emerald-500/[0.06]"
            : previsao.tom === "azul"
              ? "border-[#008cff]/25 bg-[#008cff]/[0.06]"
              : "border-[#ff5a00]/25 bg-[#ff5a00]/[0.06]",
        )}
        data-testid="previsao-do-repasse"
      >
        <p className="flex items-center gap-2 text-sm font-medium text-white">
          <CalendarClock className="size-4 text-white/70" /> {previsao.titulo}
        </p>
        {previsao.valorCents && previsao.valorCents > 0 ? (
          <p className="mt-1 text-xl font-semibold text-white tabular-nums">
            {reais(previsao.valorCents)}
          </p>
        ) : null}
        <p className="mt-1 text-xs text-white/60">{previsao.detalhe}</p>
        {!perfil.pix_chave?.trim() ? (
          <Link
            to="/affiliates/dashboard/settings"
            className="mt-2 inline-flex text-xs font-semibold text-[#ff8a3d] underline"
          >
            Cadastrar chave Pix
          </Link>
        ) : null}
      </div>
    </Painel>
  );
}

/**
 * Compartilhar o link pelo próprio celular (WhatsApp, Instagram...). Onde o
 * navegador não sabe compartilhar, copia o link.
 */
export function BotaoCompartilhar({
  codigo,
  className,
  descontoBps,
  descontoCobrancas,
}: {
  codigo: string;
  className?: string;
  descontoBps?: number | null;
  descontoCobrancas?: number | null;
}) {
  const [aviso, setAviso] = useState<string | null>(null);
  async function aoTocar() {
    const m = mensagemParaCompartilhar(codigo, descontoBps, descontoCobrancas);
    const nav = typeof navigator !== "undefined" ? navigator : undefined;
    if (nav?.share) {
      try {
        await nav.share({ title: m.titulo, text: m.texto, url: m.url });
        return;
      } catch (e) {
        // Fechou a janela de compartilhar: não é erro.
        if (e instanceof DOMException && e.name === "AbortError") return;
      }
    }
    const ok = await copiar(`${m.texto} ${m.url}`);
    setAviso(ok ? "Link copiado. Agora é só colar na conversa." : "Não deu para copiar.");
    window.setTimeout(() => setAviso(null), 2500);
  }
  return (
    <div className={className}>
      <button
        type="button"
        onClick={aoTocar}
        data-testid="compartilhar-link"
        className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-full bg-[#ff5a00] px-5 text-sm font-semibold text-white hover:bg-[#ff7a2b]"
      >
        <Share2 className="size-4" /> Compartilhar meu link
      </button>
      {aviso ? (
        <p className="mt-2 text-center text-xs text-white/60" aria-live="polite">
          {aviso}
        </p>
      ) : null}
    </div>
  );
}

/** As últimas comissões, com a loja de cada uma. Tocar abre o extrato da loja. */
export function ComissoesRecentes() {
  const consulta = useComissoes({ situacao: "", dias: null, pagina: 1 });
  return (
    <section aria-label="Comissões recentes" className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-medium text-white">Comissões recentes</h2>
        <Link
          to="/affiliates/dashboard/commissions"
          className="text-xs font-medium text-[#ff8a3d] hover:underline"
        >
          Ver todas
        </Link>
      </div>
      {consulta.isLoading ? (
        <Carregando linhas={3} altura="h-16" />
      ) : consulta.isError ? (
        <Erro mensagem={mensagemDeErro(consulta.error)} tentarDeNovo={() => consulta.refetch()} />
      ) : !consulta.data || consulta.data.itens.length === 0 ? (
        <Vazio
          titulo="Nenhuma comissão ainda"
          texto="Quando uma loja que veio pelo seu link pagar a fatura, a comissão aparece aqui."
        />
      ) : (
        <ul className="space-y-2" data-testid="comissoes-recentes">
          {consulta.data.itens.slice(0, 5).map((c) => {
            const s = SITUACAO_DA_COMISSAO[c.situacao] ?? SITUACAO_DA_COMISSAO.pending;
            const conteudo = (
              <>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-white">{c.loja}</p>
                  <p className="text-xs text-white/45">{dataCurta(c.data)}</p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <span className="text-sm font-semibold text-white tabular-nums">
                    {reais(c.comissao_cents)}
                  </span>
                  <Selo tom={s.tom}>{s.rotulo}</Selo>
                </div>
                {c.indicacao_id ? <ChevronRight className="size-4 shrink-0 text-white/30" /> : null}
              </>
            );
            const classe =
              "flex items-center gap-3 rounded-[14px] border border-white/[0.08] bg-[#0a0a0a] p-3";
            return (
              <li key={c.id}>
                {c.indicacao_id ? (
                  <Link
                    to="/affiliates/dashboard/lojas/$referralId"
                    params={{ referralId: c.indicacao_id }}
                    className={cn(classe, "active:bg-white/[0.04]")}
                  >
                    {conteudo}
                  </Link>
                ) : (
                  <div className={classe}>{conteudo}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
