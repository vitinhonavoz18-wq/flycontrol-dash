-- ═════════════════════════════════════════════════════════════════════════
-- CONSULTORES FLYDELIVERY — ONDA 3, PARTE 2: RELATÓRIO FINANCEIRO MENSAL
-- ═════════════════════════════════════════════════════════════════════════
--
-- Um quadro por mês (horário de Brasília) para a contabilidade e para bater
-- com o caixa. Por consultor:
--   - faturas_cents / base_cents: quanto as lojas dele pagaram no mês e
--     quanto disso entrou na base da comissão;
--   - gerada_cents: comissão que nasceu no mês (competência);
--   - estornada_cents: o que foi revertido no mês (comissão estornada antes
--     do Pix ou ajuste negativo depois do Pix). Nada é apagado;
--   - liquida_cents: gerada − estornada;
--   - paga_cents: Pix efetivamente marcados como pagos no mês (caixa);
--   - saldo_atual_cents: o que ele tem hoje para receber (pendente + a
--     receber + em repasse), para conferência.
-- Só leitura. Só administrador.

create or replace function public.afiliado_admin_relatorio_mensal(p_mes date)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_ini timestamptz;
  v_fim timestamptz;
  v_linhas jsonb;
  v_totais jsonb;
begin
  perform public.afiliado_exigir_admin();
  if p_mes is null then
    raise exception 'Informe o mês do relatório.';
  end if;

  v_ini := date_trunc('month', p_mes)::timestamp at time zone 'America/Sao_Paulo';
  v_fim := (date_trunc('month', p_mes) + interval '1 month')::timestamp at time zone 'America/Sao_Paulo';

  with mov as (
    select a.id, a.name, a.referral_code, a.document, a.status,
      coalesce((select sum(c.gross_amount_cents) from public.affiliate_commissions c
                where c.affiliate_id = a.id and c.kind = 'commission'
                  and c.created_at >= v_ini and c.created_at < v_fim), 0) as faturas_cents,
      coalesce((select sum(c.eligible_amount_cents) from public.affiliate_commissions c
                where c.affiliate_id = a.id and c.kind = 'commission'
                  and c.created_at >= v_ini and c.created_at < v_fim), 0) as base_cents,
      coalesce((select count(*) from public.affiliate_commissions c
                where c.affiliate_id = a.id and c.kind = 'commission'
                  and c.created_at >= v_ini and c.created_at < v_fim), 0) as faturas,
      coalesce((select sum(c.commission_amount_cents) from public.affiliate_commissions c
                where c.affiliate_id = a.id and c.kind = 'commission'
                  and c.created_at >= v_ini and c.created_at < v_fim), 0) as gerada_cents,
      coalesce((select sum(c.commission_amount_cents) from public.affiliate_commissions c
                where c.affiliate_id = a.id and c.kind = 'commission'
                  and c.status in ('reversed', 'cancelled')
                  and c.reversed_at >= v_ini and c.reversed_at < v_fim), 0)
      - coalesce((select sum(c.commission_amount_cents) from public.affiliate_commissions c
                  where c.affiliate_id = a.id and c.kind = 'adjustment'
                    and c.created_at >= v_ini and c.created_at < v_fim), 0) as estornada_cents,
      coalesce((select sum(w.amount_cents) from public.affiliate_withdrawals w
                where w.affiliate_id = a.id and w.status = 'paid'
                  and w.paid_at >= v_ini and w.paid_at < v_fim), 0) as paga_cents,
      coalesce((select count(*) from public.affiliate_withdrawals w
                where w.affiliate_id = a.id and w.status = 'paid'
                  and w.paid_at >= v_ini and w.paid_at < v_fim), 0) as repasses,
      coalesce((select sum(c.commission_amount_cents) from public.affiliate_commissions c
                where c.affiliate_id = a.id
                  and c.status in ('pending', 'available', 'requested')), 0) as saldo_atual_cents
    from public.affiliates a
  ),
  linhas as (
    select * from mov
    where faturas > 0 or estornada_cents <> 0 or paga_cents > 0 or saldo_atual_cents <> 0
  )
  select
    coalesce(jsonb_agg(jsonb_build_object(
      'afiliado_id', id, 'nome', name, 'codigo', referral_code, 'documento', document,
      'situacao', status, 'faturas', faturas, 'faturas_cents', faturas_cents,
      'base_cents', base_cents, 'gerada_cents', gerada_cents,
      'estornada_cents', estornada_cents, 'liquida_cents', gerada_cents - estornada_cents,
      'paga_cents', paga_cents, 'repasses', repasses, 'saldo_atual_cents', saldo_atual_cents
    ) order by gerada_cents desc, name), '[]'::jsonb),
    jsonb_build_object(
      'consultores', count(*),
      'faturas', coalesce(sum(faturas), 0),
      'faturas_cents', coalesce(sum(faturas_cents), 0),
      'base_cents', coalesce(sum(base_cents), 0),
      'gerada_cents', coalesce(sum(gerada_cents), 0),
      'estornada_cents', coalesce(sum(estornada_cents), 0),
      'liquida_cents', coalesce(sum(gerada_cents - estornada_cents), 0),
      'paga_cents', coalesce(sum(paga_cents), 0),
      'repasses', coalesce(sum(repasses), 0),
      'saldo_atual_cents', coalesce(sum(saldo_atual_cents), 0)
    )
    into v_linhas, v_totais
  from linhas;

  return jsonb_build_object(
    'mes', to_char(date_trunc('month', p_mes), 'YYYY-MM'),
    'gerado_em', now(),
    'linhas', v_linhas,
    'totais', v_totais
  );
end;
$$;

revoke all on function public.afiliado_admin_relatorio_mensal(date) from public, anon;
grant execute on function public.afiliado_admin_relatorio_mensal(date) to authenticated, service_role;
