/** Lê no banco os sinais reais da loja. Quem chama já conferiu a permissão. */

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { asBillingDb } from "@/lib/billing/supabaseBridge";
import { cardapioEstaNoAr } from "@/lib/provisioning/provisioning";
import { linkDoCardapio } from "@/lib/site/enderecoDaLoja";
import { sinaisDaFicha, type FichaDaLoja, type SinaisDaLoja } from "./primeirosPassos";

type Ficha = FichaDaLoja & Parameters<typeof cardapioEstaNoAr>[0];

/** Os sinais e o link do cardápio (null enquanto ele não está no ar). */
export async function lerSinaisDaLoja(
  companyId: string,
): Promise<SinaisDaLoja & { link: string | null }> {
  const db = asBillingDb(supabaseAdmin);
  const [ficha, caderno, produtos, pedidos, assinatura] = await Promise.all([
    supabaseAdmin
      .from("pizzerias")
      .select(
        "name, phone, address, logo_url, opening_hours, payment_methods, delivery_enabled, pickup_enabled, table_enabled, primary_color, secondary_color, selected_template, hero_image_url, hero_video_url, provision_status, public_url, slug, api_key, sync_endpoint",
      )
      .eq("id", companyId)
      .maybeSingle(),
    db
      .from("onboarding_answers")
      .select("status, guide_decisions")
      .eq("company_id", companyId)
      .maybeSingle(),
    supabaseAdmin
      .from("menu_products")
      .select("id", { count: "exact", head: true })
      .eq("pizzeria_id", companyId),
    supabaseAdmin
      .from("orders")
      .select("id", { count: "exact", head: true })
      .eq("tenant_id", companyId),
    db
      .from("subscriptions")
      .select("menu_link_shared_at")
      .eq("company_id", companyId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  const loja = (ficha.data ?? {}) as unknown as Ficha;
  const guia = caderno.data as {
    status?: string;
    guide_decisions?: Record<string, unknown> | null;
  } | null;

  const cardapioPublicado = cardapioEstaNoAr(loja);
  const sinais = sinaisDaFicha(loja, {
    produtos: produtos.count ?? 0,
    pedidos: pedidos.count ?? 0,
    cardapioPublicado,
    linkCompartilhado: !!(assinatura.data as { menu_link_shared_at?: string | null } | null)
      ?.menu_link_shared_at,
    pedidoSimulado: guia?.guide_decisions?.pedido_teste === "feito",
    onboardingConcluido: guia?.status === "completed",
  });
  return { ...sinais, link: cardapioPublicado ? linkDoCardapio(loja.public_url, loja.slug) : null };
}
