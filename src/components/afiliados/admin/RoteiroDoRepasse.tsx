import { BellRing, CheckCircle2, Circle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { ResumoAdmin } from "@/lib/afiliados/admin";
import {
  hojeEhDiaDeRepasse,
  lembreteDaVespera,
  passosDaRotina,
  type PassoDaRotina,
} from "@/lib/afiliados/rotinaDeRepasse";

/**
 * O aviso da véspera (dias 9 e 19). Some sozinho fora da véspera.
 */
export function AvisoDaVespera({ resumo }: { resumo: ResumoAdmin | undefined }) {
  const aviso = lembreteDaVespera(resumo);
  if (!aviso) return null;
  return (
    <div
      role="status"
      data-testid="aviso-vespera-repasse"
      className="flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200"
    >
      <BellRing className="mt-0.5 h-4 w-4 shrink-0" />
      <div>
        <p className="font-medium">{aviso.titulo}</p>
        <p className="text-xs">{aviso.detalhe}</p>
      </div>
    </div>
  );
}

/**
 * O passo a passo do dia de repasse: conferir, pagar o Pix, marcar pago e
 * avisar o consultor. Cada passo diz o que falta e leva à lista certa.
 */
export function RoteiroDoRepasse({
  resumo,
  aoFiltrar,
}: {
  resumo: ResumoAdmin;
  aoFiltrar: (filtro: NonNullable<PassoDaRotina["filtro"]>) => void;
}) {
  const passos = passosDaRotina(resumo);
  const hoje = hojeEhDiaDeRepasse(resumo.dias_de_repasse);
  return (
    <Card data-testid="roteiro-do-repasse">
      <CardHeader className="pb-2">
        <CardTitle className="text-base">
          {hoje ? "Hoje é dia de repasse: siga os passos" : "Passo a passo do dia de repasse"}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {passos.map((p) => (
          <div key={p.titulo} className="flex items-start gap-3">
            {p.feito ? (
              <CheckCircle2
                className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600"
                aria-label="Feito"
              />
            ) : (
              <Circle
                className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground"
                aria-label="A fazer"
              />
            )}
            <div className="min-w-0 flex-1">
              <p className={p.feito ? "text-sm text-muted-foreground" : "text-sm font-medium"}>
                {p.titulo}
              </p>
              <p className="text-xs text-muted-foreground">{p.detalhe}</p>
            </div>
            {p.filtro && !p.feito ? (
              <Button
                size="sm"
                variant="outline"
                className="shrink-0"
                onClick={() => p.filtro && aoFiltrar(p.filtro)}
              >
                Abrir lista
              </Button>
            ) : null}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
