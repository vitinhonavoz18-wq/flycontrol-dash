import { useCallback, useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Check, ChevronDown, ChevronRight, Circle, Share2 } from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent } from "@/components/ui/card";
import { useTrial } from "@/components/trial/TrialProvider";
import { registrarLinkCompartilhado, sinaisDaLoja } from "@/lib/onboarding/onboarding.functions";
import { garantirContagemCents } from "@/lib/billing/ativarContagemCents.functions";
import {
  lojaPronta,
  primeirosPassos,
  progressoDaLoja,
  tudoFeito,
  type Passo,
  type SinaisDaLoja,
} from "@/lib/onboarding/primeirosPassos";

type Sinais = SinaisDaLoja & { link: string | null };

/** Lembra neste aparelho se a lista está recolhida, loja por loja. */
const chaveMinimizado = (tenantId: string) => `flydelivery.passos-recolhidos.${tenantId}`;

/**
 * "Prepare sua loja" — a lista de primeiros passos no painel.
 *
 * ELA É UM ANDAIME, NÃO UM MÓVEL: aparece enquanto falta alguma coisa e some
 * sozinha quando tudo estiver feito. E NADA SE MARCA SOZINHO: cada item é
 * conferido no servidor contra um dado real.
 */
export function PrimeirosPassosCard({ tenantId }: { tenantId?: string | null }) {
  const buscar = useServerFn(sinaisDaLoja);
  const ligarContagem = useServerFn(garantirContagemCents);
  const registrarLink = useServerFn(registrarLinkCompartilhado);
  const { situation } = useTrial();
  const [sinais, setSinais] = useState<Sinais | null>(null);
  const [minimizado, setMinimizado] = useState(false);

  const carregar = useCallback(async () => {
    try {
      // A lista é da loja que está escolhida no topo.
      const r = (await buscar({ data: tenantId ? { tenantId } : {} })) as Sinais | null;
      const validos = r && typeof r.produtos === "number" ? r : null;
      setSinais(validos);

      // Loja pronta para vender é loja pronta para contar. O servidor confere
      // tudo de novo e não faz nada se a contagem já estiver valendo.
      if (validos && lojaPronta(validos) && tenantId) {
        await ligarContagem({ data: { tenantId } }).catch(() => {
          // A cobrança nunca pode derrubar o painel de pedidos. Se falhar,
          // o próximo carregamento tenta de novo.
        });
      }
    } catch {
      setSinais(null);
    }
  }, [buscar, ligarContagem, tenantId]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  useEffect(() => {
    if (!tenantId) return;
    try {
      setMinimizado(localStorage.getItem(chaveMinimizado(tenantId)) === "1");
    } catch {
      // Sem armazenamento: começa aberta.
    }
  }, [tenantId]);

  if (!sinais || tudoFeito(sinais)) return null;
  // Loja antiga que já vende não precisa voltar a ver tarefa por faltar capa.
  if (lojaPronta(sinais) && situation !== "trial") return null;

  const passos = primeirosPassos(sinais);
  const { feitos, total, percent } = progressoDaLoja(sinais);

  function alternar() {
    setMinimizado((antes) => {
      try {
        if (tenantId) localStorage.setItem(chaveMinimizado(tenantId), antes ? "0" : "1");
      } catch {
        // Vale só até recarregar.
      }
      return !antes;
    });
  }

  async function compartilhar(link: string) {
    try {
      if (navigator.share) await navigator.share({ title: "Nosso cardápio", url: link });
      else {
        await navigator.clipboard.writeText(link);
        toast.success("Link do cardápio copiado. Agora é só enviar aos seus clientes.");
      }
    } catch {
      return; // Desistiu de compartilhar: o passo continua em aberto.
    }
    if (!tenantId) return;
    await registrarLink({ data: { tenantId } }).catch(() => undefined);
    void carregar();
  }

  return (
    <Card className="mb-6 border-primary/20 bg-gradient-to-br from-card to-primary/5">
      <CardContent className="p-4 sm:p-5">
        <button
          type="button"
          onClick={alternar}
          aria-expanded={!minimizado}
          aria-controls="lista-de-passos"
          className="flex w-full items-center justify-between gap-3 rounded-lg text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
        >
          <span>
            <span className="block text-sm font-bold">
              Seu negócio está {percent}% configurado.
            </span>
            <span className="text-xs text-muted-foreground">
              {feitos} de {total} etapas concluídas
            </span>
          </span>
          <ChevronDown
            aria-hidden="true"
            className={`h-5 w-5 shrink-0 text-muted-foreground transition-transform duration-200 ${minimizado ? "" : "rotate-180"}`}
          />
          <span className="sr-only">{minimizado ? "Mostrar a lista" : "Recolher a lista"}</span>
        </button>

        <div
          className="mt-3 h-2 overflow-hidden rounded-full bg-muted"
          role="progressbar"
          aria-valuenow={percent}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Configuração do seu negócio"
        >
          <div
            className="h-full origin-left rounded-full bg-primary transition-transform duration-700"
            style={{ transform: `scaleX(${percent / 100})` }}
          />
        </div>

        {!minimizado && (
          <ul id="lista-de-passos" className="mt-3 grid grid-cols-1 gap-1 sm:grid-cols-2">
            {passos.map((passo) => (
              <li key={passo.id}>
                <LinhaDoPasso passo={passo} link={sinais.link} aoCompartilhar={compartilhar} />
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

const LINHA = "flex min-h-11 w-full items-center gap-2 rounded-lg px-2 text-left text-sm";
const CLICAVEL = `${LINHA} font-semibold transition-colors hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary`;

function LinhaDoPasso({
  passo,
  link,
  aoCompartilhar,
}: {
  passo: Passo;
  link: string | null;
  aoCompartilhar: (link: string) => Promise<void>;
}) {
  if (passo.feito) {
    return (
      <div className={`${LINHA} text-muted-foreground`}>
        <Check
          className="h-4 w-4 shrink-0 text-primary motion-safe:animate-in motion-safe:zoom-in motion-safe:duration-300"
          aria-hidden="true"
        />
        <span className="line-through">{passo.rotulo}</span>
        <span className="sr-only">(concluído)</span>
      </div>
    );
  }

  const conteudo = (Fim?: typeof ChevronRight) => (
    <>
      <Circle className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span className="flex-1">{passo.rotulo}</span>
      {Fim && <Fim className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />}
    </>
  );

  if (passo.id === "compartilhar" && link) {
    return (
      <button type="button" className={CLICAVEL} onClick={() => void aoCompartilhar(link)}>
        {conteudo(Share2)}
      </button>
    );
  }
  if (passo.para) {
    return (
      <Link
        to={passo.para}
        search={(passo.aba ? { aba: passo.aba } : {}) as never}
        className={CLICAVEL}
      >
        {conteudo(ChevronRight)}
      </Link>
    );
  }
  return <div className={`${LINHA} font-semibold`}>{conteudo()}</div>;
}
