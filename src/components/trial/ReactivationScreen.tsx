import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import {
  ClipboardList,
  LogOut,
  MessageCircle,
  Package,
  Settings2,
  ShieldCheck,
} from "lucide-react";
import { BrandLogo } from "@/components/brand/BrandLogo";
import { Button } from "@/components/ui/button";
import {
  getReactivationSummary,
  type ReactivationSummary,
} from "@/lib/billing/trialState.functions";
import { WHATSAPP_LINK } from "@/lib/landing/contato";
import { PlanChoice } from "./PlanChoice";
import { useTrial } from "./TrialProvider";

/** A tela de quem terminou o teste. Tudo o que aparece aqui é número real. */
export function ReactivationScreen({
  onFinishOrders,
  onSignOut,
}: {
  onFinishOrders: () => void;
  onSignOut: () => void;
}) {
  const { state } = useTrial();
  const fetchSummary = useServerFn(getReactivationSummary);
  const [summary, setSummary] = useState<ReactivationSummary | null>(null);
  const plans = useRef<HTMLDivElement>(null);
  const companyId = state?.companyId;

  useEffect(() => {
    if (!companyId) return;
    let cancelled = false;
    fetchSummary({ data: { companyId } })
      .then((r) => !cancelled && setSummary(r))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [companyId, fetchSummary]);

  const stats = summary
    ? [
        { icon: Package, value: summary.products, label: "Produtos cadastrados" },
        { icon: ClipboardList, value: summary.orders, label: "Pedidos recebidos" },
        {
          icon: Settings2,
          value: `${summary.stepsDone} de ${summary.stepsTotal}`,
          label: "Etapas configuradas",
        },
      ].filter((s) => s.value !== 0)
    : [];

  return (
    <div className="min-h-dvh bg-background">
      <header className="safe-x border-b border-border">
        <div className="mx-auto flex h-16 max-w-4xl items-center justify-between px-4">
          <BrandLogo className="h-8" eager />
          <Button variant="ghost" className="h-11" onClick={onSignOut}>
            <LogOut className="h-4 w-4" aria-hidden="true" /> Sair
          </Button>
        </div>
      </header>

      <main className="safe-x mx-auto max-w-4xl space-y-8 px-4 py-8 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 motion-safe:duration-500 sm:py-12">
        <section className="space-y-4 text-center">
          {summary?.companyName && (
            <p className="text-sm font-semibold text-primary-ink">{summary.companyName}</p>
          )}
          <h1 className="mx-auto max-w-2xl text-balance text-3xl font-black tracking-tight sm:text-4xl">
            Seu negócio está pronto para continuar crescendo.
          </h1>
          <p className="mx-auto max-w-xl text-pretty text-muted-foreground">
            {state?.hadTrial === false
              ? "O período gratuito já foi utilizado com estes dados. Sua loja está salva e estará disponível assim que ativar seu plano."
              : "Seu período gratuito terminou. Tudo o que você configurou continua salvo e estará disponível assim que ativar seu plano."}
          </p>
          <div className="flex flex-col justify-center gap-3 sm:flex-row">
            <Button
              className="h-12 px-8 text-base font-bold"
              onClick={() => plans.current?.scrollIntoView({ behavior: "smooth" })}
            >
              Ativar meu plano
            </Button>
            <Button asChild variant="outline" className="h-12 px-6 text-base">
              <a href={WHATSAPP_LINK} target="_blank" rel="noreferrer">
                <MessageCircle className="h-4 w-4" aria-hidden="true" /> Falar com um especialista
              </a>
            </Button>
          </div>
        </section>

        {summary && summary.ordersInProgress > 0 && (
          <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4">
            <p className="text-sm">
              Você tem <strong>{summary.ordersInProgress}</strong>{" "}
              {summary.ordersInProgress === 1 ? "pedido em andamento" : "pedidos em andamento"}. Dá
              para concluir normalmente.
            </p>
            <Button variant="outline" className="h-11" onClick={onFinishOrders}>
              Concluir pedidos em andamento
            </Button>
          </section>
        )}

        {summary && (
          <section aria-label="O que você já construiu" className="space-y-4">
            <dl className="grid gap-3 sm:grid-cols-3">
              {stats.map((s) => (
                <div key={s.label} className="rounded-xl border border-border bg-card p-4">
                  <dt className="flex items-center gap-2 text-sm text-muted-foreground">
                    <s.icon className="h-4 w-4 text-primary" aria-hidden="true" /> {s.label}
                  </dt>
                  <dd className="mt-1 text-2xl font-black tabular-nums">{s.value}</dd>
                </div>
              ))}
            </dl>
            <p className="flex items-center justify-center gap-2 text-sm text-muted-foreground">
              <ShieldCheck className="h-4 w-4 text-primary" aria-hidden="true" />
              Seu negócio está {summary.progressPercent}% configurado. Nada foi apagado.
            </p>
          </section>
        )}

        <section ref={plans} className="scroll-mt-6 space-y-4">
          <h2 className="text-center text-2xl font-black">Escolha seu plano</h2>
          <PlanChoice />
        </section>

        <p className="text-center text-sm">
          <button
            type="button"
            className="min-h-11 text-muted-foreground underline underline-offset-4"
            onClick={onFinishOrders}
          >
            Consultar meus pedidos
          </button>
        </p>
      </main>
    </div>
  );
}
