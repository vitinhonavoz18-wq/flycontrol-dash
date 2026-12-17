-- ═════════════════════════════════════════════════════════════════════════
-- CONSULTORES FLYDELIVERY — ONDA 3, PARTE 3: FUNIL DO PROGRAMA
-- ═════════════════════════════════════════════════════════════════════════
--
-- Para cada consultor, a turma do período (últimos N dias, ou desde sempre):
--   cliques     → visitas ao link (o mesmo aparelho em 1 hora conta uma vez);
--   cadastros   → lojas criadas pelo link no período;
--   pagantes    → dessas lojas, quantas já pagaram a primeira fatura;
--   recorrentes → dessas lojas, quantas já pagaram em 2 meses ou mais.
-- Só leitura. Só administrador. Nenhum dado pessoal sai daqui.

create or replace function public.afiliado_admin_funil(p_dias integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_desde timestamptz;
  v_linhas jsonb;
  v_totais jsonb;
begin
  perform public.afiliado_exigir_admin();
  if p_dias is not null and p_dias not in (7, 30, 90, 180, 365) then
    raise exception 'periodo_invalido';
  end if;
  v_desde := case when p_dias is null then '-infinity'::timestamptz
                  else now() - make_interval(days => p_dias) end;

  with lojas as (
    select r.affiliate_id, r.id,
           (select count(distinct date_trunc('month', c.created_at at time zone 'America/Sao_Paulo'))
              from public.affiliate_commissions c
             where c.referral_id = r.id and c.kind = 'commission'
               and c.status not in ('reversed', 'cancelled')) as meses_pagos
    from public.affiliate_referrals r
    where r.converted_at >= v_desde
  ),
  por as (
    select a.id, a.name, a.referral_code, a.status,
      (select count(*) from public.affiliate_attributions t
        where t.affiliate_id = a.id and t.created_at >= v_desde) as cliques,
      (select count(*) from lojas l where l.affiliate_id = a.id) as cadastros,
      (select count(*) from lojas l where l.affiliate_id = a.id and l.meses_pagos >= 1) as pagantes,
      (select count(*) from lojas l where l.affiliate_id = a.id and l.meses_pagos >= 2) as recorrentes
    from public.affiliates a
    where a.status in ('active', 'suspended', 'blocked')
  )
  select
    coalesce(jsonb_agg(jsonb_build_object(
      'afiliado_id', id, 'nome', name, 'codigo', referral_code, 'situacao', status,
      'cliques', cliques, 'cadastros', cadastros, 'pagantes', pagantes, 'recorrentes', recorrentes
    ) order by pagantes desc, cadastros desc, cliques desc, name)
      filter (where cliques > 0 or cadastros > 0 or status = 'active'), '[]'::jsonb),
    jsonb_build_object(
      'consultores_ativos', count(*) filter (where status = 'active'),
      'consultores_com_clique', count(*) filter (where cliques > 0),
      'cliques', coalesce(sum(cliques), 0),
      'cadastros', coalesce(sum(cadastros), 0),
      'pagantes', coalesce(sum(pagantes), 0),
      'recorrentes', coalesce(sum(recorrentes), 0)
    )
    into v_linhas, v_totais
  from por;

  return jsonb_build_object('dias', p_dias, 'linhas', v_linhas, 'totais', v_totais);
end;
$$;

revoke all on function public.afiliado_admin_funil(integer) from public, anon;
grant execute on function public.afiliado_admin_funil(integer) to authenticated, service_role;
