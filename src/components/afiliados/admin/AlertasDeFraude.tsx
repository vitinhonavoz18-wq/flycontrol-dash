import { ShieldAlert } from "lucide-react";
import { useAlertasDeFraude } from "@/lib/afiliados/admin";
import { TIPO_DE_ALERTA } from "@/lib/afiliados/adminRotulos";
import { mensagemDeErro } from "@/lib/afiliados/validacao";

/**
 * Lojas indicadas que merecem um olhar da equipe: autoindicação provável,
 * loja duplicada ou dono que já era cliente. Calculado na hora, então pega
 * também o que foi preenchido depois do cadastro. Ninguém é bloqueado por
 * causa disto: a equipe decide se cancela a indicação.
 */
export function AlertasDeFraude() {
  const consulta = useAlertasDeFraude();

  if (consulta.isLoading) return null;
  if (consulta.isError) {
    return (
      <p className="rounded-md border border-destructive/40 p-3 text-sm text-destructive">
        Não foi possível conferir os alertas de fraude: {mensagemDeErro(consulta.error)}
      </p>
    );
  }

  const alertas = consulta.data ?? [];
  if (alertas.length === 0) {
    return (
      <p
        className="flex items-center gap-2 rounded-md border p-3 text-sm text-muted-foreground"
        data-testid="alertas-de-fraude"
      >
        <ShieldAlert className="h-4 w-4" /> Nenhum alerta de fraude nas lojas indicadas.
      </p>
    );
  }

  return (
    <section
      className="space-y-2 rounded-md border border-amber-500/40 bg-amber-500/5 p-3"
      data-testid="alertas-de-fraude"
      aria-label="Alertas de fraude"
    >
      <p className="flex items-center gap-2 text-sm font-semibold">
        <ShieldAlert className="h-4 w-4 text-amber-600" />
        {alertas.length === 1 ? "1 loja para conferir" : `${alertas.length} alertas para conferir`}
      </p>
      <ul className="space-y-1.5 text-sm">
        {alertas.map((a) => {
          const t = TIPO_DE_ALERTA[a.tipo] ?? { rotulo: a.tipo, explica: "" };
          return (
            <li key={`${a.indicacao_id}-${a.tipo}`} className="rounded border bg-card p-2">
              <p>
                <strong>{a.loja}</strong> · consultor {a.afiliado}
              </p>
              <p className="text-xs text-muted-foreground" title={t.explica}>
                <span className="font-medium text-amber-700 dark:text-amber-400">{t.rotulo}:</span>{" "}
                {a.detalhe}
              </p>
            </li>
          );
        })}
      </ul>
      <p className="text-xs text-muted-foreground">
        Ninguém é bloqueado por um alerta. Se confirmar a fraude, cancele a indicação na lista
        abaixo: as próximas faturas param de gerar comissão.
      </p>
    </section>
  );
}
