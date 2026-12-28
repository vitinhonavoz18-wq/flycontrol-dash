import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  ExternalLink,
  Gift,
  Loader2,
  Megaphone,
  Receipt,
  ShieldCheck,
} from "lucide-react";
import { toast } from "sonner";
import { CentsProgresso } from "@/components/cents/CentsProgresso";
import type { ProgressoNaTela } from "@/lib/billing/cents.functions";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/integrations/supabase/client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { SectionHeader } from "@/components/layout/SectionHeader";
import { calculateCycleProgress, type CycleProgress } from "@/lib/billing/cycleProgress";
import { formatCents } from "@/lib/billing/money";
import {
  COMPANY_PLAN_TYPE,
  PLAN_PRICING,
  cycleUnitLabel,
  isKnownPlanCode,
  type PlanCode,
} from "@/lib/billing/plans";
import { PremiumPlanCards } from "@/components/billing/PremiumPlanCards";
import { TrocaDePlanoAgendada } from "@/components/billing/TrocaDePlanoAgendada";
import { getPremiumOffer, type PremiumOffer } from "@/lib/billing/premiumCheckout.functions";
import {
  SUBSCRIPTION_STATUS_LABELS,
  type SubscriptionStatus,
} from "@/lib/billing/subscriptionStatus";
import { asBillingDb } from "@/lib/billing/supabaseBridge";
import { TrialPlanSection } from "@/components/trial/TrialPlanSection";
import { useTrial } from "@/components/trial/TrialProvider";
import {
  conferirPagamentoDaFatura,
  getFaturaEmAberto,
} from "@/lib/billing/faturaEmAberto.functions";
import { separarItensDaFatura, type ItemDaFatura } from "@/lib/billing/invoiceSections";
import {
  SUBSCRIPTION_PHASE_LABELS,
  calculateTrialProgress,
  deriveSubscriptionPhase,
  type SubscriptionPhase,
  type TrialProgress,
} from "@/lib/billing/trial";
import { FEATURE_LABELS, featuresForPlan, type PlanType } from "@/lib/planPermissions";

export const Route = createFileRoute("/_app/billing")({ component: BillingPage });

/** Postgres: relação inexistente — as migrations de cobrança não foram aplicadas. */
const UNDEFINED_TABLE = "42P01";

type Snapshot = {
  companyId: string;
  companyName: string;
  planCode: PlanCode;
  planName: string;
  /**
   * O valor fixo que ESTA loja contratou, por ciclo — lido da versão de preço
   * da assinatura. Quem contratou o Premium antes de 15/10 vê o valor dele
   * (ex.: R$ 375,00), e não a tabela de hoje. Nulo em plano por pedido.
   */
  contractedCycleFeeCents: number | null;
  /** 1 = mensal, 12 = anual. */
  intervalMonths: number;
  status: SubscriptionStatus;
  phase: SubscriptionPhase;
  activatedAt: string | null;
  cycleStart: string | null;
  cycleEnd: string | null;
  /** Quando a primeira conta será apresentada. Nunca antes disso. */
  firstChargeAt: string | null;
  trialEndsAt: string | null;
  trial: TrialProgress | null;
  progress: CycleProgress | null;
  invoices: InvoiceRow[];
  /**
   * Adicionais contratados neste ciclo que ainda vão entrar na próxima fatura
   * (impulsionamento no FlyDelivery). Cada um vira uma linha própria.
   */
  publicidade: {
    totalCents: number;
    itens: { id: string; description: string; amountCents: number }[];
  };
};

type InvoiceRow = {
  id: string;
  number: string;
  status: string;
  totalCents: number;
  createdAt: string;
  /** Quando vence. Nulo em fatura que ainda não tem prazo definido. */
  dueAt: string | null;
  paidAt: string | null;
  /** O período que a fatura cobre — "AGO/2026". Vem do ciclo de cobrança. */
  competencia: string | null;
  /** Como foi (ou será) paga. Só aparece quando o sistema sabe. */
  formaDePagamento: string | null;
  /** As linhas da fatura: plano, pedidos, adicionais. */
  itens: ItemDaFatura[];
};

const INVOICE_STATUS: Record<string, { label: string; className: string }> = {
  pending: {
    label: "Pendente",
    className: "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400",
  },
  processing: {
    label: "Em processamento",
    className: "border-blue-500/30 bg-blue-500/10 text-blue-600 dark:text-blue-400",
  },
  paid: {
    label: "Pago",
    className: "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
  },
  overdue: {
    label: "Vencido",
    className: "border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400",
  },
  canceled: { label: "Cancelado", className: "border-border bg-muted text-muted-foreground" },
  draft: { label: "Rascunho", className: "border-border bg-muted text-muted-foreground" },
};

/** "AGO/2026" — o mês de pedidos que a fatura cobre. */
function formatCompetencia(inicioDoCiclo: string | null): string | null {
  if (!inicioDoCiclo) return null;
  const d = new Date(inicioDoCiclo);
  if (Number.isNaN(d.getTime())) return null;
  return d
    .toLocaleDateString("pt-BR", { month: "short", year: "numeric" })
    .replace(".", "")
    .replace(" de ", "/")
    .toUpperCase();
}

/**
 * O nome do meio de pagamento em português.
 *
 * "manual" quer dizer que ninguém automatizou a cobrança dessa fatura — a
 * equipe acertou por fora. Dizer "Manual" é mais honesto do que esconder.
 */
function formatarFormaDePagamento(bruto: unknown): string | null {
  const v = String(bruto ?? "")
    .trim()
    .toLowerCase();
  if (!v) return null;
  if (v === "infinitypay") return "InfinityPay";
  if (v === "manual") return "Combinado com a equipe";
  return v;
}

function formatDate(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleDateString("pt-BR");
}

function BillingPage() {
  const { user } = useAuth();
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState<"missing_tables" | "no_subscription" | null>(null);

  // Quem manda no preço nesta tela. Quando o servidor responde que esta loja
  // já está nas faixas do CENTS, o quadro antigo de meta sai de cena: dois
  // quadros dizendo preços diferentes é como ter dois cardápios na parede.
  const [cents, setCents] = useState<ProgressoNaTela | null>(null);
  // `pronto` separa "ainda não perguntei" de "perguntei e não tem faixas".
  // Sem essa distinção o quadro antigo apareceria por um instante e sumiria,
  // e o lojista veria um preço piscar na tela.
  const [centsPronto, setCentsPronto] = useState(false);
  const comFaixas = cents?.comFaixas === true;
  // Teste de 48 horas (valendo ou encerrado): esta tela vira a de escolher o
  // plano. Teste antigo, de 30 dias, segue com os quadros de sempre.
  const { situation } = useTrial();
  const escolhendoPlano = situation === "trial" || situation === "blocked";

  const load = useCallback(async () => {
    if (!user?.id) return;
    setLoading(true);
    const db = asBillingDb(supabase);

    // RLS já limita ao que o dono pode ver; o filtro por owner_id evita
    // trazer linhas de outras empresas caso o usuário seja administrador.
    const { data: company } = await supabase
      .from("pizzerias")
      .select("id, name")
      .eq("owner_id", user.id)
      .neq("status", "deleted")
      .neq("status", "inactive")
      .limit(1)
      .maybeSingle();

    if (!company) {
      setUnavailable("no_subscription");
      setLoading(false);
      return;
    }

    const { data, error } = await db
      .from("subscriptions")
      .select(
        "id, status, activated_at, trial_started_at, trial_ends_at, first_charge_at, plans(code, name), " +
          "plan_price_versions(monthly_fee_cents, billing_interval_months), " +
          "billing_cycles!subscriptions_current_cycle_fkey(cycle_start, cycle_end, cycle_type, unit_price_cents, billable_order_count, promotion_threshold_orders, qualified_from_previous_cycle)",
      )
      .eq("company_id", company.id)
      // A mais recente. Uma loja pode ter uma assinatura antiga encerrada no
      // histórico; sem isto a consulta quebraria em vez de mostrar a atual.
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      if ((error as { code?: string }).code === UNDEFINED_TABLE) {
        setUnavailable("missing_tables");
        setLoading(false);
        return;
      }
      console.error("[billing] falha ao carregar assinatura:", error);
      toast.error("Não foi possível carregar seu plano.");
      setLoading(false);
      return;
    }

    const row = data as {
      id: string;
      status: string;
      activated_at: string | null;
      trial_started_at: string | null;
      trial_ends_at: string | null;
      first_charge_at: string | null;
      plans: { code: string; name: string } | null;
      plan_price_versions: {
        monthly_fee_cents: number;
        billing_interval_months: number | null;
      } | null;
      billing_cycles: {
        cycle_start: string;
        cycle_end: string;
        cycle_type: string | null;
        unit_price_cents: number;
        billable_order_count: number;
        promotion_threshold_orders: number;
        qualified_from_previous_cycle: boolean;
      } | null;
    } | null;

    if (!row) {
      setUnavailable("no_subscription");
      setLoading(false);
      return;
    }

    const planCode = isKnownPlanCode(row.plans?.code) ? row.plans.code : "premium";
    const cycle = row.billing_cycles;

    // A taxa de cadastro sai da estimativa assim que aparece em uma fatura.
    const { data: setupCharged } = await db
      .from("subscription_setup_fee_charged")
      .select("subscription_id")
      .eq("subscription_id", row.id)
      .maybeSingle();

    // O ciclo entra junto para a fatura poder dizer QUAL período ela cobre —
    // sem isso o cliente vê um valor e uma data de vencimento, sem saber a
    // que mês de pedidos aquilo se refere.
    const { data: invoiceRows } = await db
      .from("invoices")
      .select(
        "id, invoice_number, status, total_cents, created_at, due_at, paid_at, payment_provider, " +
          "billing_cycles(cycle_start, cycle_type), " +
          "invoice_items!invoice_items_invoice_id_fkey(item_type, description, quantity, total_amount_cents, created_at)",
      )
      .eq("subscription_id", row.id);

    // O que já foi contratado de publicidade e ainda vai para a próxima fatura.
    const { data: adicionaisRows } = await db
      .from("billing_addon_charges")
      .select("id, description, amount_cents, created_at")
      .eq("company_id", company.id)
      .eq("status", "pending_invoice");
    const adicionais = ((adicionaisRows ?? []) as Array<Record<string, unknown>>)
      .map((a) => ({
        id: String(a.id),
        description: String(a.description),
        amountCents: Number(a.amount_cents ?? 0),
        createdAt: String(a.created_at),
      }))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

    const invoices = ((invoiceRows ?? []) as Array<Record<string, unknown>>)
      .map((i) => {
        const ciclo = i.billing_cycles as { cycle_start?: string; cycle_type?: string } | null;
        const linhas = (i.invoice_items ?? []) as Array<{
          item_type: string;
          description: string;
          quantity: number;
          total_amount_cents: number;
          created_at: string;
        }>;
        return {
          id: String(i.id),
          number: String(i.invoice_number),
          status: String(i.status),
          totalCents: Number(i.total_cents ?? 0),
          createdAt: String(i.created_at),
          dueAt: i.due_at ? String(i.due_at) : null,
          paidAt: i.paid_at ? String(i.paid_at) : null,
          competencia: formatCompetencia(
            ciclo?.cycle_type === "free_trial"
              ? String(i.created_at)
              : (ciclo?.cycle_start ?? null),
          ),
          formaDePagamento: formatarFormaDePagamento(i.payment_provider),
          itens: [...linhas]
            .sort((a, b) => a.created_at.localeCompare(b.created_at))
            .map((l) => ({
              itemType: l.item_type,
              description: l.description,
              quantity: Number(l.quantity ?? 1),
              totalCents: Number(l.total_amount_cents ?? 0),
            })),
        };
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    // Quantos ciclos cobrados já fecharam: é o que separa "primeiro ciclo
    // depois do grátis" de "cliente em regime".
    const closedUsageCycles = invoices.filter((i) => i.status !== "canceled").length;

    setSnapshot({
      companyId: company.id,
      companyName: company.name,
      planCode,
      planName: row.plans?.name ?? PLAN_PRICING[planCode].name,
      contractedCycleFeeCents:
        PLAN_PRICING[planCode].billingModel === "monthly_fixed"
          ? Number(
              row.plan_price_versions?.monthly_fee_cents ?? PLAN_PRICING[planCode].cycleFeeCents,
            )
          : null,
      intervalMonths: Number(row.plan_price_versions?.billing_interval_months ?? 1) || 1,
      status: row.status as SubscriptionStatus,
      phase: deriveSubscriptionPhase({
        status: row.status,
        cycleType: cycle?.cycle_type,
        closedUsageCycles,
      }),
      activatedAt: row.activated_at,
      cycleStart: cycle?.cycle_start ?? null,
      cycleEnd: cycle?.cycle_end ?? null,
      firstChargeAt:
        row.first_charge_at ?? (row.status === "free_trial" ? null : (cycle?.cycle_end ?? null)),
      trialEndsAt: row.trial_ends_at,
      trial:
        row.trial_started_at && row.trial_ends_at
          ? calculateTrialProgress({
              trialStart: new Date(row.trial_started_at),
              trialEnd: new Date(row.trial_ends_at),
              now: new Date(),
            })
          : null,
      progress: cycle
        ? calculateCycleProgress(
            {
              planCode,
              unitPriceCents: cycle.unit_price_cents,
              promotionThresholdOrders: cycle.promotion_threshold_orders,
              billableOrderCount: cycle.billable_order_count,
              qualifiedFromPreviousCycle: cycle.qualified_from_previous_cycle,
              setupFeeAlreadyCharged: !!setupCharged,
              cycleEnd: new Date(cycle.cycle_end),
              now: new Date(),
              contractedCycleFeeCents:
                PLAN_PRICING[planCode].billingModel === "monthly_fixed"
                  ? Number(row.plan_price_versions?.monthly_fee_cents ?? 0)
                  : undefined,
            },
            formatCents,
          )
        : null,
      invoices,
      publicidade: {
        totalCents: adicionais.reduce((t, a) => t + a.amountCents, 0),
        itens: adicionais,
      },
    });
    setUnavailable(null);
    setLoading(false);
  }, [user?.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const [pendingChargeUrl, setPendingChargeUrl] = useState<string | null>(null);
  const [pendingInvoiceId, setPendingInvoiceId] = useState<string | null>(null);

  // A fatura em aberto (no prazo OU vencida) e o link de pagamento. Vencida
  // também mostra o botão: é exatamente quem foi suspenso que precisa pagar.
  useEffect(() => {
    if (!snapshot?.companyId) {
      setPendingChargeUrl(null);
      setPendingInvoiceId(null);
      return;
    }
    let cancelled = false;
    void getFaturaEmAberto({ data: { companyId: snapshot.companyId } })
      .then((result) => {
        if (cancelled) return;
        setPendingChargeUrl(result?.checkoutUrl ?? null);
        setPendingInvoiceId(result?.invoiceId ?? null);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [snapshot]);

  // Volta da InfinityPay: ela devolve o cliente para cá com os dados do
  // pagamento no endereço. Esses dados não provam nada sozinhos — o servidor
  // pergunta à InfinityPay. Confirmado, recarrega o painel inteiro para a
  // loja sair do bloqueio na hora.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const orderNsu = params.get("order_nsu");
    if (!orderNsu?.startsWith("invoice:")) return;
    void conferirPagamentoDaFatura({
      data: {
        orderNsu,
        transactionNsu: params.get("transaction_nsu") ?? undefined,
        slug: params.get("slug") ?? params.get("invoice_slug") ?? undefined,
      },
    })
      .then((r) => {
        if (r.pago) {
          toast.success(r.mensagem);
          window.location.replace("/billing");
        } else {
          toast.info(r.mensagem);
          window.history.replaceState(null, "", "/billing");
        }
      })
      .catch(() => {
        window.history.replaceState(null, "", "/billing");
      });
  }, []);

  if (loading) {
    return (
      <div className="flex min-h-[50dvh] items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-primary" aria-hidden="true" />
        <span className="sr-only">Carregando plano e cobrança…</span>
      </div>
    );
  }

  if (unavailable) {
    return (
      <div className="p-4 sm:p-6 md:p-8">
        <Card className="border-amber-500/30 bg-amber-500/5">
          <CardContent className="flex gap-3 p-4 text-sm">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" aria-hidden="true" />
            <div className="space-y-1">
              <p className="font-semibold">
                {unavailable === "missing_tables"
                  ? "A cobrança ainda não está configurada nesta instalação."
                  : "Sua assinatura ainda não foi criada."}
              </p>
              <p className="text-muted-foreground">
                {unavailable === "missing_tables"
                  ? "Fale com o suporte da FlyDelivery para concluir a configuração."
                  : "Nossa equipe conclui a configuração do seu plano em breve. Sua operação continua normal."}
              </p>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (!snapshot) return null;

  const pricing = PLAN_PRICING[snapshot.planCode];
  const isUsageBased = snapshot.planCode === "cents";
  const isAnnual = snapshot.intervalMonths === 12;
  // "R$ 89,90/mês", "R$ 598,80/ano" ou o valor antigo contratado ("R$ 375,00/mês").
  const contractedLabel =
    snapshot.contractedCycleFeeCents !== null
      ? `${formatCents(snapshot.contractedCycleFeeCents)}/${cycleUnitLabel(snapshot.intervalMonths)}`
      : null;
  // A conta que vale agora: a mais recente que não foi cancelada. As faturas
  // já vêm ordenadas da mais nova para a mais velha.
  const faturaAtual = snapshot.invoices.find((i) => i.status !== "canceled") ?? null;
  const includedFeatures = featuresForPlan(COMPANY_PLAN_TYPE[snapshot.planCode] as PlanType);
  const missingFeatures = (
    Object.keys(FEATURE_LABELS) as Array<keyof typeof FEATURE_LABELS>
  ).filter((f) => !includedFeatures.includes(f));

  return (
    // `data-guia` é o alvo do guia de configuração de loja nova.
    <div className="space-y-6 p-4 sm:p-6 md:p-8" data-guia="plano-da-loja">
      <SectionHeader title="Plano e cobrança" description={snapshot.companyName} />

      {/* A progressão do CENTS. Some sozinha para quem não está no CENTS ou
          ainda não entrou na política de faixas — o componente decide isso a
          partir do que o servidor responde, e a tela antiga continua abaixo,
          intacta, para todo o resto. */}
      <CentsProgresso
        tenantId={snapshot.companyId}
        aoCarregar={(d) => {
          setCents(d);
          setCentsPronto(true);
        }}
      />

      {pendingChargeUrl && (
        <Card className="border-amber-500/40 bg-amber-500/5">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="flex items-start gap-3">
              <AlertTriangle
                className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400"
                aria-hidden="true"
              />
              <div>
                <p className="text-sm font-bold text-foreground">Existe uma fatura em aberto</p>
                <p className="text-sm text-muted-foreground">
                  Pague para continuar com o acesso liberado, sem interrupção.
                </p>
              </div>
            </div>
            <Button asChild className="h-11 gap-2">
              <a href={pendingChargeUrl} target="_blank" rel="noreferrer">
                Pagar agora <ExternalLink className="h-4 w-4" aria-hidden="true" />
              </a>
            </Button>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent className="space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs uppercase tracking-wide text-muted-foreground">Plano atual</p>
              <p className="text-xl font-black">{snapshot.planName}</p>
            </div>
            <Badge
              variant="outline"
              className={`font-bold ${
                snapshot.phase === "free_trial"
                  ? "border-primary/40 bg-primary/10 text-primary"
                  : ""
              }`}
            >
              {SUBSCRIPTION_PHASE_LABELS[snapshot.phase] ??
                SUBSCRIPTION_STATUS_LABELS[snapshot.status] ??
                snapshot.status}
            </Badge>
          </div>

          <dl className="grid grid-cols-2 gap-3 border-t border-border pt-3 text-xs sm:grid-cols-4">
            <div>
              <dt className="text-muted-foreground">Cobrança</dt>
              <dd className="font-medium">
                {!isUsageBased
                  ? contractedLabel
                  : // Nas faixas, o preço vale para o PRÓXIMO pedido — é o
                    // único número que o lojista pode conferir olhando a tela.
                    comFaixas && cents
                    ? `${formatCents(cents.precoDoProximoPedidoCents)}/pedido`
                    : `${formatCents(snapshot.progress?.unitPriceCents ?? pricing.defaultOrderUnitPriceCents)}/pedido`}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Ativa desde</dt>
              <dd className="font-medium">{formatDate(snapshot.activatedAt)}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Ciclo atual</dt>
              <dd className="font-medium">
                {formatDate(snapshot.cycleStart)} – {formatDate(snapshot.cycleEnd)}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Dias restantes</dt>
              <dd className="font-medium">{snapshot.progress?.daysRemaining ?? "—"}</dd>
            </div>
          </dl>
        </CardContent>
      </Card>

      {/* Assinante Premium ativo: troca agendada (mensal ↔ anual) ou oferta
          de preço novo para quem está numa versão antiga (ex.: R$ 375,00). */}
      {!isUsageBased && snapshot.status === "active" && <TrocaDePlanoAgendada />}

      {escolhendoPlano && <TrialPlanSection onContracted={() => void load()} />}

      {/* Período grátis em andamento (concessões antigas e plano já contratado). */}
      {!escolhendoPlano && snapshot.phase === "free_trial" && snapshot.trial && (
        <Card className="border-primary/30 bg-primary/5">
          <CardContent className="space-y-4 p-4">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <p className="flex items-center gap-2 text-sm font-bold">
                <Gift className="h-4 w-4 text-primary" aria-hidden="true" />
                <span aria-hidden="true">🎁</span> Você está no período grátis
              </p>
              <p className="text-xl font-black text-primary">{snapshot.trial.message}</p>
            </div>

            <div
              className="h-3 overflow-hidden rounded-full bg-muted"
              role="progressbar"
              aria-valuenow={snapshot.trial.daysElapsed}
              aria-valuemin={0}
              aria-valuemax={snapshot.trial.durationDays}
              aria-label={`Dia ${snapshot.trial.daysElapsed} de ${snapshot.trial.durationDays} do período grátis`}
            >
              <div
                className="h-full rounded-full bg-primary transition-[width] duration-500"
                style={{ width: `${snapshot.trial.percent}%` }}
              />
            </div>

            <dl className="grid grid-cols-2 gap-3 border-t border-primary/20 pt-3 text-xs">
              <div>
                <dt className="text-muted-foreground">Termina em</dt>
                <dd className="font-bold">{formatDate(snapshot.trialEndsAt)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Cobrado até lá</dt>
                <dd className="font-bold text-primary">{formatCents(0)}</dd>
              </div>
              {isUsageBased && (
                <div>
                  <dt className="text-muted-foreground">Pedidos válidos já feitos</dt>
                  <dd className="font-bold">{snapshot.progress?.billableOrderCount ?? 0}</dd>
                </div>
              )}
              <div>
                <dt className="text-muted-foreground">Depois disso</dt>
                <dd className="font-bold">
                  {isUsageBased
                    ? `${formatCents(pricing.defaultOrderUnitPriceCents)} por pedido`
                    : contractedLabel}
                </dd>
              </div>
            </dl>

            <p className="rounded-lg bg-background/60 p-3 text-sm text-muted-foreground">
              Os pedidos feitos nesse período ficam isentos.{" "}
              {snapshot.firstChargeAt ? (
                <>
                  A primeira mensalidade será emitida em{" "}
                  <strong>{formatDate(snapshot.firstChargeAt)}</strong>.
                </>
              ) : (
                <>
                  Depois do período grátis, a primeira fatura será emitida no fim do ciclo seguinte.
                </>
              )}
            </p>
          </CardContent>
        </Card>
      )}

      {/* Primeiro ciclo cobrado: o cliente ainda não viu fatura nenhuma e
          precisa saber exatamente quando a primeira chega. */}
      {snapshot.phase === "usage_cycle" && (
        <Card className="border-border">
          <CardContent className="space-y-2 p-4 text-sm">
            <h2 className="font-bold">Seu período grátis terminou — e nada mudou na operação.</h2>
            <p className="text-muted-foreground">
              O ciclo cobrado começou em {formatDate(snapshot.cycleStart)} e vai até{" "}
              {formatDate(snapshot.cycleEnd)}. Faltam{" "}
              <strong className="text-foreground">{snapshot.progress?.daysRemaining ?? 0}</strong>{" "}
              dias para o fechamento.
            </p>
            <p className="text-muted-foreground">
              Sua primeira cobrança é gerada em{" "}
              <strong className="text-foreground">{formatDate(snapshot.firstChargeAt)}</strong>, com
              base nos pedidos deste ciclo. Até lá nada é debitado.
            </p>
          </CardContent>
        </Card>
      )}

      {/* Progresso da meta ANTIGO (meta única de 500 pedidos valendo para o
          ciclo seguinte). Só faz sentido em plano por uso, e só depois do
          período grátis — mostrar "estimativa deste ciclo" durante o trial
          exibiria um valor a pagar onde não existe valor a pagar.

          E some por completo quando a loja já está nas faixas: os dois
          quadros contam histórias diferentes do mesmo mês ("R$ 0,70 por
          pedido, faltam 153 para R$ 0,45" contra "R$ 0,60 agora, faltam 63
          para R$ 0,50"). Um dos dois estaria mentindo. */}
      {isUsageBased &&
        snapshot.progress &&
        snapshot.phase !== "free_trial" &&
        centsPronto &&
        !comFaixas && (
          <Card>
            <CardContent className="space-y-4 p-4">
              <div className="flex flex-wrap items-end justify-between gap-2">
                <div>
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">
                    Pedidos válidos neste ciclo
                  </p>
                  <p className="text-2xl font-black">
                    {snapshot.progress.billableOrderCount}
                    <span className="text-base font-medium text-muted-foreground">
                      {" "}
                      de {snapshot.progress.thresholdOrders}
                    </span>
                  </p>
                </div>
                <p className="text-sm font-bold text-primary">
                  {snapshot.progress.percent.toFixed(1)}%
                </p>
              </div>

              <div
                className="h-3 overflow-hidden rounded-full bg-muted"
                role="progressbar"
                aria-valuenow={snapshot.progress.billableOrderCount}
                aria-valuemin={0}
                aria-valuemax={snapshot.progress.thresholdOrders}
                aria-label={`${snapshot.progress.billableOrderCount} de ${snapshot.progress.thresholdOrders} pedidos válidos`}
              >
                <div
                  className={`h-full rounded-full transition-[width] duration-300 ${
                    snapshot.progress.state === "losing_promotion" ? "bg-amber-500" : "bg-primary"
                  }`}
                  style={{ width: `${snapshot.progress.percent}%` }}
                />
              </div>

              <p
                className={`rounded-lg p-3 text-sm ${
                  snapshot.progress.state === "losing_promotion"
                    ? "bg-amber-500/10 text-amber-700 dark:text-amber-400"
                    : "bg-primary/5 text-foreground"
                }`}
              >
                {snapshot.progress.message}
              </p>

              <dl className="grid grid-cols-2 gap-3 border-t border-border pt-3 text-xs">
                <div>
                  <dt className="text-muted-foreground">Preço atual</dt>
                  <dd className="font-bold">
                    {formatCents(snapshot.progress.unitPriceCents)} por pedido
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Preço no próximo ciclo</dt>
                  <dd className="font-bold">
                    {formatCents(snapshot.progress.nextCycleUnitPriceCents)} por pedido
                  </dd>
                </div>
              </dl>

              <div className="rounded-lg border border-border bg-muted/30 p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm text-muted-foreground">Estimativa deste ciclo</span>
                  <strong className="text-lg text-primary">
                    {formatCents(snapshot.progress.estimatedTotalCents)}
                  </strong>
                </div>
                {snapshot.progress.setupFeeCents > 0 && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    Inclui a taxa única de cadastro de{" "}
                    {formatCents(snapshot.progress.setupFeeCents)}.
                  </p>
                )}
                {/* Deixar claro que é estimativa evita a sensação de cobrança
                  surpresa quando o valor final diferir. */}
                <p className="mt-1 text-xs text-muted-foreground">
                  Valor estimado pelos pedidos já registrados. Pode mudar até o fechamento do ciclo.
                </p>
              </div>
            </CardContent>
          </Card>
        )}

      {!isUsageBased && snapshot.progress && snapshot.phase !== "free_trial" && (
        <Card>
          <CardContent className="space-y-2 p-4 text-sm">
            <p className="font-semibold">
              {isAnnual ? "Plano anual" : "Valor fixo mensal"}: {contractedLabel}
            </p>
            {isAnnual && (
              <p className="text-muted-foreground">
                Período pago de {formatDate(snapshot.cycleStart)} a {formatDate(snapshot.cycleEnd)}.
                No fim dele, você recebe aqui uma nova cobrança de {contractedLabel} — a renovação
                só acontece se ela for paga. Não existe cobrança mensal neste plano.
              </p>
            )}
            {!isAnnual && (
              <p className="text-muted-foreground">
                O valor é o que você contratou e não muda sozinho. A renovação é uma nova cobrança a
                cada mês, mostrada nesta tela com o link de pagamento.
              </p>
            )}
            <p className="text-muted-foreground">
              Não há cobrança por pedido. Os {snapshot.progress.billableOrderCount} pedidos deste
              ciclo aparecem apenas como métrica da sua operação.
            </p>
          </CardContent>
        </Card>
      )}

      {snapshot.publicidade.totalCents > 0 && (
        <Card className="border-amber-500/30">
          <CardContent className="space-y-3 p-4">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div>
                <h2 className="flex items-center gap-2 text-sm font-bold">
                  <Megaphone className="h-4 w-4" aria-hidden="true" /> Publicidade deste ciclo
                </h2>
                <p className="text-sm text-muted-foreground">
                  Esse valor será adicionado à sua próxima fatura.
                </p>
              </div>
              <p className="text-2xl font-black">{formatCents(snapshot.publicidade.totalCents)}</p>
            </div>
            <ul className="divide-y divide-border border-t border-border text-sm">
              {snapshot.publicidade.itens.map((a) => (
                <li key={a.id} className="flex justify-between gap-3 py-2">
                  <span className="min-w-0">{a.description}</span>
                  <span className="shrink-0 font-medium tabular-nums">
                    {formatCents(a.amountCents)}
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent className="space-y-3 p-4">
          <h2 className="text-sm font-bold">Funcionalidades do seu plano</h2>
          <ul className="grid gap-1.5 text-sm sm:grid-cols-2">
            {includedFeatures.map((feature) => (
              <li key={feature} className="flex items-center gap-2">
                <Check
                  className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400"
                  aria-hidden="true"
                />
                {FEATURE_LABELS[feature]}
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>

      {/* Área de upgrade. O PREMIUM saiu da porta de entrada e passou a morar
          aqui: quem já usa o sistema sabe o que está comprando, quem acabou de
          chegar não precisa escolher plano antes de ver a ferramenta. */}
      {!escolhendoPlano && missingFeatures.length > 0 && (
        <section className="space-y-4" aria-labelledby="upgrade-premium">
          <div>
            <h2 id="upgrade-premium" className="text-lg font-black">
              Conheça o FlyDelivery Premium
            </h2>
            <p className="text-sm text-muted-foreground">
              Valor fixo, sem cobrança por pedido — o valor não muda em mês de movimento alto.
            </p>
          </div>

          <PremiumPlanCards
            renderCta={(code) => (
              <Button asChild className="h-12 w-full text-base font-bold">
                <Link to="/assinar/$plano" params={{ plano: code }}>
                  Assinar Premium
                </Link>
              </Button>
            )}
          />

          {/* Medo de perder dados é o que trava upgrade. Dizer o que é
              preservado, item por item, é mais convincente que "migração
              sem perdas". */}
          <div className="rounded-lg border border-border bg-background/70 p-3 text-sm">
            <p className="flex items-center gap-2 font-semibold">
              <ShieldCheck
                className="h-4 w-4 text-emerald-600 dark:text-emerald-400"
                aria-hidden="true"
              />
              Ao trocar de plano, nada é perdido
            </p>
            <p className="mt-1 text-muted-foreground">
              Estabelecimento, produtos, pedidos, clientes, configurações, histórico e dados
              financeiros continuam exatamente como estão. A troca muda o que você pode usar e como
              é cobrado — não o que você já construiu.
            </p>
          </div>

          <a
            href="/plans"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-sm font-medium text-primary underline"
          >
            Comparar todos os planos <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
          </a>
        </section>
      )}

      {/* Premium Mensal ainda não pago (grátis ou aguardando pagamento): pode
          ir direto para o anual. Quem já paga o Premium troca com a equipe. */}
      {!escolhendoPlano &&
        !isUsageBased &&
        !isAnnual &&
        (snapshot.status === "free_trial" ||
          snapshot.status === "pending_activation" ||
          snapshot.status === "pending_payment") && (
          <Card className="border-primary/30">
            <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
              <p>
                Prefere pagar uma vez por ano?{" "}
                <strong>
                  {PLAN_PRICING.premium_anual.name}:{" "}
                  {formatCents(PLAN_PRICING.premium_anual.cycleFeeCents)} por 12 meses
                </strong>
                .
              </p>
              <Button asChild variant="outline" className="h-11">
                <Link to="/assinar/$plano" params={{ plano: "premium_anual" }}>
                  Ver o Premium Anual
                </Link>
              </Button>
            </CardContent>
          </Card>
        )}

      {faturaAtual && (
        <Card>
          <CardContent className="space-y-3 p-4">
            <h2 className="flex items-center gap-2 text-sm font-bold">
              <Receipt className="h-4 w-4" aria-hidden="true" /> Fatura atual
            </h2>

            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="text-3xl font-black">{formatCents(faturaAtual.totalCents)}</p>
                <p className="text-xs text-muted-foreground">
                  {faturaAtual.competencia
                    ? `Referente a ${faturaAtual.competencia}`
                    : faturaAtual.number}
                </p>
              </div>
              <Badge
                variant="outline"
                className={`font-bold ${(INVOICE_STATUS[faturaAtual.status] ?? INVOICE_STATUS.draft).className}`}
              >
                {(INVOICE_STATUS[faturaAtual.status] ?? INVOICE_STATUS.draft).label}
              </Badge>
            </div>

            <dl className="grid gap-x-4 gap-y-2 border-t border-border pt-3 text-sm sm:grid-cols-2">
              <div className="flex justify-between gap-2 sm:block">
                <dt className="text-muted-foreground">Emitida em</dt>
                <dd className="font-medium sm:mt-0.5">{formatDate(faturaAtual.createdAt)}</dd>
              </div>
              <div className="flex justify-between gap-2 sm:block">
                <dt className="text-muted-foreground">Vencimento</dt>
                <dd className="font-medium sm:mt-0.5">{formatDate(faturaAtual.dueAt)}</dd>
              </div>
              <div className="flex justify-between gap-2 sm:block">
                <dt className="text-muted-foreground">Número</dt>
                <dd className="font-mono text-xs font-medium sm:mt-0.5">{faturaAtual.number}</dd>
              </div>
              {faturaAtual.formaDePagamento && (
                <div className="flex justify-between gap-2 sm:block">
                  <dt className="text-muted-foreground">Forma de pagamento</dt>
                  <dd className="font-medium sm:mt-0.5">{faturaAtual.formaDePagamento}</dd>
                </div>
              )}
              {faturaAtual.paidAt && (
                <div className="flex justify-between gap-2 sm:block">
                  <dt className="text-muted-foreground">Paga em</dt>
                  <dd className="font-medium sm:mt-0.5">{formatDate(faturaAtual.paidAt)}</dd>
                </div>
              )}
            </dl>

            <ItensDaFatura itens={faturaAtual.itens} totalCents={faturaAtual.totalCents} />

            {/* O botão só existe quando há um link de pagamento de verdade.
                Botão bonito que não faz nada é pior que botão nenhum: o
                cliente clica, não acontece nada, e ele acha que o sistema
                comeu o pagamento dele. */}
            {pendingChargeUrl && faturaAtual.id === pendingInvoiceId && (
              <Button asChild className="h-11 w-full gap-2 sm:w-auto">
                <a href={pendingChargeUrl} target="_blank" rel="noreferrer">
                  Pagar fatura <ExternalLink className="h-4 w-4" aria-hidden="true" />
                </a>
              </Button>
            )}
          </CardContent>
        </Card>
      )}

      <HistoricoDeContratacoes />

      <Card>
        <CardContent className="space-y-3 p-4">
          <h2 className="flex items-center gap-2 text-sm font-bold">
            <Receipt className="h-4 w-4" aria-hidden="true" /> Histórico de faturas
          </h2>

          {snapshot.invoices.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              Nenhuma fatura emitida ainda. A primeira sai no fechamento deste ciclo.
            </p>
          ) : (
            <ul className="divide-y divide-border">
              {snapshot.invoices.map((invoice) => {
                const style = INVOICE_STATUS[invoice.status] ?? INVOICE_STATUS.draft;
                return (
                  <li key={invoice.id} className="py-3">
                    {/* Uma linha só no computador; empilhado no celular. Uma
                        tabela de verdade não cabe em 390px sem virar rolagem
                        lateral, e ninguém confere fatura de lado. */}
                    <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">
                          {invoice.competencia ?? invoice.number}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {invoice.competencia && `${invoice.number} · `}
                          Emitida em {formatDate(invoice.createdAt)}
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <Badge
                          variant="outline"
                          className={`text-[10px] font-bold ${style.className}`}
                        >
                          {style.label}
                        </Badge>
                        <strong className="text-sm">{formatCents(invoice.totalCents)}</strong>
                      </div>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {invoice.dueAt && `Vence em ${formatDate(invoice.dueAt)}`}
                      {invoice.paidAt &&
                        `${invoice.dueAt ? " · " : ""}Paga em ${formatDate(invoice.paidAt)}`}
                      {invoice.formaDePagamento && ` · ${invoice.formaDePagamento}`}
                    </p>
                    {invoice.itens.length > 0 && (
                      <details className="mt-1">
                        <summary className="cursor-pointer text-xs font-medium text-primary">
                          Ver itens
                        </summary>
                        <div className="pt-2">
                          <ItensDaFatura itens={invoice.itens} totalCents={invoice.totalCents} />
                        </div>
                      </details>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

/**
 * A fatura por dentro: ASSINATURA (o plano) separada de ADICIONAIS (cada
 * impulsionamento numa linha), e o TOTAL. Sem adicionais, fica só o plano —
 * como sempre foi.
 */
function ItensDaFatura({ itens, totalCents }: { itens: ItemDaFatura[]; totalCents: number }) {
  const s = separarItensDaFatura(itens, totalCents);
  return (
    <div className="space-y-3 rounded-lg border border-border p-3 text-sm">
      <SecaoDaFatura titulo="Assinatura" itens={s.assinatura} />
      {s.adicionais.length > 0 && <SecaoDaFatura titulo="Adicionais" itens={s.adicionais} />}
      <div className="flex justify-between border-t border-border pt-2 font-bold">
        <span>TOTAL</span>
        <span className="tabular-nums">{formatCents(s.totalCents)}</span>
      </div>
    </div>
  );
}

function SecaoDaFatura({ titulo, itens }: { titulo: string; itens: ItemDaFatura[] }) {
  return (
    <div>
      <p className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
        {titulo}
      </p>
      <ul className="mt-1 space-y-1">
        {itens.map((item, i) => (
          <li key={`${item.description}-${i}`} className="flex justify-between gap-3">
            <span className="min-w-0">{item.description}</span>
            <span className="shrink-0 tabular-nums">{formatCents(item.totalCents)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const INTENT_STATUS: Record<string, { label: string; className: string }> = {
  confirmed: INVOICE_STATUS.paid,
  started: { label: "Aguardando pagamento", className: INVOICE_STATUS.pending.className },
  returned: { label: "Em conferência", className: INVOICE_STATUS.processing.className },
  expired: { label: "Expirado", className: INVOICE_STATUS.canceled.className },
  canceled: INVOICE_STATUS.canceled,
};

/**
 * Pagamentos de contratação (cadastro pago e Premium contratado pelo painel):
 * valor, data, situação e o identificador da transação na InfinityPay. Vem
 * do servidor porque a tabela não é legível pelo dono diretamente.
 */
function HistoricoDeContratacoes() {
  const [offer, setOffer] = useState<PremiumOffer | undefined>(undefined);
  useEffect(() => {
    let active = true;
    void getPremiumOffer()
      .then((o) => active && setOffer(o))
      .catch(() => active && setOffer(null));
    return () => {
      active = false;
    };
  }, []);

  // Só pagamentos que chegaram a ser confirmados, ou estão em andamento.
  const linhas = (offer?.history ?? []).filter((h) => h.expectedAmountCents > 0);
  if (linhas.length === 0) return null;

  return (
    <Card>
      <CardContent className="space-y-3 p-4">
        <h2 className="flex items-center gap-2 text-sm font-bold">
          <Receipt className="h-4 w-4" aria-hidden="true" /> Pagamentos de contratação
        </h2>
        <ul className="divide-y divide-border">
          {linhas.map((h) => {
            const style = INTENT_STATUS[h.status] ?? INVOICE_STATUS.draft;
            const nome = PLAN_PRICING[h.planCode as PlanCode]?.name ?? h.planCode;
            return (
              <li key={h.id} className="py-3">
                <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{nome}</p>
                    <p className="text-xs text-muted-foreground">
                      Iniciado em {formatDate(h.createdAt)}
                      {h.confirmedAt && ` · Pago em ${formatDate(h.confirmedAt)}`}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <Badge variant="outline" className={`text-[10px] font-bold ${style.className}`}>
                      {style.label}
                    </Badge>
                    <strong className="text-sm">
                      {formatCents(h.paidAmountCents ?? h.expectedAmountCents)}
                    </strong>
                  </div>
                </div>
                {(h.transactionNsu || h.captureMethod) && (
                  <p className="mt-1 break-all text-xs text-muted-foreground">
                    {h.captureMethod === "pix"
                      ? "Pix"
                      : h.captureMethod === "credit_card"
                        ? "Cartão de crédito"
                        : h.captureMethod}
                    {h.transactionNsu && ` · Transação ${h.transactionNsu}`}
                  </p>
                )}
                {h.note?.startsWith("conferir") && (
                  <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">
                    Pagamento recebido e em conferência pela equipe da FlyDelivery.
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}
