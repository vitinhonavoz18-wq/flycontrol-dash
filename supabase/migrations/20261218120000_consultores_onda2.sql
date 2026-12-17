-- Consultores FlyDelivery — Onda 2 (o app do consultor no celular).
--
-- 1. A lista de comissões passa a dizer de qual indicação (loja) é cada
--    linha (`indicacao_id`), para o celular abrir o extrato daquela loja.
-- 2. Extrato por empresa: o consultor toca numa loja e vê cada fatura paga,
--    a comissão que ela gerou e a situação (pendente, a receber, em
--    repasse, paga, estornada).
--
-- Só leitura e só acréscimo: nenhuma tabela muda, nenhum dado muda. O
-- consultor só enxerga as PRÓPRIAS lojas (o banco confere, não a tela).

-- 1. Comissões com a indicação ──────────────────────────────────────────────
create or replace function public.afiliado_minhas_comissoes(
  p_situacao text default null::text, p_dias integer default null::integer,
  p_pagina integer default 1, p_por_pagina integer default 10
)
returns jsonb
language plpgsql
stable security definer
set search_path to 'public'
as $function$
declare
  v_af public.affiliates := public.afiliado_ativo_do_usuario();
  v_por integer := least(greatest(coalesce(p_por_pagina, 10), 1), 50);
  v_pag integer := greatest(coalesce(p_pagina, 1), 1);
  v_situacao text := nullif(lower(trim(coalesce(p_situacao, ''))), '');
  v_desde timestamptz;
  v_total integer;
  v_itens jsonb;
begin
  if v_situacao is not null
     and v_situacao not in ('pending', 'available', 'requested', 'paid', 'reversed') then
    raise exception 'situacao_invalida';
  end if;
  if p_dias is not null then
    if p_dias not in (7, 30, 90, 180, 365) then
      raise exception 'periodo_invalido';
    end if;
    v_desde := now() - make_interval(days => p_dias);
  end if;
  with filtrada as (
    select c.*
    from public.affiliate_commissions c
    where c.affiliate_id = v_af.id
      and (v_desde is null or c.created_at >= v_desde)
      and (v_situacao is null
           or (v_situacao = 'reversed' and c.status in ('reversed', 'cancelled'))
           or (v_situacao <> 'reversed' and c.status = v_situacao))
  ),
  pagina as (
    select f.*, coalesce(p.name, 'Loja removida') as loja
    from filtrada f
    left join public.pizzerias p on p.id = f.establishment_id
    order by f.created_at desc, f.id
    limit v_por offset (v_pag - 1) * v_por
  )
  select (select count(*) from filtrada),
         coalesce((select jsonb_agg(jsonb_build_object(
           'id', id,
           'data', created_at,
           'loja', loja,
           'indicacao_id', referral_id,
           'tipo', kind,
           'valor_elegivel_cents', eligible_amount_cents,
           'bps', commission_bps,
           'comissao_cents', commission_amount_cents,
           'situacao', case when status = 'cancelled' then 'reversed' else status end,
           'libera_em', case when status = 'pending' then available_at end
         ) order by created_at desc, id) from pagina), '[]'::jsonb)
    into v_total, v_itens;
  return jsonb_build_object('total', v_total, 'pagina', v_pag, 'por_pagina', v_por, 'itens', v_itens);
end;
$function$;

-- 2. Extrato de uma loja ────────────────────────────────────────────────────
create or replace function public.afiliado_extrato_da_loja(p_indicacao uuid)
returns jsonb
language plpgsql
stable security definer
set search_path to 'public'
as $function$
declare
  v_af public.affiliates := public.afiliado_ativo_do_usuario();
  v_ref public.affiliate_referrals;
  v_loja text;
  v_situacao text;
  v_itens jsonb;
  v_totais jsonb;
begin
  select * into v_ref from public.affiliate_referrals
  where id = p_indicacao and affiliate_id = v_af.id;
  -- Loja de outro consultor (ou inexistente) responde igual: não encontrada.
  if v_ref.id is null then
    raise exception 'indicacao_nao_encontrada';
  end if;

  select coalesce(p.name, 'Loja removida'),
         public.afiliado_situacao_da_loja(v_ref.status, p.status, p.is_active, p.subscription_status)
    into v_loja, v_situacao
  from (select 1) x
  left join public.pizzerias p on p.id = v_ref.establishment_id;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', c.id,
           'data', c.created_at,
           'tipo', c.kind,
           'fatura_numero', i.invoice_number,
           'fatura_paga_em', i.paid_at,
           'fatura_total_cents', coalesce(i.total_cents, c.gross_amount_cents),
           'valor_elegivel_cents', c.eligible_amount_cents,
           'bps', c.commission_bps,
           'comissao_cents', c.commission_amount_cents,
           'situacao', case when c.status = 'cancelled' then 'reversed' else c.status end,
           'libera_em', case when c.status = 'pending' then c.available_at end,
           'paga_em', c.paid_at
         ) order by c.created_at desc, c.id), '[]'::jsonb)
    into v_itens
  from public.affiliate_commissions c
  left join public.invoices i on i.id = c.invoice_id
  where c.affiliate_id = v_af.id and c.referral_id = v_ref.id;

  select jsonb_build_object(
           'pendente_cents', coalesce(sum(commission_amount_cents) filter (where status = 'pending'), 0),
           'a_receber_cents', coalesce(sum(commission_amount_cents) filter (where status = 'available'), 0),
           'em_repasse_cents', coalesce(sum(commission_amount_cents) filter (where status = 'requested'), 0),
           'paga_cents', coalesce(sum(commission_amount_cents) filter (where status = 'paid'), 0),
           'faturas_pagas', count(*) filter (where kind = 'commission' and status not in ('reversed', 'cancelled'))
         )
    into v_totais
  from public.affiliate_commissions
  where affiliate_id = v_af.id and referral_id = v_ref.id;

  return jsonb_build_object(
    'id', v_ref.id,
    'loja', v_loja,
    'situacao', v_situacao,
    'desde', coalesce(v_ref.converted_at, v_ref.referred_at),
    'totais', v_totais,
    'itens', v_itens
  );
end;
$function$;

revoke all on function public.afiliado_extrato_da_loja(uuid) from public, anon;
grant execute on function public.afiliado_extrato_da_loja(uuid) to authenticated, service_role;

-- 3. Avisos do consultor ────────────────────────────────────────────────────
--
-- A central de avisos do app: (a) uma loja criou a conta pelo link, (b) uma
-- comissão foi liberada, (c) um repasse foi pago. Os avisos saem do próprio
-- histórico (indicações, comissões e repasses), sem tabela nova: nada para
-- sincronizar, nada que possa divergir do dinheiro. A única coisa guardada é
-- até quando o consultor já leu (`notices_seen_at`), para contar os novos.

alter table public.affiliates
  add column if not exists notices_seen_at timestamptz;

create or replace function public.afiliado_meus_avisos(p_limite integer default 30)
returns jsonb
language plpgsql
stable security definer
set search_path to 'public'
as $function$
declare
  v_af public.affiliates := public.afiliado_ativo_do_usuario();
  v_lim integer := least(greatest(coalesce(p_limite, 30), 1), 100);
  v_visto timestamptz := coalesce(v_af.notices_seen_at, v_af.created_at);
  v_itens jsonb;
  v_novos integer;
begin
  with avisos as (
    select 'loja_cadastrada'::text as tipo, r.referred_at as quando, r.id as indicacao_id,
           coalesce(p.name, 'Uma loja') as loja, null::bigint as valor_cents, r.id::text as chave
    from public.affiliate_referrals r
    left join public.pizzerias p on p.id = r.establishment_id
    where r.affiliate_id = v_af.id
    union all
    select 'comissao_liberada', c.released_at, c.referral_id,
           coalesce(p.name, 'Loja removida'), c.commission_amount_cents, c.id::text
    from public.affiliate_commissions c
    left join public.pizzerias p on p.id = c.establishment_id
    where c.affiliate_id = v_af.id and c.kind = 'commission'
      and c.released_at is not null and c.status in ('available', 'requested', 'paid')
    union all
    select 'repasse_pago', w.paid_at, null::uuid, null::text, w.amount_cents, w.id::text
    from public.affiliate_withdrawals w
    where w.affiliate_id = v_af.id and w.status = 'paid' and w.paid_at is not null
  )
  select
    coalesce((select jsonb_agg(jsonb_build_object(
        'tipo', tipo, 'quando', quando, 'indicacao_id', indicacao_id,
        'loja', loja, 'valor_cents', valor_cents, 'chave', tipo || ':' || chave,
        'novo', quando > v_visto
      ) order by quando desc)
      from (select * from avisos where quando is not null order by quando desc limit v_lim) x), '[]'::jsonb),
    (select count(*) from avisos where quando > v_visto)
  into v_itens, v_novos;

  return jsonb_build_object('novos', v_novos, 'itens', v_itens);
end;
$function$;

create or replace function public.afiliado_marcar_avisos_lidos()
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_af public.affiliates := public.afiliado_ativo_do_usuario();
begin
  update public.affiliates set notices_seen_at = now() where id = v_af.id;
end;
$function$;

revoke all on function public.afiliado_meus_avisos(integer) from public, anon;
grant execute on function public.afiliado_meus_avisos(integer) to authenticated, service_role;
revoke all on function public.afiliado_marcar_avisos_lidos() from public, anon;
grant execute on function public.afiliado_marcar_avisos_lidos() to authenticated, service_role;
