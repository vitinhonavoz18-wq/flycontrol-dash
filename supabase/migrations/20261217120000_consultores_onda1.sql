-- Consultores FlyDelivery — Onda 1 (preparar para recrutar).
--
-- 1. As regras públicas passam a dizer SOBRE O QUE a comissão incide
--    (`comissao_base`). Assim o regulamento e a mensagem de boas-vindas
--    nunca prometem algo diferente do que o sistema calcula.
-- 2. Na lista do admin, os cadastros pendentes aparecem do mais antigo para o
--    mais novo — é uma fila: quem chegou primeiro é analisado primeiro.
--
-- Só troca o corpo de duas funções de leitura. Nada é apagado, nenhum dado
-- muda. Para desfazer, basta reaplicar as versões de
-- 20260926120000_repasses_automaticos.sql.

-- 1. Regras públicas com a base da comissão ───────────────────────────────

create or replace function public.afiliado_regras_publicas()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'programa_ativo', program_enabled,
    'comissao_bps', default_commission_bps,
    'comissao_tipo', commission_type,
    'comissao_meses', commission_duration_months,
    'dias_para_liberar', commission_release_days,
    'saque_minimo_cents', minimum_withdrawal_cents,
    'dias_do_link', referral_cookie_days,
    'aprovacao_manual', approval_required,
    'dias_de_repasse', to_jsonb(payout_days),
    'comissao_base', commission_base
  )
  from public.affiliate_settings
  where id;
$$;

revoke execute on function public.afiliado_regras_publicas() from public;
grant execute on function public.afiliado_regras_publicas() to anon, authenticated, service_role;

-- 2. Fila de aprovação: pendentes do mais antigo para o mais novo ─────────

create or replace function public.afiliado_admin_afiliados(
  p_busca text default null, p_status text default null,
  p_pagina integer default 1, p_por_pagina integer default 20
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_por integer := least(greatest(coalesce(p_por_pagina, 20), 1), 100);
  v_pag integer := greatest(coalesce(p_pagina, 1), 1);
  v_busca text := public.afiliado_padrao_de_busca(p_busca);
  v_status text := nullif(trim(coalesce(p_status, '')), '');
  v_padrao integer;
  v_total integer;
  v_itens jsonb;
begin
  perform public.afiliado_exigir_admin();
  if v_status is not null and v_status not in ('pending', 'active', 'suspended', 'blocked') then
    raise exception 'situacao_invalida';
  end if;
  select default_commission_bps into v_padrao from public.affiliate_settings where id;

  with filtrados as (
    select a.* from public.affiliates a
    where (v_status is null or a.status = v_status)
      and (v_busca is null or a.name ilike v_busca or a.email ilike v_busca or a.referral_code ilike v_busca)
  ),
  pagina as (
    select f.*,
      (select count(*) from public.affiliate_referrals r where r.affiliate_id = f.id) as indicacoes,
      (select count(*) from public.affiliate_referrals r
         left join public.pizzerias p on p.id = r.establishment_id
        where r.affiliate_id = f.id
          and public.afiliado_situacao_da_loja(r.status, p.status, p.is_active, p.subscription_status) = 'ATIVO') as clientes_ativos,
      (select coalesce(sum(c.eligible_amount_cents), 0) from public.affiliate_commissions c
        where c.affiliate_id = f.id and c.kind = 'commission' and c.status not in ('reversed', 'cancelled')
          and not exists (select 1 from public.affiliate_commissions x where x.reverses_commission_id = c.id)) as receita,
      (select coalesce(sum(c.commission_amount_cents), 0) from public.affiliate_commissions c
        where c.affiliate_id = f.id and c.status = 'available') as disponivel
    from filtrados f
    order by case f.status when 'pending' then 0 else 1 end,
             case when f.status = 'pending' then f.created_at end asc nulls last,
             f.created_at desc, f.id
    limit v_por offset (v_pag - 1) * v_por
  )
  select (select count(*) from filtrados),
         coalesce((select jsonb_agg(jsonb_build_object(
           'id', id, 'nome', name, 'email', email, 'codigo', referral_code, 'status', status,
           'indicacoes', indicacoes, 'clientes_ativos', clientes_ativos, 'receita_cents', receita,
           'comissao_bps', coalesce(commission_bps, v_padrao), 'comissao_propria', commission_bps is not null,
           'disponivel_cents', disponivel, 'criado_em', created_at,
           'telefone', phone, 'sem_pix', coalesce(trim(pix_key), '') = ''
         ) order by case status when 'pending' then 0 else 1 end,
                    case when status = 'pending' then created_at end asc nulls last,
                    created_at desc, id) from pagina), '[]'::jsonb)
    into v_total, v_itens;

  return jsonb_build_object('total', v_total, 'pagina', v_pag, 'por_pagina', v_por, 'itens', v_itens);
end;
$$;

-- 3. Desconto no Premium para quem vem pelo link de um consultor ──────────
--
-- NASCE DESLIGADO. Liga-se só por decisão do dono do programa, mudando
-- `referral_premium_discount_enabled` para true. Enquanto desligado, a
-- função abaixo responde 0 e toda cobrança sai com o preço cheio.
--
--   referral_premium_discount_bps      quanto (4000 = 40%)
--   referral_premium_discount_charges  em quantas cobranças do Premium vale
--                                      (1 = só a primeira; nulo = sempre)
--
-- O desconto incide só no valor fixo do Premium (mensalidade ou anuidade).
-- A comissão do consultor sai do que a loja de fato pagou — já com desconto.

alter table public.affiliate_settings
  add column if not exists referral_premium_discount_enabled boolean not null default false,
  add column if not exists referral_premium_discount_bps integer not null default 4000,
  add column if not exists referral_premium_discount_charges integer default 1;

alter table public.affiliate_settings
  drop constraint if exists affiliate_settings_referral_premium_discount_bps_check;
alter table public.affiliate_settings
  add constraint affiliate_settings_referral_premium_discount_bps_check
  check (referral_premium_discount_bps between 0 and 10000);
alter table public.affiliate_settings
  drop constraint if exists affiliate_settings_referral_premium_discount_charges_check;
alter table public.affiliate_settings
  add constraint affiliate_settings_referral_premium_discount_charges_check
  check (referral_premium_discount_charges is null or referral_premium_discount_charges > 0);

-- Quanto de desconto de indicação o link de pagamento já levou. Zero para
-- todo pagamento sem desconto (inclusive todos os de antes desta mudança).
alter table public.checkout_intents
  add column if not exists referral_discount_cents bigint not null default 0;
alter table public.checkout_intents
  drop constraint if exists checkout_intents_referral_discount_cents_check;
alter table public.checkout_intents
  add constraint checkout_intents_referral_discount_cents_check
  check (referral_discount_cents >= 0);

-- Esta loja tem direito ao desconto neste plano, agora? Responde em
-- pontos-base (0 = não). Só o servidor chama (cadastro, contratação pelo
-- painel e fechamento do ciclo).
create or replace function public.afiliado_desconto_premium(p_company_id uuid, p_plan_code text)
returns integer
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_ligado boolean;
  v_bps integer;
  v_vezes integer;
  v_usados integer;
begin
  select referral_premium_discount_enabled, referral_premium_discount_bps, referral_premium_discount_charges
    into v_ligado, v_bps, v_vezes
  from public.affiliate_settings
  where id;

  if not coalesce(v_ligado, false) or coalesce(v_bps, 0) <= 0 then
    return 0;
  end if;
  if coalesce(p_plan_code, '') not in ('premium', 'premium_anual') then
    return 0;
  end if;
  -- Só a loja que veio pelo link de um consultor, com a indicação valendo.
  if not exists (
    select 1 from public.affiliate_referrals r
    where r.establishment_id = p_company_id and r.status = 'active'
  ) then
    return 0;
  end if;

  if v_vezes is not null then
    select
      (select count(*) from public.invoices i
        where i.company_id = p_company_id
          and i.status <> 'canceled'
          and exists (
            select 1 from public.invoice_items ii
            where ii.invoice_id = i.id
              and ii.item_type = 'discount'
              and ii.metadata->>'origem' = 'indicacao_consultor'))
      + (select count(*) from public.checkout_intents c
          where c.company_id = p_company_id
            and c.status = 'confirmed'
            and c.referral_discount_cents > 0)
    into v_usados;
    if v_usados >= v_vezes then
      return 0;
    end if;
  end if;

  return least(v_bps, 10000);
end;
$$;

revoke all on function public.afiliado_desconto_premium(uuid, text) from public, anon, authenticated;
grant execute on function public.afiliado_desconto_premium(uuid, text) to service_role;
