-- Promoção do consultor 30/30 (decisão do dono em 20/12/2026).
--
-- O QUE MUDA, NA PRÁTICA
--
-- * Premium Mensal para contratação NOVA direta: R$ 129,90/mês.
-- * Loja que assinar o Premium Mensal pelo link/código de um consultor:
--   30% de desconto na mensalidade, em todas as renovações enquanto a
--   assinatura estiver ativa. Paga R$ 90,93/mês (desconto de R$ 38,97).
--   Exemplo: a pizzaria que o consultor trouxe paga R$ 90,93 todo mês;
--   se cancelar, o benefício acaba, e se voltar depois entra nas
--   condições da época.
-- * Comissão do consultor: 30% recorrente, sem prazo, sobre o valor que
--   a loja de fato pagou (já com o desconto). No exemplo acima:
--   9093 centavos x 30% = 2727 centavos (R$ 27,27) por mês, porque a
--   divisão inteira do banco arredonda para baixo. Sobram R$ 63,66/mês
--   para a FlyDelivery, antes de impostos, taxas e custos.
-- * Quem JÁ é assinante não muda de preço: continua na versão que
--   contratou (ex.: R$ 89,90 continua R$ 89,90), e loja antiga indicada
--   por consultor NÃO ganha os 30% sobre o preço antigo — o desconto é
--   da contratação nova no Premium Mensal de R$ 129,90.
-- * Premium Anual (R$ 598,80/ano) e CENTS não mudam. O desconto não
--   acumula no anual, que já é o menor custo mensal.
-- * Comissão já criada não é recalculada: cada uma guarda o percentual
--   com que nasceu. Os 30% valem para as comissões futuras.
-- * Consultor com percentual individual gravado (commission_bps) não é
--   tocado aqui: esse campo só é preenchido por ação da equipe no admin
--   (afiliado_definir_taxa), nunca copiado automaticamente do padrão.
--   Se alguém estiver com 15% individual e for para seguir o padrão,
--   a equipe limpa o campo na tela do consultor.
--
-- Idempotente: pode rodar mais de uma vez sem duplicar preço, sem
-- reaplicar configuração por cima de ajuste posterior da equipe... com
-- uma exceção consciente: rodar de novo recoloca os valores decididos
-- (30/30 ligado). É o mesmo comportamento das migrations de regra
-- anteriores; a auditoria registra cada mudança de verdade.

-- ---------------------------------------------------------------------------
-- 1. Premium Mensal: versão 3 a R$ 129,90 para contratações novas
-- ---------------------------------------------------------------------------
--
-- Mesmo desenho da versão 2 (20261015120000): escreve o preço novo na
-- linha de baixo do caderno e risca o antigo para quem chega. Assinatura
-- existente aponta para a versão contratada e não é tocada.

insert into public.plan_price_versions (
  plan_id, version, setup_fee_cents, monthly_fee_cents,
  default_order_unit_price_cents, promotional_order_unit_price_cents,
  promotion_threshold_orders, billing_interval_months, is_active, change_reason
)
select p.id, 3, 0, 12990, 0, 0, 0, 1, true,
       'Premium Mensal: R$ 129,90/mês para novas contratações. Via consultor, 30% de desconto (R$ 90,93). Assinaturas existentes mantêm a versão contratada.'
from public.plans p
where p.code = 'premium'
  and not exists (
    select 1 from public.plan_price_versions pv where pv.plan_id = p.id and pv.version = 3
  );

-- Garante a v3 (R$ 129,90) como a oferecida…
update public.plan_price_versions pv
set is_active = true, effective_until = null
from public.plans p
where pv.plan_id = p.id and p.code = 'premium' and pv.version = 3
  and pv.monthly_fee_cents = 12990 and not pv.is_active;

-- …e tira de circulação qualquer outra versão do Premium Mensal.
-- Só faz isso se a v3 de R$ 129,90 existir de fato: sem ela, desligar as
-- outras deixaria o plano sem preço à venda.
update public.plan_price_versions pv
set is_active = false,
    effective_until = coalesce(pv.effective_until, now())
from public.plans p
where pv.plan_id = p.id
  and p.code = 'premium'
  and pv.version <> 3
  and pv.is_active
  and exists (
    select 1 from public.plan_price_versions v3
    where v3.plan_id = p.id and v3.version = 3 and v3.monthly_fee_cents = 12990
  );

-- ---------------------------------------------------------------------------
-- 2. As regras decididas: comissão 30% e desconto do cliente ligado
-- ---------------------------------------------------------------------------

do $$
declare
  v_antes public.affiliate_settings;
  v_mudou jsonb := '{}'::jsonb;
begin
  select * into v_antes from public.affiliate_settings where id for update;

  if v_antes.default_commission_bps is distinct from 3000 then
    v_mudou := v_mudou || jsonb_build_object(
      'default_commission_bps',
      jsonb_build_object('old', v_antes.default_commission_bps, 'new', 3000));
  end if;
  if v_antes.referral_premium_discount_enabled is distinct from true then
    v_mudou := v_mudou || jsonb_build_object(
      'referral_premium_discount_enabled',
      jsonb_build_object('old', v_antes.referral_premium_discount_enabled, 'new', true));
  end if;
  if v_antes.referral_premium_discount_bps is distinct from 3000 then
    v_mudou := v_mudou || jsonb_build_object(
      'referral_premium_discount_bps',
      jsonb_build_object('old', v_antes.referral_premium_discount_bps, 'new', 3000));
  end if;
  if v_antes.referral_premium_discount_charges is distinct from null then
    v_mudou := v_mudou || jsonb_build_object(
      'referral_premium_discount_charges',
      jsonb_build_object('old', v_antes.referral_premium_discount_charges, 'new', null));
  end if;

  if v_mudou <> '{}'::jsonb then
    update public.affiliate_settings
       set default_commission_bps = 3000,
           referral_premium_discount_enabled = true,
           referral_premium_discount_bps = 3000,
           referral_premium_discount_charges = null
     where id;

    insert into public.affiliate_events (event_type, metadata)
    values ('SETTINGS_CHANGED', jsonb_build_object(
      'reason', 'Promoção do consultor 30/30 decidida pelo dono do programa',
      'changes', v_mudou));
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. O desconto só vale no Premium Mensal contratado no preço novo
-- ---------------------------------------------------------------------------
--
-- Mesma função da onda 1, com duas travas novas:
--   a) Premium Anual não recebe (antes recebia, quando ligado);
--   b) loja com assinatura Premium viva numa versão de preço anterior à
--      v3 (R$ 89,90, R$ 375,00...) recebe 0 — o desconto não cai sobre
--      preço antigo. Versões futuras (v4 em diante) continuam valendo,
--      para quem contratou com desconto não perdê-lo num reajuste.
-- As demais travas continuam: promoção ligada, indicação ativa e o
-- limite de cobranças quando a equipe configurar um (nulo = sempre).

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
  -- Só o Premium Mensal. O Anual já é o menor custo mensal e não acumula.
  if coalesce(p_plan_code, '') <> 'premium' then
    return 0;
  end if;
  -- Só a loja que veio pelo link de um consultor, com a indicação valendo.
  if not exists (
    select 1 from public.affiliate_referrals r
    where r.establishment_id = p_company_id and r.status = 'active'
  ) then
    return 0;
  end if;
  -- Preço antigo não ganha desconto: assinatura Premium viva contratada
  -- antes da v3 (R$ 129,90) fica exatamente como estava.
  if exists (
    select 1
    from public.subscriptions s
    join public.plans p on p.id = s.plan_id and p.code = 'premium'
    join public.plan_price_versions pv on pv.id = s.plan_price_version_id
    where s.company_id = p_company_id
      and s.status in ('active', 'past_due', 'suspended', 'free_trial')
      and pv.version < 3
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

-- ---------------------------------------------------------------------------
-- 4. Regras públicas passam a contar o desconto do cliente
-- ---------------------------------------------------------------------------
--
-- Termos, página do programa e tela do consultor leem daqui: se a equipe
-- mudar a promoção no admin, o texto muda junto.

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
    'comissao_base', commission_base,
    'desconto_ligado', referral_premium_discount_enabled,
    'desconto_bps', referral_premium_discount_bps,
    'desconto_cobrancas', referral_premium_discount_charges
  )
  from public.affiliate_settings
  where id;
$$;

revoke execute on function public.afiliado_regras_publicas() from public;
grant execute on function public.afiliado_regras_publicas() to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Admin: a promoção aparece e pode ser selecionada na tela
-- ---------------------------------------------------------------------------

create or replace function public.afiliado_admin_configuracoes()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v jsonb;
begin
  perform public.afiliado_exigir_admin();
  select jsonb_build_object(
    'programa_ativo', s.program_enabled,
    'comissao_bps', s.default_commission_bps,
    'comissao_tipo', s.commission_type,
    'duracao_meses', s.commission_duration_months,
    'dias_para_liberar', s.commission_release_days,
    'saque_minimo_cents', s.minimum_withdrawal_cents,
    'dias_do_link', s.referral_cookie_days,
    'base', s.commission_base,
    'aprovacao_manual', s.approval_required,
    'dias_de_repasse', to_jsonb(s.payout_days),
    'desconto_ligado', s.referral_premium_discount_enabled,
    'desconto_bps', s.referral_premium_discount_bps,
    'desconto_cobrancas', s.referral_premium_discount_charges,
    'atualizado_em', s.updated_at,
    'atualizado_por', public.afiliado_email_da_conta(s.updated_by)
  ) into v
  from public.affiliate_settings s where s.id;
  return v;
end;
$$;

-- Salvar configurações ganha os três campos da promoção. Eles têm padrão
-- "não mexe" (nulo, e -1 nas cobranças, porque nulo ali quer dizer
-- "sempre"): uma tela antiga, que ainda não conhece a promoção, continua
-- salvando o resto sem desligar nada sem querer. A assinatura antiga é
-- removida para não existirem duas funções disputando a mesma chamada.
drop function if exists public.afiliado_atualizar_configuracoes(boolean, integer, integer, integer, bigint, integer, text, boolean, smallint[]);

create or replace function public.afiliado_atualizar_configuracoes(
  p_programa_ativo boolean,
  p_comissao_bps integer,
  p_duracao_meses integer,
  p_dias_para_liberar integer,
  p_saque_minimo_cents bigint,
  p_dias_do_link integer,
  p_base text,
  p_aprovacao_manual boolean,
  p_dias_de_repasse smallint[],
  p_desconto_ligado boolean default null,
  p_desconto_bps integer default null,
  p_desconto_cobrancas integer default -1
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_antes public.affiliate_settings;
  v_mudou jsonb := '{}'::jsonb;
  v_dias smallint[];
  v_desconto_ligado boolean;
  v_desconto_bps integer;
  v_desconto_cobrancas integer;
begin
  perform public.afiliado_exigir_admin();

  if p_programa_ativo is null or p_aprovacao_manual is null then
    raise exception 'Preencha todas as opções.';
  end if;
  if p_comissao_bps is null or p_comissao_bps < 0 or p_comissao_bps > 10000 then
    raise exception 'Comissão padrão fora do intervalo (0%% a 100%%).';
  end if;
  if p_duracao_meses is not null and (p_duracao_meses < 1 or p_duracao_meses > 120) then
    raise exception 'Duração deve ser de 1 a 120 meses, ou sem limite.';
  end if;
  if p_dias_para_liberar is null or p_dias_para_liberar < 0 or p_dias_para_liberar > 365 then
    raise exception 'Dias para liberar: de 0 a 365.';
  end if;
  if p_saque_minimo_cents is null or p_saque_minimo_cents < 0 or p_saque_minimo_cents > 10000000 then
    raise exception 'Saque mínimo: de R$ 0,00 a R$ 100.000,00.';
  end if;
  if p_dias_do_link is not null and (p_dias_do_link < 1 or p_dias_do_link > 365) then
    raise exception 'Janela do link: de 1 a 365 dias, ou sem prazo.';
  end if;
  if p_base not in ('cents_usage', 'recurring', 'invoice_total') then
    raise exception 'Base de comissão inválida.';
  end if;
  if p_desconto_bps is not null and (p_desconto_bps < 0 or p_desconto_bps > 10000) then
    raise exception 'Desconto do cliente fora do intervalo (0%% a 100%%).';
  end if;
  if p_desconto_cobrancas is not null
     and p_desconto_cobrancas <> -1 and p_desconto_cobrancas < 1 then
    raise exception 'Duração do desconto: sempre, ou um número de cobranças maior que zero.';
  end if;
  select array_agg(distinct d order by d) into v_dias from unnest(p_dias_de_repasse) d;
  if v_dias is null or cardinality(v_dias) < 1 or cardinality(v_dias) > 4
     or exists (select 1 from unnest(v_dias) d where d < 1 or d > 28) then
    raise exception 'Dias de repasse: de 1 a 4 dias, cada um entre 1 e 28.';
  end if;

  select * into v_antes from public.affiliate_settings where id for update;

  -- Campo da promoção não enviado = mantém o que está valendo.
  v_desconto_ligado := coalesce(p_desconto_ligado, v_antes.referral_premium_discount_enabled);
  v_desconto_bps := coalesce(p_desconto_bps, v_antes.referral_premium_discount_bps);
  v_desconto_cobrancas := case
    when p_desconto_cobrancas = -1 then v_antes.referral_premium_discount_charges
    else p_desconto_cobrancas
  end;

  if v_antes.program_enabled is distinct from p_programa_ativo then
    v_mudou := v_mudou || jsonb_build_object('program_enabled', jsonb_build_object('old', v_antes.program_enabled, 'new', p_programa_ativo));
  end if;
  if v_antes.default_commission_bps is distinct from p_comissao_bps then
    v_mudou := v_mudou || jsonb_build_object('default_commission_bps', jsonb_build_object('old', v_antes.default_commission_bps, 'new', p_comissao_bps));
  end if;
  if v_antes.commission_duration_months is distinct from p_duracao_meses then
    v_mudou := v_mudou || jsonb_build_object('commission_duration_months', jsonb_build_object('old', v_antes.commission_duration_months, 'new', p_duracao_meses));
  end if;
  if v_antes.commission_release_days is distinct from p_dias_para_liberar then
    v_mudou := v_mudou || jsonb_build_object('commission_release_days', jsonb_build_object('old', v_antes.commission_release_days, 'new', p_dias_para_liberar));
  end if;
  if v_antes.minimum_withdrawal_cents is distinct from p_saque_minimo_cents then
    v_mudou := v_mudou || jsonb_build_object('minimum_withdrawal_cents', jsonb_build_object('old', v_antes.minimum_withdrawal_cents, 'new', p_saque_minimo_cents));
  end if;
  if v_antes.referral_cookie_days is distinct from p_dias_do_link then
    v_mudou := v_mudou || jsonb_build_object('referral_cookie_days', jsonb_build_object('old', v_antes.referral_cookie_days, 'new', p_dias_do_link));
  end if;
  if v_antes.commission_base is distinct from p_base then
    v_mudou := v_mudou || jsonb_build_object('commission_base', jsonb_build_object('old', v_antes.commission_base, 'new', p_base));
  end if;
  if v_antes.approval_required is distinct from p_aprovacao_manual then
    v_mudou := v_mudou || jsonb_build_object('approval_required', jsonb_build_object('old', v_antes.approval_required, 'new', p_aprovacao_manual));
  end if;
  if v_antes.payout_days is distinct from v_dias then
    v_mudou := v_mudou || jsonb_build_object('payout_days', jsonb_build_object('old', to_jsonb(v_antes.payout_days), 'new', to_jsonb(v_dias)));
  end if;
  if v_antes.referral_premium_discount_enabled is distinct from v_desconto_ligado then
    v_mudou := v_mudou || jsonb_build_object('referral_premium_discount_enabled', jsonb_build_object('old', v_antes.referral_premium_discount_enabled, 'new', v_desconto_ligado));
  end if;
  if v_antes.referral_premium_discount_bps is distinct from v_desconto_bps then
    v_mudou := v_mudou || jsonb_build_object('referral_premium_discount_bps', jsonb_build_object('old', v_antes.referral_premium_discount_bps, 'new', v_desconto_bps));
  end if;
  if v_antes.referral_premium_discount_charges is distinct from v_desconto_cobrancas then
    v_mudou := v_mudou || jsonb_build_object('referral_premium_discount_charges', jsonb_build_object('old', v_antes.referral_premium_discount_charges, 'new', v_desconto_cobrancas));
  end if;

  if v_mudou = '{}'::jsonb then
    raise exception 'Nada mudou.';
  end if;

  update public.affiliate_settings
     set program_enabled = p_programa_ativo,
         default_commission_bps = p_comissao_bps,
         commission_duration_months = p_duracao_meses,
         commission_release_days = p_dias_para_liberar,
         minimum_withdrawal_cents = p_saque_minimo_cents,
         referral_cookie_days = p_dias_do_link,
         commission_base = p_base,
         approval_required = p_aprovacao_manual,
         payout_days = v_dias,
         referral_premium_discount_enabled = v_desconto_ligado,
         referral_premium_discount_bps = v_desconto_bps,
         referral_premium_discount_charges = v_desconto_cobrancas,
         updated_by = auth.uid()
   where id;

  insert into public.affiliate_events (admin_id, event_type, metadata)
  values (auth.uid(), 'SETTINGS_CHANGED', jsonb_build_object('changes', v_mudou));
end;
$$;

revoke execute on function
  public.afiliado_atualizar_configuracoes(boolean, integer, integer, integer, bigint, integer, text, boolean, smallint[], boolean, integer, integer),
  public.afiliado_admin_configuracoes()
from public, anon, authenticated;

grant execute on function
  public.afiliado_atualizar_configuracoes(boolean, integer, integer, integer, bigint, integer, text, boolean, smallint[], boolean, integer, integer),
  public.afiliado_admin_configuracoes()
to authenticated, service_role;
