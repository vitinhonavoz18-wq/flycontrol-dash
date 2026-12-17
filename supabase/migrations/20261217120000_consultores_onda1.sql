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
