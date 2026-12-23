-- Prova as regras do teste de 48 horas num banco de TESTE com as migrações
-- aplicadas. Tudo roda numa transação que é DESFEITA no fim.
--   psql <banco> -v ON_ERROR_STOP=1 -f scripts/testes-teste-gratis/validar.sql
--
-- O "relógio simulado": dentro da transação now() fica parado, e o que anda é
-- a data de término da loja (falta 47h, falta 1 segundo, falta zero).
\set QUIET on
BEGIN;

CREATE FUNCTION pg_temp.confere(p_ok BOOLEAN, p_nome TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF p_ok IS NOT TRUE THEN RAISE EXCEPTION 'FALHOU: %', p_nome; END IF;
  RAISE NOTICE 'ok  %', p_nome;
END $$;

CREATE FUNCTION pg_temp.recusa(p_sql TEXT, p_estado TEXT, p_nome TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v_estado TEXT := 'nenhum';
BEGIN
  BEGIN EXECUTE p_sql; EXCEPTION WHEN OTHERS THEN v_estado := SQLSTATE; END;
  PERFORM pg_temp.confere(v_estado = p_estado, p_nome || ' [' || v_estado || ']');
END $$;

CREATE FUNCTION pg_temp.loja(p_n INT, p_plano TEXT, p_fone TEXT) RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE v_dono UUID := gen_random_uuid(); v_loja UUID; v_sub UUID;
BEGIN
  INSERT INTO auth.users (id, email) VALUES (v_dono, 'dono' || p_n || '@teste.local');
  INSERT INTO public.pizzerias (name, slug, owner_id, api_key, plan_type, billing_model, subscription_status, phone)
  VALUES ('Loja ' || p_n, 'loja-48h-' || p_n, v_dono, 'fc_48h_' || p_n,
    CASE WHEN p_plano = 'cents' THEN 'cents' ELSE 'premium' END,
    CASE WHEN p_plano = 'cents' THEN 'per_order' ELSE 'fixed' END, 'pending_activation', p_fone)
  RETURNING id INTO v_loja;
  INSERT INTO public.subscriptions (company_id, plan_id, plan_price_version_id, status, billing_model)
  SELECT v_loja, p.id, v.id, 'pending_activation', p.billing_model
  FROM public.plans p JOIN public.plan_price_versions v ON v.plan_id = p.id AND v.is_active
  WHERE p.code = p_plano RETURNING id INTO v_sub;
  RETURN v_sub;
END $$;

CREATE FUNCTION pg_temp.pedido(p_sub UUID) RETURNS TEXT LANGUAGE sql AS $$
  SELECT format('INSERT INTO public.orders (tenant_id, customer_name, customer_phone, items, total) VALUES (%L, ''Cliente'', ''11900000000'', ''[]'', 10)',
    (SELECT company_id FROM public.subscriptions WHERE id = p_sub))
$$;
CREATE FUNCTION pg_temp.produto(p_sub UUID) RETURNS TEXT LANGUAGE sql AS $$
  SELECT format('INSERT INTO public.menu_products (pizzeria_id, name, price) VALUES (%L, ''Pizza'', 10)',
    (SELECT company_id FROM public.subscriptions WHERE id = p_sub))
$$;

DO $$
DECLARE
  a UUID; b UUID; c UUID; d UUID; v JSONB; s public.subscriptions; n INT; t TIMESTAMPTZ; adm UUID := gen_random_uuid();
  v_pedido UUID;
BEGIN
  ---------------------------------------------------------------- concessão
  a := pg_temp.loja(1, 'premium', '11999990001');
  v := public.start_free_trial(a, 'Dono1@teste.local', '11222333000181', 30);
  SELECT * INTO s FROM public.subscriptions WHERE id = a;
  PERFORM pg_temp.confere((v->>'granted')::bool, 'cadastro novo ganha o teste');
  PERFORM pg_temp.confere(s.trial_ends_at - s.trial_started_at = INTERVAL '48 hours', 'exatamente 48 horas, mesmo pedindo 30 dias');
  PERFORM pg_temp.confere(s.trial_requires_plan, 'teste novo exige plano no fim');
  PERFORM pg_temp.confere((SELECT cycle_end FROM public.billing_cycles WHERE id = s.current_cycle_id) = s.trial_ends_at - INTERVAL '1 microsecond', 'ciclo gratuito termina junto');
  v := public.start_free_trial(a, 'dono1@teste.local', NULL, NULL);
  PERFORM pg_temp.confere((v->>'already_granted')::bool AND (v->>'trial_ends_at')::timestamptz = s.trial_ends_at, 'reenvio do cadastro não reinicia o prazo');
  SELECT count(*) INTO n FROM public.trial_messages WHERE subscription_id = a;
  PERFORM pg_temp.confere(n = 6, 'seis lembretes agendados, um de cada');

  ---------------------------------------------------------------- repetição
  b := pg_temp.loja(2, 'cents', '11999990002');
  PERFORM pg_temp.confere(public.start_free_trial(b, 'dono1+outra@teste.local') ->> 'reason' = 'trial_already_used', 'e-mail com +apelido não ganha de novo');
  PERFORM pg_temp.confere(public.start_free_trial(b, 'x@teste.local', '11.222.333/0001-81') ->> 'reason' = 'trial_already_used', 'mesmo documento não ganha de novo');
  UPDATE public.pizzerias SET phone = '(11) 99999-0001' WHERE id = (SELECT company_id FROM public.subscriptions WHERE id = b);
  PERFORM pg_temp.confere(public.start_free_trial(b, 'x@teste.local') ->> 'reason' = 'trial_already_used', 'mesmo telefone não ganha de novo');
  PERFORM pg_temp.confere(public.require_plan_without_trial(b), 'cadastro sem direito a teste aguarda plano');
  PERFORM pg_temp.recusa(pg_temp.pedido(b), 'PT403', 'sem teste e sem plano não recebe pedido');

  ---------------------------------------------------------------- relógio
  EXECUTE pg_temp.pedido(a);
  EXECUTE pg_temp.produto(a);
  UPDATE public.subscriptions SET trial_ends_at = now() + INTERVAL '47 hours' WHERE id = a; EXECUTE pg_temp.pedido(a);
  UPDATE public.subscriptions SET trial_ends_at = now() + INTERVAL '24 hours' WHERE id = a; EXECUTE pg_temp.pedido(a);
  UPDATE public.subscriptions SET trial_ends_at = now() + INTERVAL '1 second' WHERE id = a; EXECUTE pg_temp.pedido(a);
  PERFORM pg_temp.confere(public.expire_due_trials() = 0, 'com 1h, 24h e 47h59m59s o acesso segue normal');
  UPDATE public.subscriptions SET trial_ends_at = now() WHERE id = a;
  PERFORM pg_temp.recusa(pg_temp.pedido(a), 'PT403', 'às 48h o pedido novo é recusado, mesmo sem o despertador ter rodado');
  PERFORM pg_temp.recusa(pg_temp.produto(a), 'PT403', 'às 48h o produto novo é recusado');

  ---------------------------------------------------------------- expiração
  PERFORM pg_temp.confere(public.expire_due_trials() = 1 AND public.expire_due_trials() = 0, 'despertador encerra uma vez só');
  SELECT * INTO s FROM public.subscriptions WHERE id = a;
  PERFORM pg_temp.confere(s.status = 'expired', 'assinatura marcada como expirada');
  PERFORM pg_temp.confere((SELECT count(*) FROM public.orders WHERE tenant_id = s.company_id) = 4
    AND (SELECT count(*) FROM public.menu_products WHERE pizzeria_id = s.company_id) = 1, 'pedidos e produtos preservados');
  SELECT id INTO v_pedido FROM public.orders WHERE tenant_id = s.company_id LIMIT 1;
  UPDATE public.orders SET customer_name = 'Finalizado' WHERE id = v_pedido;
  PERFORM pg_temp.confere(FOUND, 'pedido em andamento ainda pode ser atualizado');
  PERFORM pg_temp.recusa(format('INSERT INTO public.pizzerias (name, slug, owner_id, api_key) VALUES (''X'', ''x-48h'', %L, ''fc_x'')',
    (SELECT owner_id FROM public.pizzerias WHERE id = s.company_id)), 'PT403', 'dono parado não abre segunda loja');
  PERFORM pg_temp.confere(NOT EXISTS (SELECT 1 FROM public.invoices WHERE subscription_id = a), 'nenhuma cobrança criada');

  ---------------------------------------------------------------- contratação
  v := public.contract_cents_plan(s.company_id, NULL, 'cents_v2');
  PERFORM pg_temp.confere(v->>'status' = 'active', 'CENTS depois do fim reativa na hora');
  EXECUTE pg_temp.pedido(a); EXECUTE pg_temp.produto(a);
  PERFORM pg_temp.confere((SELECT count(*) FROM public.billing_cycles WHERE subscription_id = a AND status = 'open' AND cycle_type = 'usage') = 1, 'um ciclo de uso aberto');
  PERFORM pg_temp.confere((public.contract_cents_plan(s.company_id, NULL, 'cents_v2')->>'already')::bool, 'clique duplo não contrata duas vezes');
  PERFORM pg_temp.confere(NOT EXISTS (SELECT 1 FROM public.trial_messages WHERE subscription_id = a AND status = 'pending'), 'lembretes cancelados ao contratar');
  PERFORM pg_temp.confere(NOT public.expire_trial(a), 'quem contratou não é mais encerrado');

  c := pg_temp.loja(3, 'premium', '11999990003');
  PERFORM public.start_free_trial(c, 'dono3@teste.local');
  SELECT * INTO s FROM public.subscriptions WHERE id = c;
  v := public.contract_cents_plan(s.company_id, NULL, 'cents_v2');
  PERFORM pg_temp.confere(v->>'status' = 'free_trial' AND (v->>'counting_starts_at')::timestamptz = s.trial_ends_at, 'CENTS durante o teste mantém as horas grátis');
  UPDATE public.subscriptions SET trial_ends_at = now() - INTERVAL '1 minute' WHERE id = c;
  PERFORM pg_temp.confere(public.expire_due_trials() = 0, 'contratado durante o teste não expira');
  EXECUTE pg_temp.pedido(c);
  PERFORM pg_temp.confere(TRUE, 'e segue recebendo pedidos');

  ---------------------------------------------------------------- teste antigo
  d := pg_temp.loja(4, 'cents', '11999990004');
  SELECT * INTO s FROM public.subscriptions WHERE id = d;
  UPDATE public.subscriptions SET status = 'free_trial', trial_started_at = now() - INTERVAL '20 days',
    trial_ends_at = now() + INTERVAL '10 days' WHERE id = d;
  PERFORM pg_temp.confere(public.expire_due_trials() = 0, 'teste antigo de 30 dias preservado');
  EXECUTE pg_temp.pedido(d);
  UPDATE public.subscriptions SET trial_ends_at = now() - INTERVAL '1 hour' WHERE id = d;
  EXECUTE pg_temp.pedido(d);
  PERFORM pg_temp.confere(public.expire_due_trials() = 0, 'teste antigo vencido segue a regra antiga, sem bloqueio');
  UPDATE public.subscriptions SET status = 'active', trial_requires_plan = TRUE, trial_ends_at = now() - INTERVAL '1 day' WHERE id = d;
  EXECUTE pg_temp.pedido(d);
  PERFORM pg_temp.confere(public.expire_due_trials() = 0, 'assinante ativo nunca é bloqueado pelo teste');

  ---------------------------------------------------------------- administração
  PERFORM pg_temp.recusa(format('SELECT public.admin_set_trial_end(%L, now() + INTERVAL ''1 day'', ''teste'')', b), '42501', 'quem não é admin não prorroga');
  INSERT INTO auth.users (id, email) VALUES (adm, 'admin48@teste.local');
  INSERT INTO public.user_roles (user_id, role) VALUES (adm, 'super_admin');
  PERFORM set_config('request.jwt.claim.sub', adm::text, true);
  PERFORM pg_temp.recusa(format('SELECT public.admin_set_trial_end(%L, now() + INTERVAL ''1 day'', '''')', b), '22023', 'motivo é obrigatório');
  t := now() + INTERVAL '24 hours';
  PERFORM public.admin_set_trial_end(b, t, 'cliente pediu mais tempo');
  EXECUTE pg_temp.pedido(b);
  SELECT * INTO s FROM public.subscriptions WHERE id = b;
  PERFORM pg_temp.confere(s.status = 'free_trial' AND s.trial_ends_at = t, 'prorrogação reabre a loja parada');
  PERFORM pg_temp.confere((SELECT performed_by = adm AND reason = 'cliente pediu mais tempo' AND metadata ? 'old_trial_ends_at' AND metadata ? 'new_trial_ends_at'
    FROM public.subscription_events WHERE subscription_id = b AND event_type = 'free_trial_extended'), 'auditoria com autor, motivo, antes e depois');
  PERFORM public.admin_set_trial_end(b, now() + INTERVAL '30 days', 'parceiro', TRUE);
  PERFORM pg_temp.confere((SELECT trial_courtesy FROM public.subscriptions WHERE id = b), 'cortesia registrada');
  PERFORM public.admin_set_trial_end(b, NULL, 'encerrar teste');
  PERFORM pg_temp.recusa(pg_temp.pedido(b), 'PT403', 'encerrar pelo admin para a loja');
  PERFORM pg_temp.recusa(format('SELECT public.admin_set_trial_end(%L, now() + INTERVAL ''1 day'', ''teste'')', d), '22023', 'admin não mexe em assinante ativo por aqui');

  PERFORM public.admin_update_trial_settings('testar 72h', 72, NULL);
  PERFORM pg_temp.confere(public.trial_default_hours() = 72 AND (SELECT count(*) FROM public.trial_settings_audit) = 1, 'duração padrão muda com auditoria');
  PERFORM pg_temp.confere((SELECT duration_hours FROM public.trial_grants WHERE subscription_id = a) = 48, 'teste já concedido não muda');
  PERFORM pg_temp.confere(jsonb_array_length(public.admin_trial_overview()) >= 4, 'painel de testes lista as lojas');

  ---------------------------------------------------------------- lembretes
  a := pg_temp.loja(5, 'cents', '11999990005');
  PERFORM public.start_free_trial(a, 'dono5@teste.local');
  UPDATE public.subscriptions SET timezone = 'UTC' WHERE id = a;
  -- Fuso em que agora é meio-dia: o teste não depende da hora em que roda.
  UPDATE public.subscriptions SET timezone = CASE
      WHEN extract(hour FROM now() AT TIME ZONE 'UTC') BETWEEN 8 AND 20 THEN 'UTC' ELSE 'Asia/Tokyo' END WHERE id = a;
  SELECT count(*) INTO n FROM public.claim_trial_messages(50) q JOIN public.trial_messages m ON m.id = q.id WHERE m.subscription_id = a;
  PERFORM pg_temp.confere(n = 0, 'lembretes desligados não saem');
  PERFORM public.admin_update_trial_settings('ligar no teste', NULL, TRUE);
  SELECT count(*) INTO n FROM public.claim_trial_messages(50) q JOIN public.trial_messages m ON m.id = q.id WHERE m.subscription_id = a;
  PERFORM pg_temp.confere(n = 1, 'ligados, sai só o da vez');
  SELECT count(*) INTO n FROM public.claim_trial_messages(50);
  PERFORM pg_temp.confere(n = 0, 'nunca sai repetido');
  UPDATE public.trial_messages SET scheduled_at = now() WHERE subscription_id = a AND moment = 'help_products';
  EXECUTE pg_temp.produto(a);
  SELECT count(*) INTO n FROM public.claim_trial_messages(50);
  PERFORM pg_temp.confere(n = 0 AND (SELECT status_reason FROM public.trial_messages WHERE subscription_id = a AND moment = 'help_products') = 'ja_tem_produtos', 'quem já cadastrou produto não recebe a ajuda');
END $$;

------------------------------------------------------------------- permissões
SELECT pg_temp.confere(NOT has_function_privilege('authenticated', f, 'EXECUTE') AND NOT has_function_privilege('anon', f, 'EXECUTE'), 'navegador não chama ' || f)
FROM unnest(ARRAY['public.start_free_trial(uuid,text,text,integer)', 'public.expire_due_trials()',
  'public.contract_cents_plan(uuid,uuid,text)', 'public.claim_trial_messages(integer)', 'public.open_trial_cycle(uuid,timestamptz,timestamptz)']) f \g /dev/null

-- O dono logado não altera o próprio prazo, nem vê a loja do vizinho.
DO $$
DECLARE v_sub UUID; v_dono UUID; n INT;
BEGIN
  SELECT s.id, p.owner_id INTO v_sub, v_dono FROM public.subscriptions s JOIN public.pizzerias p ON p.id = s.company_id WHERE p.slug = 'loja-48h-5';
  PERFORM set_config('request.jwt.claim.sub', v_dono::text, true);
  SET LOCAL ROLE authenticated;
  UPDATE public.subscriptions SET trial_ends_at = now() + INTERVAL '1 year' WHERE id = v_sub;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM pg_temp.confere(n = 0, 'dono não consegue mudar a própria data');
  SELECT count(*) INTO n FROM public.subscriptions;
  PERFORM pg_temp.confere(n = 1, 'dono só enxerga a própria assinatura');
  RESET ROLE;
END $$;
ROLLBACK;
\echo TODAS AS PROVAS PASSARAM
