import { Link } from "@tanstack/react-router";
import { ChevronRight, UserPlus } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useAfiliadosAdmin } from "@/lib/afiliados/admin";
import {
  esperaAtrasada,
  filaPorChegada,
  PRAZO_DA_ANALISE_HORAS,
  tempoDeEspera,
} from "@/lib/afiliados/boasVindas";
import { cn } from "@/lib/utils";

/**
 * A fila de cadastros de consultor esperando análise, do mais antigo para o
 * mais novo — como a fila de pedidos da cozinha: quem chegou primeiro sai
 * primeiro. Quem passou do prazo aparece em vermelho.
 */
export function FilaDeAprovacao({ total }: { total: number }) {
  const pendentes = useAfiliadosAdmin({ busca: "", status: "pending", pagina: 1 });
  if (total <= 0) return null;
  const fila = filaPorChegada(pendentes.data?.itens ?? []).slice(0, 5);
  const atrasados = fila.filter((p) => esperaAtrasada(p.criado_em)).length;

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          <UserPlus className="h-4 w-4" /> Fila de aprovação
          <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-xs text-amber-700 dark:text-amber-400">
            {total} {total === 1 ? "cadastro" : "cadastros"}
          </span>
          {atrasados > 0 ? (
            <span className="rounded-full bg-red-500/15 px-2 py-0.5 text-xs text-red-700 dark:text-red-400">
              {atrasados} {atrasados === 1 ? "passou" : "passaram"} de {PRAZO_DA_ANALISE_HORAS} h
            </span>
          ) : null}
        </CardTitle>
      </CardHeader>
      <CardContent>
        {pendentes.isLoading ? (
          <p className="text-sm text-muted-foreground">Carregando a fila…</p>
        ) : pendentes.isError ? (
          <p className="text-sm text-muted-foreground">
            Não foi possível carregar a fila agora. Veja a lista completa, filtro Pendente.
          </p>
        ) : (
          <ul className="divide-y">
            {fila.map((p) => (
              <li key={p.id}>
                <Link
                  to="/admin/affiliates/partners/$affiliateId"
                  params={{ affiliateId: p.id }}
                  className="flex items-center justify-between gap-3 py-2.5 hover:bg-muted/40"
                >
                  <div className="min-w-0">
                    <p className="truncate font-medium">{p.nome}</p>
                    <p className="truncate text-xs text-muted-foreground">{p.email}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span
                      className={cn(
                        "text-xs",
                        esperaAtrasada(p.criado_em)
                          ? "font-medium text-red-700 dark:text-red-400"
                          : "text-muted-foreground",
                      )}
                    >
                      esperando {tempoDeEspera(p.criado_em)}
                    </span>
                    <ChevronRight className="h-4 w-4 text-muted-foreground" />
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
        {total > fila.length && !pendentes.isLoading ? (
          <Link
            to="/admin/affiliates/partners"
            className="mt-2 inline-block text-sm text-primary hover:underline"
          >
            Ver todos os {total} cadastros pendentes
          </Link>
        ) : null}
      </CardContent>
    </Card>
  );
}
