-- ═════════════════════════════════════════════════════════════════════════
-- CONSULTORES FLYDELIVERY — ONDA 3
-- ═════════════════════════════════════════════════════════════════════════
--
-- Parte 1. Antifraude e troca de consultor como exceção.
--
-- O que já existia e continua igual: autoindicação recusada quando o login ou
-- o e-mail do dono da loja são do próprio consultor; uma loja só tem um
-- consultor; sinais de "mesmo celular" e "muitas lojas pelo mesmo aparelho".
--
-- O que entra aqui:
--   a) Uma lista de ALERTAS calculada na hora para a equipe: autoindicação
--      provável (mesmo telefone/WhatsApp, mesmo e-mail ou mesmo CPF/CNPJ do
--      consultor) e loja duplicada (mesmo CNPJ ou telefone de outra loja já
--      cadastrada, ou dono que já tinha outra loja). Como é calculada na
--      hora, pega também dados preenchidos depois do cadastro. Nada é
--      bloqueado por causa de um alerta: é a equipe quem decide.
--   b) TROCA DE CONSULTOR, só pelo admin, com motivo obrigatório e registro
--      na auditoria. A regra continua sendo "o primeiro fica com a loja":
--      a troca é a exceção manual. O que já foi gerado fica com quem gerou
--      (nada se apaga nem muda de dono); só as faturas pagas DEPOIS da troca
--      geram comissão para o novo consultor.

-- 1. Novo tipo de evento na auditoria ───────────────────────────────────────

alter table public.affiliate_events drop constraint if exists affiliate_events_event_type_check;
alter table public.affiliate_events add constraint affiliate_events_event_type_check
  check (event_type in (
    'REFERRAL_CREATED', 'CUSTOMER_CONVERTED', 'COMMISSION_CREATED',
    'COMMISSION_RELEASED', 'COMMISSION_REVERSED', 'WITHDRAWAL_REQUESTED',
    'WITHDRAWAL_APPROVED', 'WITHDRAWAL_PAID', 'WITHDRAWAL_REJECTED',
    'AFFILIATE_BLOCKED', 'AFFILIATE_STATUS_CHANGED', 'COMMISSION_RATE_CHANGED',
    'SETTINGS_CHANGED', 'REFERRAL_REJECTED',
    'AFFILIATE_REGISTERED', 'PROFILE_UPDATED', 'PIX_KEY_CHANGED',
    'AFFILIATE_APPROVED', 'AFFILIATE_SUSPENDED', 'AFFILIATE_REACTIVATED',
    'REFERRAL_CANCELLED', 'REFERRAL_RESTORED', 'REFERRAL_ASSIGNED_MANUALLY',
    'COMMISSION_ADJUSTED', 'SUSPICIOUS_ACTIVITY',
    'PAYOUT_CYCLE_RUN', 'REFERRAL_TRANSFERRED'
  ));

-- 2. Histórico das trocas ────────────────────────────────────────────────────
--
-- Cada troca é uma linha. Ninguém apaga nem edita: é o livro de ocorrências.

create table if not exists public.affiliate_referral_transfers (
  id uuid primary key default gen_random_uuid(),
  referral_id uuid not null references public.affiliate_referrals(id) on delete restrict,
  establishment_id uuid not null,
  from_affiliate_id uuid not null references public.affiliates(id) on delete restrict,
  to_affiliate_id uuid not null references public.affiliates(id) on delete restrict,
  admin_id uuid,
  reason text not null,
  created_at timestamptz not null default now()
);

create index if not exists affiliate_referral_transfers_referral_idx
  on public.affiliate_referral_transfers (referral_id, created_at desc);
create index if not exists affiliate_referral_transfers_from_idx
  on public.affiliate_referral_transfers (from_affiliate_id);

alter table public.affiliate_referral_transfers enable row level security;
revoke all on public.affiliate_referral_transfers from anon, authenticated;

-- 3. A trava continua, com uma porta só ────────────────────────────────────
--
-- O consultor de uma loja continua sem poder ser trocado por tela, requisição
-- inventada ou descuido. A única exceção é a função de troca do admin, que
-- abre a porta só durante a própria transação.

create or replace function public.afiliado_indicacao_imutavel()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.establishment_id is distinct from old.establishment_id then
    raise exception 'O afiliado de uma loja não pode ser trocado.'
      using errcode = 'check_violation';
  end if;
  if new.affiliate_id is distinct from old.affiliate_id
     and coalesce(current_setting('afiliado.troca_autorizada', true), '') <> 'sim' then
    raise exception 'O afiliado de uma loja não pode ser trocado.'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

-- 4. Só dígitos (telefone, CPF, CNPJ) ──────────────────────────────────────

create or replace function public.afiliado_so_digitos(p text)
returns text
language sql
immutable
set search_path = public
as $$
  select nullif(regexp_replace(coalesce(p, ''), '\D', '', 'g'), '');
$$;

-- 5. Esta loja é do próprio consultor? ─────────────────────────────────────
--
-- Trava dura: mesmo login, mesmo e-mail de login, ou CPF/CNPJ do consultor
-- igual ao CNPJ da loja.

create or replace function public.afiliado_eh_autoindicacao(p_affiliate_id uuid, p_establishment_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.affiliates a
    join public.pizzerias p on p.id = p_establishment_id
    left join auth.users u on u.id = p.owner_id
    where a.id = p_affiliate_id
      and (
        p.owner_id = a.user_id
        or lower(trim(coalesce(u.email::text, ''))) = lower(trim(a.email))
        or (length(coalesce(public.afiliado_so_digitos(a.document), '')) >= 11
            and public.afiliado_so_digitos(a.document) = public.afiliado_so_digitos(p.cnpj))
      )
  );
$$;

revoke all on function public.afiliado_eh_autoindicacao(uuid, uuid) from public, anon, authenticated;

-- 6. Alertas para a equipe (calculados na hora) ─────────────────────────────

create or replace function public.afiliado_admin_alertas_de_fraude()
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

  with ind as (
    select r.id as indicacao_id, r.affiliate_id, a.name as afiliado, a.user_id,
           a.email as af_email, right(public.afiliado_so_digitos(a.phone), 10) as af_tel,
           public.afiliado_so_digitos(a.document) as af_doc,
           p.id as loja_id, p.name as loja, p.owner_id, p.created_at as loja_criada,
           lower(trim(coalesce(p.email, ''))) as loja_email,
           right(public.afiliado_so_digitos(p.phone), 10) as loja_tel,
           right(public.afiliado_so_digitos(p.whatsapp), 10) as loja_whats,
           public.afiliado_so_digitos(p.cnpj) as loja_cnpj
    from public.affiliate_referrals r
    join public.affiliates a on a.id = r.affiliate_id
    join public.pizzerias p on p.id = r.establishment_id
    where r.status = 'active'
  ),
  alertas as (
    -- Autoindicação provável: o contato da loja é o do consultor.
    select i.indicacao_id, i.affiliate_id, i.afiliado, i.loja_id, i.loja,
           'autoindicacao'::text as tipo,
           case
             when i.af_doc is not null and length(i.af_doc) >= 11 and i.af_doc = i.loja_cnpj
               then 'CPF/CNPJ do consultor é o mesmo da loja'
             when i.loja_email <> '' and i.loja_email = lower(trim(i.af_email))
               then 'E-mail da loja é o do consultor'
             else 'Telefone/WhatsApp da loja é o do consultor'
           end as detalhe
    from ind i
    where (i.af_doc is not null and length(i.af_doc) >= 11 and i.af_doc = i.loja_cnpj)
       or (i.loja_email <> '' and i.loja_email = lower(trim(i.af_email)))
       or (i.af_tel is not null and length(i.af_tel) = 10
           and (i.af_tel = i.loja_tel or i.af_tel = i.loja_whats))

    union all
    -- Loja duplicada: outra loja, mais antiga, com o mesmo CNPJ ou telefone.
    select i.indicacao_id, i.affiliate_id, i.afiliado, i.loja_id, i.loja,
           'loja_duplicada',
           'Mesmo ' || case when o.mesmo_cnpj then 'CNPJ' else 'telefone' end
             || ' da loja "' || o.name || '", cadastrada antes'
    from ind i
    join lateral (
      select p2.name, (i.loja_cnpj is not null and length(i.loja_cnpj) >= 11
                       and public.afiliado_so_digitos(p2.cnpj) = i.loja_cnpj) as mesmo_cnpj
      from public.pizzerias p2
      where p2.id <> i.loja_id
        and p2.created_at < i.loja_criada
        and (
          (i.loja_cnpj is not null and length(i.loja_cnpj) >= 11
           and public.afiliado_so_digitos(p2.cnpj) = i.loja_cnpj)
          or (i.loja_tel is not null and length(i.loja_tel) = 10
              and i.loja_tel in (right(public.afiliado_so_digitos(p2.phone), 10),
                                 right(public.afiliado_so_digitos(p2.whatsapp), 10)))
        )
      order by p2.created_at
      limit 1
    ) o on true

    union all
    -- Dono que já era cliente: a conta já tinha outra loja antes desta.
    select i.indicacao_id, i.affiliate_id, i.afiliado, i.loja_id, i.loja,
           'cliente_antigo',
           'O dono já tinha a loja "' || o.name || '" antes da indicação'
    from ind i
    join lateral (
      select p2.name from public.pizzerias p2
      where p2.owner_id = i.owner_id and p2.id <> i.loja_id and p2.created_at < i.loja_criada
      order by p2.created_at limit 1
    ) o on true
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'indicacao_id', indicacao_id, 'afiliado_id', affiliate_id, 'afiliado', afiliado,
           'loja_id', loja_id, 'loja', loja, 'tipo', tipo, 'detalhe', detalhe
         ) order by tipo, loja), '[]'::jsonb)
    into v
  from alertas;

  return v;
end;
$$;

revoke all on function public.afiliado_admin_alertas_de_fraude() from public, anon;
grant execute on function public.afiliado_admin_alertas_de_fraude() to authenticated, service_role;

-- 7. Troca de consultor (exceção manual) ───────────────────────────────────

create or replace function public.afiliado_admin_trocar_consultor(
  p_referral_id uuid, p_novo_affiliate_id uuid, p_motivo text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_r public.affiliate_referrals;
  v_novo public.affiliates;
  v_motivo text := nullif(trim(coalesce(p_motivo, '')), '');
  v_troca uuid;
begin
  perform public.afiliado_exigir_admin();
  if v_motivo is null or length(v_motivo) < 10 then
    raise exception 'Explique o motivo da troca (mínimo de 10 letras).';
  end if;

  select * into v_r from public.affiliate_referrals where id = p_referral_id for update;
  if not found then
    raise exception 'Indicação não encontrada.';
  end if;
  if v_r.affiliate_id = p_novo_affiliate_id then
    raise exception 'A loja já é deste consultor.';
  end if;

  select * into v_novo from public.affiliates where id = p_novo_affiliate_id;
  if not found then
    raise exception 'Consultor não encontrado.';
  end if;
  if v_novo.status <> 'active' then
    raise exception 'Só é possível passar a loja para um consultor ativo.';
  end if;
  if public.afiliado_eh_autoindicacao(v_novo.id, v_r.establishment_id) then
    raise exception 'O dono desta loja é o próprio consultor: autoindicação não é permitida.';
  end if;

  perform set_config('afiliado.troca_autorizada', 'sim', true);
  update public.affiliate_referrals
     set affiliate_id = v_novo.id, referral_code = v_novo.referral_code
   where id = v_r.id;
  perform set_config('afiliado.troca_autorizada', '', true);

  insert into public.affiliate_referral_transfers (
    referral_id, establishment_id, from_affiliate_id, to_affiliate_id, admin_id, reason
  ) values (
    v_r.id, v_r.establishment_id, v_r.affiliate_id, v_novo.id, auth.uid(), v_motivo
  )
  returning id into v_troca;

  insert into public.affiliate_events (affiliate_id, admin_id, event_type, metadata) values
    (v_r.affiliate_id, auth.uid(), 'REFERRAL_TRANSFERRED',
     jsonb_build_object('referral_id', v_r.id, 'establishment_id', v_r.establishment_id,
                        'direction', 'out', 'from_affiliate_id', v_r.affiliate_id,
                        'to_affiliate_id', v_novo.id, 'transfer_id', v_troca, 'reason', v_motivo)),
    (v_novo.id, auth.uid(), 'REFERRAL_TRANSFERRED',
     jsonb_build_object('referral_id', v_r.id, 'establishment_id', v_r.establishment_id,
                        'direction', 'in', 'from_affiliate_id', v_r.affiliate_id,
                        'to_affiliate_id', v_novo.id, 'transfer_id', v_troca, 'reason', v_motivo));

  return v_troca;
end;
$$;

revoke all on function public.afiliado_admin_trocar_consultor(uuid, uuid, text) from public, anon;
grant execute on function public.afiliado_admin_trocar_consultor(uuid, uuid, text) to authenticated, service_role;

-- 8. Extrato da loja para quem a perdeu na troca ───────────────────────────
--
-- O consultor anterior continua vendo o que a loja gerou para ele (só as
-- comissões dele), mesmo depois de a loja ir para outro consultor.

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
  select * into v_ref from public.affiliate_referrals r
  where r.id = p_indicacao
    and (r.affiliate_id = v_af.id
         or exists (select 1 from public.affiliate_referral_transfers t
                    where t.referral_id = r.id and t.from_affiliate_id = v_af.id));
  -- Loja de outro consultor (ou inexistente) responde igual: não encontrada.
  if v_ref.id is null then
    raise exception 'indicacao_nao_encontrada';
  end if;

  select coalesce(p.name, 'Loja removida'),
         case when v_ref.affiliate_id <> v_af.id then 'TRANSFERIDA'
              else public.afiliado_situacao_da_loja(v_ref.status, p.status, p.is_active, p.subscription_status)
         end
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

-- 9. Atribuição manual com o texto novo ────────────────────────────────────
--
-- Mesma regra de antes. Só muda o que a equipe lê: agora existe a troca de
-- consultor, então a mensagem aponta para ela em vez de dizer "não é
-- permitido"; e a autoindicação usa a mesma conferência da troca (inclui
-- CPF/CNPJ).

create or replace function public.afiliado_admin_atribuir_indicacao(
  p_establishment_id uuid, p_affiliate_id uuid, p_motivo text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_af public.affiliates;
  v_loja record;
  v_motivo text := nullif(trim(coalesce(p_motivo, '')), '');
  v_id uuid;
begin
  perform public.afiliado_exigir_admin();
  if v_motivo is null or length(v_motivo) < 10 then
    raise exception 'Explique o motivo da atribuição manual (mínimo de 10 letras).';
  end if;
  select * into v_af from public.affiliates where id = p_affiliate_id;
  if not found then
    raise exception 'Consultor não encontrado.';
  end if;
  if v_af.status <> 'active' then
    raise exception 'Só é possível atribuir a um consultor ativo.';
  end if;
  select p.id, p.owner_id into v_loja from public.pizzerias p where p.id = p_establishment_id;
  if not found then
    raise exception 'Estabelecimento não encontrado.';
  end if;
  if public.afiliado_eh_autoindicacao(v_af.id, p_establishment_id) then
    raise exception 'O dono desta loja é o próprio consultor: autoindicação não é permitida.';
  end if;
  if exists (select 1 from public.affiliate_referrals where establishment_id = p_establishment_id) then
    raise exception 'Esta loja já tem consultor. Para mudar, use "Trocar consultor" na lista de indicações.';
  end if;

  insert into public.affiliate_referrals (
    affiliate_id, customer_user_id, establishment_id, referral_code, referred_at, converted_at
  ) values (
    v_af.id, v_loja.owner_id, p_establishment_id, v_af.referral_code, now(), now()
  )
  returning id into v_id;

  insert into public.affiliate_events (affiliate_id, admin_id, event_type, metadata)
  values (v_af.id, auth.uid(), 'REFERRAL_ASSIGNED_MANUALLY',
          jsonb_build_object('referral_id', v_id, 'establishment_id', p_establishment_id,
                             'reason', v_motivo));
  return v_id;
end;
$$;
