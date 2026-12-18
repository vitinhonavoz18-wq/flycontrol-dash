-- Consultores: o pagamento adiantado do Premium também gera comissão.
--
-- Decisão do dono (17/12/2026): o primeiro pagamento do Premium — o mês
-- adiantado, ou o ano inteiro no plano anual — gera comissão para o consultor
-- que trouxe a loja, com as MESMAS regras da comissão de fatura (programa
-- ligado, consultor ativo, pago depois da indicação, prazo de meses, % do
-- consultor, dias para liberar).
--
-- Esse pagamento não vira fatura: ele fica só na contratação
-- (`checkout_intents`, status 'confirmed'). Por isso a comissão pode nascer
-- ligada a uma contratação em vez de a uma fatura. Uma comissão por
-- contratação, e a mesma chave de idempotência impede repetição.
--
-- Nada é apagado nem reescrito: só uma coluna nova, uma regra afrouxada para
-- aceitar "fatura OU contratação" e um gatilho novo.

-- 1. Coluna e trava: uma comissão por contratação ---------------------------
alter table public.affiliate_commissions
  add column if not exists checkout_intent_id uuid
    references public.checkout_intents(id) on delete restrict;

create unique index if not exists affiliate_commissions_uma_por_contratacao
  on public.affiliate_commissions (checkout_intent_id)
  where kind = 'commission' and checkout_intent_id is not null;

alter table public.affiliate_commissions
  drop constraint if exists afiliado_comissao_positiva;
alter table public.affiliate_commissions
  add constraint afiliado_comissao_positiva check (
    kind <> 'commission'
    or (commission_amount_cents >= 0
        and (invoice_id is not null or checkout_intent_id is not null))
  );

-- 2. Criar a comissão de uma contratação confirmada -------------------------
create or replace function public.afiliado_criar_comissao_da_contratacao(p_intent_id uuid)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_cfg public.affiliate_settings;
  v_ci record;
  v_indicacao public.affiliate_referrals;
  v_afiliado public.affiliates;
  v_bps integer;
  v_pago bigint;
  v_comissao bigint;
  v_id uuid;
begin
  select * into v_cfg from public.affiliate_settings where id;
  if not found or not v_cfg.program_enabled then
    return null;
  end if;

  -- O pagamento adiantado é mensalidade: entra nas bases que incluem
  -- mensalidade e fica de fora quando a base é só o uso por pedido.
  if v_cfg.commission_base not in ('recurring', 'invoice_total') then
    return null;
  end if;

  select id, company_id, status, kind, plan_code, confirmed_at,
         expected_amount_cents, paid_amount_cents
    into v_ci
  from public.checkout_intents where id = p_intent_id;

  if not found or v_ci.status <> 'confirmed' or v_ci.company_id is null then
    return null;
  end if;

  -- Vale o que a loja pagou, sem passar do preço cobrado (pagar a mais por
  -- engano não aumenta a comissão).
  v_pago := least(
    coalesce(v_ci.paid_amount_cents, v_ci.expected_amount_cents, 0),
    coalesce(v_ci.expected_amount_cents, 0)
  );
  if v_pago <= 0 then
    return null;
  end if;

  select * into v_indicacao
  from public.affiliate_referrals
  where establishment_id = v_ci.company_id and status = 'active';
  if not found then
    return null;
  end if;

  if v_ci.confirmed_at is not null and v_ci.confirmed_at < v_indicacao.converted_at then
    return null;
  end if;

  if v_cfg.commission_duration_months is not null
     and coalesce(v_ci.confirmed_at, now())
         > v_indicacao.converted_at + make_interval(months => v_cfg.commission_duration_months) then
    return null;
  end if;

  select * into v_afiliado from public.affiliates where id = v_indicacao.affiliate_id;
  if not found or v_afiliado.status <> 'active' then
    return null;
  end if;

  v_bps := coalesce(v_afiliado.commission_bps, v_cfg.default_commission_bps);
  v_comissao := (v_pago * v_bps) / 10000;
  if v_comissao <= 0 then
    return null;
  end if;

  insert into public.affiliate_commissions (
    affiliate_id, referral_id, kind, establishment_id, customer_user_id,
    checkout_intent_id, gross_amount_cents, eligible_amount_cents,
    commission_bps, commission_amount_cents, status, idempotency_key,
    available_at, metadata
  ) values (
    v_afiliado.id, v_indicacao.id, 'commission', v_ci.company_id,
    v_indicacao.customer_user_id, p_intent_id,
    v_pago, v_pago, v_bps, v_comissao,
    'pending', 'checkout_confirmed:' || p_intent_id,
    now() + make_interval(days => v_cfg.commission_release_days),
    jsonb_build_object(
      'commission_base', v_cfg.commission_base,
      'origem', 'premium_adiantado',
      'plan_code', v_ci.plan_code,
      'checkout_kind', v_ci.kind
    )
  )
  on conflict (idempotency_key) do nothing
  returning id into v_id;

  if v_id is not null then
    insert into public.affiliate_events (affiliate_id, event_type, metadata)
    values (v_afiliado.id, 'COMMISSION_CREATED', jsonb_build_object(
      'commission_id', v_id, 'checkout_intent_id', p_intent_id,
      'eligible_amount_cents', v_pago, 'commission_bps', v_bps,
      'commission_amount_cents', v_comissao
    ));
  end if;

  return v_id;
end;
$function$;

revoke all on function public.afiliado_criar_comissao_da_contratacao(uuid) from public, anon, authenticated;

-- 3. Gatilho: confirmou a contratação, nasce a comissão ----------------------
-- Uma falha aqui nunca derruba a confirmação do pagamento da loja.
create or replace function public.afiliado_ao_confirmar_contratacao()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  begin
    if new.status = 'confirmed'
       and (tg_op = 'INSERT' or old.status is distinct from 'confirmed') then
      perform public.afiliado_criar_comissao_da_contratacao(new.id);
    end if;
  exception when others then
    raise warning '[afiliados] falha ao processar a contratação %: %', new.id, sqlerrm;
  end;
  return new;
end;
$function$;

revoke all on function public.afiliado_ao_confirmar_contratacao() from public, anon, authenticated;

drop trigger if exists afiliado_ao_confirmar_contratacao on public.checkout_intents;
create trigger afiliado_ao_confirmar_contratacao
  after insert or update of status on public.checkout_intents
  for each row execute function public.afiliado_ao_confirmar_contratacao();
