import { Copy, MessageCircle, PartyPopper } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useConfiguracoesAdmin, type FichaDoAfiliado } from "@/lib/afiliados/admin";
import { linkDasBoasVindas, mensagemDeBoasVindas } from "@/lib/afiliados/boasVindas";
import { copiar } from "@/lib/afiliados/copiar";
import { cn } from "@/lib/utils";

/**
 * Logo depois de aprovar, quem aprovou manda as boas-vindas ao consultor:
 * um toque abre o WhatsApp dele com a mensagem pronta (código, link, portal
 * e próximos passos). Também serve para reenviar depois, se ele perder.
 */
export function CartaoDeBoasVindas({
  a,
  acabouDeAprovar,
}: {
  a: FichaDoAfiliado;
  acabouDeAprovar: boolean;
}) {
  const config = useConfiguracoesAdmin();
  if (a.status !== "active") return null;
  if (!config.data) return null;

  const mensagem = mensagemDeBoasVindas({
    nome: a.nome,
    codigo: a.codigo,
    comissaoBps: a.comissao_bps,
    minimoCents: config.data.saque_minimo_cents,
    diasDeRepasse: config.data.dias_de_repasse,
    base: config.data.base,
  });
  const whatsapp = linkDasBoasVindas(a.telefone, mensagem);

  return (
    <Card className={cn(acabouDeAprovar && "border-emerald-500/50 bg-emerald-500/5")}>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <PartyPopper className="h-4 w-4" />
          {acabouDeAprovar ? "Aprovado! Agora envie as boas-vindas" : "Mensagem de boas-vindas"}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">
          Vai pelo seu WhatsApp, com código, link, portal e próximos passos já escritos. As regras
          da mensagem saem das configurações do programa.
        </p>
        <details className="rounded-md border bg-muted/30 p-3 text-sm">
          <summary className="cursor-pointer select-none font-medium">Ver a mensagem</summary>
          <p className="mt-2 whitespace-pre-wrap text-muted-foreground">{mensagem}</p>
        </details>
        <div className="flex flex-wrap gap-2">
          {whatsapp ? (
            <Button asChild>
              <a href={whatsapp} target="_blank" rel="noreferrer">
                <MessageCircle className="mr-1.5 h-4 w-4" /> Enviar no WhatsApp
              </a>
            </Button>
          ) : (
            <p className="self-center text-sm text-amber-700 dark:text-amber-400">
              Sem celular válido no cadastro. Copie a mensagem e envie por outro canal.
            </p>
          )}
          <Button
            variant="outline"
            onClick={async () => {
              const ok = await copiar(mensagem);
              if (ok) toast.success("Mensagem copiada.");
              else toast.error("Não foi possível copiar. Abra a mensagem e copie à mão.");
            }}
          >
            <Copy className="mr-1.5 h-4 w-4" /> Copiar mensagem
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
