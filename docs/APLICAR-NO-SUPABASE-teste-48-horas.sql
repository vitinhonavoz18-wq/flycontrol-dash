-- ============================================================================
-- FLYDELIVERY — TESTE GRÁTIS DE 48 HORAS
-- SQL completo para colar no Supabase (SQL Editor)
--
-- COMO USAR
--   1. Abra o projeto do painel no Supabase
--   2. Menu da esquerda -> SQL Editor -> New query
--   3. Cole TUDO que está neste arquivo, de uma vez só, e clique em RUN
--   4. A última linha do resultado deve mostrar: horas = 48
--
-- É seguro rodar duas vezes. Se algo falhar no meio, nada fica pela metade.
-- Este arquivo é cópia fiel de supabase/migrations/20261224120000_*.sql.
-- ============================================================================
BEGIN;

-- ============================================================================
-- PERÍODO GRÁTIS DE 48 HORAS
-- ============================================================================
--
-- O QUE MUDA
--   * Loja NOVA ganha 48 horas (e não mais 30 dias). A duração mora numa linha
--     só, `trial_settings`, e pode ser trocada pelo painel do administrador.
--   * No fim das 48 horas, sem plano escolhido, a loja PARA de receber pedido
--     novo. Nada é apagado e nada é cobrado sem o cliente autorizar.
--
-- O QUE NÃO MUDA
--   * Quem já ganhou 30 dias continua com os 30 dias, e com a mesma regra de
--     virada de antes. O que separa os dois grupos é a coluna
--     `subscriptions.trial_requires_plan`: nasce FALSE para todo mundo que já
--     existe e só é ligada em teste concedido daqui para a frente.
--   * Assinante ativo, cortesia e histórico financeiro: nenhuma linha é tocada.
--
-- SÓ ACRESCENTA. Nenhuma coluna ou tabela é removida.
-- Para desfazer: docs/REVERTER-NO-SUPABASE-teste-48-horas.sql
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. A configuração única
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.trial_settings (
  id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  default_trial_hours INTEGER NOT NULL DEFAULT 48
    CHECK (default_trial_hours BETWEEN 1 AND 2160),
  -- Os lembretes nascem DESLIGADOS: ligar é decisão do dono da plataforma.
  messages_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL
);
INSERT INTO public.trial_settings (id) VALUES (TRUE) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.trial_settings_audit (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  field TEXT NOT NULL,
  old_value TEXT,
  new_value TEXT,
  reason TEXT NOT NULL,
  performed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.trial_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trial_settings_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.trial_settings, public.trial_settings_audit FROM anon, authenticated;
GRANT SELECT ON public.trial_settings, public.trial_settings_audit TO authenticated;
GRANT ALL ON public.trial_settings, public.trial_settings_audit TO service_role;

DROP POLICY IF EXISTS trial_settings_admin_read ON public.trial_settings;
CREATE POLICY trial_settings_admin_read ON public.trial_settings
  FOR SELECT TO authenticated USING (public.is_admin());
DROP POLICY IF EXISTS trial_settings_audit_admin_read ON public.trial_settings_audit;
CREATE POLICY trial_settings_audit_admin_read ON public.trial_settings_audit
  FOR SELECT TO authenticated USING (public.is_admin());

-- A duração é informação comercial pública (aparece no site).
CREATE OR REPLACE FUNCTION public.trial_default_hours()
RETURNS INTEGER LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT default_trial_hours FROM public.trial_settings WHERE id), 48);
$$;
REVOKE ALL ON FUNCTION public.trial_default_hours() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.trial_default_hours() TO anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Colunas novas
-- ---------------------------------------------------------------------------
ALTER TABLE public.subscriptions
  ADD COLUMN IF NOT EXISTS trial_requires_plan BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS trial_courtesy BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS trial_messages_opt_out BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS trial_menu_paused_at TIMESTAMPTZ,
  -- Quando o dono copiou ou compartilhou o link do cardápio (passo do checklist).
  ADD COLUMN IF NOT EXISTS menu_link_shared_at TIMESTAMPTZ;

COMMENT ON COLUMN public.subscriptions.trial_requires_plan IS
  'TRUE = teste novo: ao acabar, a loja pausa até o cliente escolher um plano. FALSE = regra antiga (30 dias).';
COMMENT ON COLUMN public.subscriptions.trial_menu_paused_at IS
  'Quando o cardápio público foi avisado de que a loja pausou. NULL = nada a devolver.';

CREATE INDEX IF NOT EXISTS subscriptions_trial_due_idx
  ON public.subscriptions (trial_ends_at)
  WHERE trial_requires_plan AND status = 'free_trial';

ALTER TABLE public.trial_grants
  ADD COLUMN IF NOT EXISTS duration_hours INTEGER,
  ADD COLUMN IF NOT EXISTS phone_digits TEXT;

COMMENT ON COLUMN public.trial_grants.duration_hours IS
  'Horas concedidas. NULL = concessão antiga, de 30 dias.';

CREATE UNIQUE INDEX IF NOT EXISTS trial_grants_phone_uq
  ON public.trial_grants (phone_digits) WHERE phone_digits IS NOT NULL;

-- Se o painel novo foi ao ar antes desta migração, ele já concedeu testes de 2
-- dias prometendo que nada seria cobrado sem escolha. Eles entram na regra nova.
-- O teste antigo sempre teve 30 dias, então nenhum deles cabe neste filtro, e
-- quem já passou por aqui tem `duration_hours` preenchido.
WITH adotados AS (
  UPDATE public.trial_grants
     SET duration_hours = round(extract(epoch FROM trial_ends_at - trial_started_at) / 3600)::INTEGER
   WHERE duration_hours IS NULL
     AND trial_ends_at - trial_started_at <= interval '3 days'
  RETURNING subscription_id
)
UPDATE public.subscriptions s
   SET trial_requires_plan = TRUE
  FROM adotados a
 WHERE s.id = a.subscription_id AND s.status = 'free_trial';

-- ---------------------------------------------------------------------------
-- 3. A pergunta central: esta loja está parada por falta de plano?
-- ---------------------------------------------------------------------------
-- Olha a DATA, e não só o status: se o despertador atrasar, a porta fecha do
-- mesmo jeito, na hora certa.
CREATE OR REPLACE FUNCTION public.store_trial_blocked(p_company_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.subscriptions s
    WHERE s.company_id = p_company_id
      AND s.trial_requires_plan
      AND s.status IN ('free_trial', 'expired')
      AND s.trial_ends_at <= now()
  ) AND NOT EXISTS (
    SELECT 1 FROM public.subscriptions s
    WHERE s.company_id = p_company_id AND s.status IN ('active', 'past_due')
  );
$$;
REVOKE ALL ON FUNCTION public.store_trial_blocked(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.store_trial_blocked(UUID) TO service_role;

-- Trava de criação. Só em INSERT: pedido em andamento continua podendo ser
-- atualizado e finalizado, e nada do que existe é tocado.
CREATE OR REPLACE FUNCTION public.trg_trial_blocks_insert()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_company UUID := nullif(to_jsonb(NEW) ->> TG_ARGV[0], '')::UUID;
BEGIN
  IF v_company IS NOT NULL AND public.store_trial_blocked(v_company) THEN
    -- Texto neutro de propósito: pode chegar ao consumidor final.
    RAISE EXCEPTION 'Este estabelecimento está temporariamente indisponível para novas operações.'
      USING ERRCODE = 'PT403', HINT = 'store_unavailable';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.trg_trial_blocks_insert() FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('orders', 'tenant_id'), ('table_sessions', 'restaurant_id'),
    ('menu_products', 'pizzeria_id'), ('menu_categories', 'pizzeria_id'),
    ('menu_extras', 'pizzeria_id'), ('combos', 'pizzeria_id'),
    ('marketing_campaigns', 'tenant_id'), ('pos_sales', 'pizzeria_id'),
    ('inventory_products', 'pizzeria_id')
  ) AS t(tabela, coluna)
  LOOP
    -- Instalação sem algum desses módulos não pode derrubar a migração.
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = r.tabela AND column_name = r.coluna
    ) THEN
      EXECUTE format('DROP TRIGGER IF EXISTS trial_blocks_insert ON public.%I', r.tabela);
      EXECUTE format(
        'CREATE TRIGGER trial_blocks_insert BEFORE INSERT ON public.%I
           FOR EACH ROW EXECUTE FUNCTION public.trg_trial_blocks_insert(%L)',
        r.tabela, r.coluna);
    END IF;
  END LOOP;
END $$;

-- Dono com loja parada não abre outra loja pela porta dos fundos.
CREATE OR REPLACE FUNCTION public.trg_trial_blocks_second_store()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.owner_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.pizzerias p
    WHERE p.owner_id = NEW.owner_id AND public.store_trial_blocked(p.id)
  ) AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Ative o plano da sua loja atual antes de criar outra.'
      USING ERRCODE = 'PT403';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.trg_trial_blocks_second_store() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trial_blocks_second_store ON public.pizzerias;
CREATE TRIGGER trial_blocks_second_store BEFORE INSERT ON public.pizzerias
  FOR EACH ROW EXECUTE FUNCTION public.trg_trial_blocks_second_store();

-- ---------------------------------------------------------------------------
-- 4. Mensagens da jornada (fila; o n8n retira, ver docs/TESTE-GRATIS-48H.md)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.trial_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subscription_id UUID NOT NULL REFERENCES public.subscriptions(id) ON DELETE CASCADE,
  company_id UUID NOT NULL REFERENCES public.pizzerias(id) ON DELETE CASCADE,
  moment TEXT NOT NULL CHECK (moment IN
    ('welcome', 'help_products', 'last_24h', 'last_6h', 'expired', 'followup')),
  scheduled_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN
    ('pending', 'claimed', 'sent', 'failed', 'canceled', 'skipped')),
  status_reason TEXT,
  claimed_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Um lembrete de cada tipo por loja. É o que impede mensagem repetida.
  UNIQUE (subscription_id, moment)
);
CREATE INDEX IF NOT EXISTS trial_messages_due_idx
  ON public.trial_messages (scheduled_at) WHERE status = 'pending';
ALTER TABLE public.trial_messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.trial_messages FROM anon, authenticated;
GRANT SELECT ON public.trial_messages TO authenticated;
GRANT ALL ON public.trial_messages TO service_role;
DROP POLICY IF EXISTS trial_messages_admin_read ON public.trial_messages;
CREATE POLICY trial_messages_admin_read ON public.trial_messages
  FOR SELECT TO authenticated USING (public.is_admin());

-- Agenda (ou reagenda) os lembretes. Os que já saíram não voltam.
CREATE OR REPLACE FUNCTION public.schedule_trial_messages(p_subscription_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_sub public.subscriptions%ROWTYPE;
BEGIN
  SELECT * INTO v_sub FROM public.subscriptions WHERE id = p_subscription_id;
  IF NOT FOUND OR v_sub.trial_started_at IS NULL OR v_sub.trial_ends_at IS NULL THEN RETURN; END IF;

  INSERT INTO public.trial_messages (subscription_id, company_id, moment, scheduled_at)
  SELECT v_sub.id, v_sub.company_id, m.moment, m.quando
  FROM (VALUES
    ('welcome', v_sub.trial_started_at),
    ('help_products', v_sub.trial_started_at + INTERVAL '6 hours'),
    ('last_24h', v_sub.trial_ends_at - INTERVAL '24 hours'),
    ('last_6h', v_sub.trial_ends_at - INTERVAL '6 hours'),
    ('expired', v_sub.trial_ends_at),
    ('followup', v_sub.trial_ends_at + INTERVAL '24 hours')
  ) AS m(moment, quando)
  WHERE m.moment IN ('welcome', 'expired', 'followup')
     OR (m.quando > v_sub.trial_started_at AND m.quando < v_sub.trial_ends_at)
  ON CONFLICT (subscription_id, moment) DO UPDATE
    SET scheduled_at = EXCLUDED.scheduled_at, status = 'pending', status_reason = NULL
    WHERE trial_messages.status IN ('pending', 'skipped');
END;
$$;

CREATE OR REPLACE FUNCTION public.cancel_trial_messages(p_subscription_id UUID, p_reason TEXT)
RETURNS VOID LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE public.trial_messages
  SET status = 'canceled', status_reason = p_reason, finished_at = now()
  WHERE subscription_id = p_subscription_id AND status = 'pending';
$$;

-- Contratou (por qualquer caminho): os lembretes pendentes morrem na hora.
CREATE OR REPLACE FUNCTION public.trg_trial_messages_on_subscription()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.trial_started_at IS NOT NULL AND (
       (NEW.status NOT IN ('free_trial', 'expired') AND NEW.status IS DISTINCT FROM OLD.status)
    OR (OLD.trial_requires_plan AND NOT NEW.trial_requires_plan)
  ) THEN
    PERFORM public.cancel_trial_messages(NEW.id, 'plano_contratado');
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trial_messages_on_subscription ON public.subscriptions;
CREATE TRIGGER trial_messages_on_subscription
  AFTER UPDATE OF status, trial_requires_plan ON public.subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.trg_trial_messages_on_subscription();

-- O n8n retira o lote da vez. "No máximo uma vez": mensagem retirada e não
-- confirmada NÃO volta para a fila — melhor faltar um lembrete do que repetir.
CREATE OR REPLACE FUNCTION public.claim_trial_messages(p_limit INTEGER DEFAULT 20)
RETURNS TABLE (id UUID, moment TEXT, store_name TEXT, phone TEXT, trial_hours INTEGER, trial_ends_at TIMESTAMPTZ)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r RECORD;
  v_skip TEXT;
BEGIN
  IF NOT coalesce((SELECT s.messages_enabled FROM public.trial_settings s WHERE s.id), FALSE) THEN
    RETURN;
  END IF;

  FOR r IN
    SELECT m.id, m.moment, m.scheduled_at, s.status AS sub_status, s.trial_ends_at,
           s.trial_started_at, s.trial_messages_opt_out, s.trial_requires_plan, s.trial_courtesy,
           p.name, regexp_replace(coalesce(p.phone, ''), '[^0-9]', '', 'g') AS phone,
           p.id AS company_id
    FROM public.trial_messages m
    JOIN public.subscriptions s ON s.id = m.subscription_id
    JOIN public.pizzerias p ON p.id = m.company_id
    WHERE m.status = 'pending' AND m.scheduled_at <= now()
      -- Horário de gente: das 8h às 21h no fuso da loja.
      AND extract(HOUR FROM now() AT TIME ZONE coalesce(s.timezone, 'America/Sao_Paulo')) BETWEEN 8 AND 20
    ORDER BY m.scheduled_at
    LIMIT least(greatest(p_limit, 1), 100)
    FOR UPDATE OF m SKIP LOCKED
  LOOP
    v_skip := CASE
      WHEN r.trial_messages_opt_out THEN 'cliente_optou_por_nao_receber'
      WHEN NOT r.trial_requires_plan OR r.sub_status NOT IN ('free_trial', 'expired') THEN 'plano_contratado'
      WHEN r.trial_courtesy THEN 'cortesia'
      WHEN length(r.phone) < 10 THEN 'sem_telefone'
      WHEN r.moment IN ('welcome', 'help_products', 'last_24h', 'last_6h') AND r.trial_ends_at <= now() THEN 'passou_da_hora'
      WHEN r.moment IN ('welcome', 'help_products', 'last_24h') AND r.scheduled_at < now() - INTERVAL '14 hours' THEN 'passou_da_hora'
      WHEN r.moment IN ('expired', 'followup') AND r.scheduled_at < now() - INTERVAL '3 days' THEN 'passou_da_hora'
      WHEN r.moment = 'help_products' AND EXISTS (
        SELECT 1 FROM public.menu_products mp WHERE mp.pizzeria_id = r.company_id) THEN 'ja_tem_produtos'
      -- Duas mensagens no mesmo minuto é excesso: fica a mais recente.
      WHEN EXISTS (
        SELECT 1 FROM public.trial_messages o
        JOIN public.trial_messages me ON me.id = r.id
        WHERE o.subscription_id = me.subscription_id AND o.id <> me.id
          AND o.status = 'pending' AND o.scheduled_at <= now()
          AND o.scheduled_at > me.scheduled_at) THEN 'substituida_por_mais_recente'
    END;

    IF v_skip IS NOT NULL THEN
      UPDATE public.trial_messages t
      SET status = CASE WHEN v_skip = 'plano_contratado' THEN 'canceled' ELSE 'skipped' END,
          status_reason = v_skip, finished_at = now()
      WHERE t.id = r.id;
      CONTINUE;
    END IF;

    UPDATE public.trial_messages t SET status = 'claimed', claimed_at = now() WHERE t.id = r.id;
    id := r.id; moment := r.moment; store_name := r.name; phone := r.phone;
    trial_hours := round(extract(EPOCH FROM (r.trial_ends_at - r.trial_started_at)) / 3600);
    trial_ends_at := r.trial_ends_at;
    RETURN NEXT;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.finish_trial_message(p_id UUID, p_ok BOOLEAN, p_reason TEXT DEFAULT NULL)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.trial_messages
  SET status = CASE WHEN p_ok THEN 'sent' ELSE 'failed' END,
      status_reason = left(p_reason, 300), finished_at = now()
  WHERE id = p_id AND status = 'claimed';
  RETURN FOUND;
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. Conceder, encerrar, contratar
-- ---------------------------------------------------------------------------
-- Abre o ciclo gratuito com fim exato (o abridor padrão só conta dias).
CREATE OR REPLACE FUNCTION public.open_trial_cycle(p_subscription_id UUID, p_start TIMESTAMPTZ, p_end TIMESTAMPTZ)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_cycle UUID;
  v_last TIMESTAMPTZ := p_end - INTERVAL '1 microsecond';
BEGIN
  v_cycle := public.open_billing_cycle(
    p_subscription_id := p_subscription_id, p_cycle_start := p_start,
    p_unit_price_cents := 0, p_qualified_from_previous := false,
    p_cycle_type := 'free_trial', p_duration_days := 1);
  UPDATE public.billing_cycles SET cycle_end = v_last, updated_at = now()
  WHERE id = v_cycle AND cycle_type = 'free_trial';
  UPDATE public.subscriptions SET billing_cycle_ends_at = v_last, updated_at = now()
  WHERE id = p_subscription_id;
  RETURN v_cycle;
END;
$$;

-- Mesma assinatura de sempre. `p_duration_days` fica só por compatibilidade e
-- é IGNORADO: quem manda na duração é `trial_settings`.
CREATE OR REPLACE FUNCTION public.start_free_trial(
  p_subscription_id UUID,
  p_owner_email TEXT,
  p_document TEXT DEFAULT NULL,
  p_duration_days INTEGER DEFAULT NULL
)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_sub RECORD;
  v_email TEXT;
  v_document TEXT;
  v_phone TEXT;
  v_owner UUID;
  v_hours INTEGER := public.trial_default_hours();
  v_start TIMESTAMPTZ := now();
  v_end TIMESTAMPTZ;
  v_cycle_id UUID;
  v_previous TIMESTAMPTZ;
BEGIN
  SELECT * INTO v_sub FROM public.subscriptions WHERE id = p_subscription_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('granted', false, 'reason', 'subscription_not_found');
  END IF;

  IF v_sub.status = 'free_trial' AND v_sub.trial_ends_at IS NOT NULL THEN
    RETURN jsonb_build_object('granted', true, 'already_granted', true,
      'trial_started_at', v_sub.trial_started_at, 'trial_ends_at', v_sub.trial_ends_at);
  END IF;

  IF v_sub.status NOT IN ('pending_activation', 'pending_payment') THEN
    RETURN jsonb_build_object('granted', false, 'reason', 'subscription_not_eligible');
  END IF;

  v_email := lower(btrim(coalesce(p_owner_email, '')));
  IF v_email = '' THEN
    RETURN jsonb_build_object('granted', false, 'reason', 'missing_email');
  END IF;
  -- joao+teste2@... é a mesma caixa de joao@...
  v_email := regexp_replace(v_email, '\+[^@]*@', '@');
  v_document := nullif(regexp_replace(coalesce(p_document, ''), '[^0-9]', '', 'g'), '');
  v_end := v_start + make_interval(hours => v_hours);

  SELECT owner_id, regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g')
    INTO v_owner, v_phone
  FROM public.pizzerias WHERE id = v_sub.company_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('granted', false, 'reason', 'company_not_found');
  END IF;
  IF length(v_phone) < 10 THEN v_phone := NULL; END IF;

  -- O índice único decide: loja, e-mail, documento ou telefone já usados.
  BEGIN
    INSERT INTO public.trial_grants (
      company_id, subscription_id, owner_user_id, owner_email_normalized,
      document_digits, phone_digits, trial_started_at, trial_ends_at, duration_hours
    ) VALUES (
      v_sub.company_id, v_sub.id, v_owner, v_email,
      v_document, v_phone, v_start, v_end, v_hours);
  EXCEPTION WHEN unique_violation THEN
    SELECT g.trial_ends_at INTO v_previous FROM public.trial_grants g
    WHERE g.company_id = v_sub.company_id OR g.owner_email_normalized = v_email
       OR g.document_digits = v_document OR g.phone_digits = v_phone
    LIMIT 1;
    RETURN jsonb_build_object('granted', false, 'reason', 'trial_already_used',
      'previous_trial_ends_at', v_previous);
  END;

  UPDATE public.subscriptions
  SET status = 'free_trial', activated_at = coalesce(activated_at, v_start),
      trial_started_at = v_start, trial_ends_at = v_end, trial_requires_plan = TRUE,
      billing_anchor_day = EXTRACT(DAY FROM v_end)::SMALLINT,
      first_charge_at = NULL, updated_at = now()
  WHERE id = p_subscription_id;

  UPDATE public.pizzerias SET subscription_status = 'free_trial' WHERE id = v_sub.company_id;

  v_cycle_id := public.open_trial_cycle(p_subscription_id, v_start, v_end);
  PERFORM public.schedule_trial_messages(p_subscription_id);

  INSERT INTO public.subscription_events (
    subscription_id, company_id, event_type, previous_status, new_status, reason, metadata
  ) VALUES (
    p_subscription_id, v_sub.company_id, 'free_trial_started', v_sub.status, 'free_trial',
    'Periodo gratuito de ' || v_hours || ' horas concedido no cadastro',
    jsonb_build_object('trial_started_at', v_start, 'trial_ends_at', v_end,
      'billing_cycle_id', v_cycle_id, 'duration_hours', v_hours));

  RETURN jsonb_build_object('granted', true, 'already_granted', false,
    'trial_started_at', v_start, 'trial_ends_at', v_end,
    'billing_cycle_id', v_cycle_id, 'duration_hours', v_hours);
END;
$$;

-- Encerra UM teste. Trava a linha: se um pagamento chegou primeiro, o status
-- já é outro e esta função não faz nada.
CREATE OR REPLACE FUNCTION public.expire_trial(
  p_subscription_id UUID, p_performed_by UUID DEFAULT NULL, p_reason TEXT DEFAULT NULL)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_sub public.subscriptions%ROWTYPE;
BEGIN
  SELECT * INTO v_sub FROM public.subscriptions
  WHERE id = p_subscription_id AND status = 'free_trial'
    AND trial_requires_plan AND trial_ends_at <= now()
  FOR UPDATE;
  IF NOT FOUND THEN RETURN FALSE; END IF;

  UPDATE public.billing_cycles
  SET status = 'closed', gross_usage_amount_cents = 0, total_amount_cents = 0,
      closed_at = now(), updated_at = now()
  WHERE subscription_id = v_sub.id AND status = 'open' AND cycle_type = 'free_trial';

  UPDATE public.subscriptions SET status = 'expired', updated_at = now() WHERE id = v_sub.id;
  UPDATE public.pizzerias SET subscription_status = 'suspended' WHERE id = v_sub.company_id;

  INSERT INTO public.subscription_events (
    subscription_id, company_id, event_type, previous_status, new_status, performed_by, reason, metadata
  ) VALUES (v_sub.id, v_sub.company_id, 'free_trial_expired', 'free_trial', 'expired', p_performed_by,
    coalesce(p_reason, 'Período grátis terminou sem plano contratado'),
    jsonb_build_object('trial_ends_at', v_sub.trial_ends_at));
  RETURN TRUE;
END;
$$;

CREATE OR REPLACE FUNCTION public.expire_due_trials()
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_id UUID;
  v_total INTEGER := 0;
BEGIN
  FOR v_id IN
    SELECT id FROM public.subscriptions
    WHERE status = 'free_trial' AND trial_requires_plan AND trial_ends_at <= now()
    ORDER BY trial_ends_at LIMIT 500
  LOOP
    IF public.expire_trial(v_id) THEN v_total := v_total + 1; END IF;
  END LOOP;
  RETURN v_total;
END;
$$;

-- Cadastro sem direito a novo teste: a loja nasce salva, porém parada até
-- escolher um plano. Nada é cobrado por conta própria.
CREATE OR REPLACE FUNCTION public.require_plan_without_trial(p_subscription_id UUID)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_sub public.subscriptions%ROWTYPE;
BEGIN
  SELECT * INTO v_sub FROM public.subscriptions
  WHERE id = p_subscription_id AND status IN ('pending_activation', 'pending_payment') FOR UPDATE;
  IF NOT FOUND THEN RETURN FALSE; END IF;
  UPDATE public.subscriptions
  SET status = 'expired', trial_requires_plan = TRUE, trial_ends_at = now(), updated_at = now()
  WHERE id = v_sub.id;
  UPDATE public.pizzerias SET subscription_status = 'suspended' WHERE id = v_sub.company_id;
  INSERT INTO public.subscription_events (
    subscription_id, company_id, event_type, previous_status, new_status, reason
  ) VALUES (v_sub.id, v_sub.company_id, 'free_trial_denied', v_sub.status, 'expired',
    'Período grátis já utilizado; aguardando a escolha do plano');
  RETURN TRUE;
END;
$$;

-- Contratação do CENTS pelo dono (sem valor de entrada, paga por pedido).
--   * durante o teste: as horas grátis que faltam são preservadas e a
--     contagem começa sozinha no fim delas — agora com autorização;
--   * depois do teste: volta a funcionar na hora.
CREATE OR REPLACE FUNCTION public.contract_cents_plan(
  p_company_id UUID, p_performed_by UUID, p_cents_policy TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_sub public.subscriptions%ROWTYPE;
  v_plan RECORD;
  v_in_trial BOOLEAN;
  v_cycle UUID;
BEGIN
  SELECT * INTO v_sub FROM public.subscriptions
  WHERE company_id = p_company_id ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'reason', 'no_subscription'); END IF;

  SELECT p.id, p.billing_model, v.id AS version_id INTO v_plan
  FROM public.plans p JOIN public.plan_price_versions v ON v.plan_id = p.id AND v.is_active
  WHERE p.code = 'cents' AND p.is_active LIMIT 1;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'reason', 'plan_unavailable'); END IF;

  -- Clique duplo: já contratado, mesma resposta, nada em dobro.
  IF NOT v_sub.trial_requires_plan AND v_sub.plan_id = v_plan.id
     AND v_sub.status IN ('active', 'free_trial') THEN
    RETURN jsonb_build_object('ok', true, 'already', true, 'status', v_sub.status);
  END IF;
  IF NOT v_sub.trial_requires_plan OR v_sub.status NOT IN ('free_trial', 'expired') THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_eligible');
  END IF;

  v_in_trial := v_sub.status = 'free_trial' AND v_sub.trial_ends_at > now();

  IF NOT v_in_trial THEN
    UPDATE public.billing_cycles SET status = 'closed', closed_at = now(), updated_at = now()
    WHERE subscription_id = v_sub.id AND status = 'open' AND cycle_type = 'free_trial';
  END IF;

  UPDATE public.subscriptions
  SET plan_id = v_plan.id, plan_price_version_id = v_plan.version_id,
      billing_model = v_plan.billing_model, trial_requires_plan = FALSE, trial_courtesy = FALSE,
      status = CASE WHEN v_in_trial THEN 'free_trial' ELSE 'active' END,
      activated_at = CASE WHEN v_in_trial THEN activated_at ELSE now() END,
      billing_anchor_day = CASE WHEN v_in_trial THEN billing_anchor_day
                                ELSE EXTRACT(DAY FROM now())::SMALLINT END,
      updated_at = now()
  WHERE id = v_sub.id;

  UPDATE public.pizzerias
  SET plan_type = 'cents', billing_model = 'per_order',
      subscription_status = CASE WHEN v_in_trial THEN 'free_trial' ELSE 'active' END
  WHERE id = p_company_id;

  IF NOT v_in_trial THEN
    v_cycle := public.open_billing_cycle(
      p_subscription_id := v_sub.id, p_cycle_type := 'usage', p_cents_policy := p_cents_policy);
  END IF;

  INSERT INTO public.subscription_events (
    subscription_id, company_id, event_type, previous_status, new_status, performed_by, reason, metadata
  ) VALUES (v_sub.id, p_company_id, 'cents_contracted', v_sub.status,
    CASE WHEN v_in_trial THEN 'free_trial' ELSE 'active' END, p_performed_by,
    'Cliente contratou o plano CENTS pelo painel',
    jsonb_build_object('accepted_terms', true, 'during_trial', v_in_trial,
      'counting_starts_at', CASE WHEN v_in_trial THEN v_sub.trial_ends_at ELSE now() END,
      'opened_cycle_id', v_cycle));

  RETURN jsonb_build_object('ok', true, 'already', false,
    'status', CASE WHEN v_in_trial THEN 'free_trial' ELSE 'active' END,
    'counting_starts_at', CASE WHEN v_in_trial THEN v_sub.trial_ends_at ELSE now() END);
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. Administração (chamada com o login do administrador)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.assert_trial_admin(p_reason TEXT)
RETURNS VOID LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Apenas o administrador da plataforma pode fazer isto.' USING ERRCODE = '42501';
  END IF;
  IF length(btrim(coalesce(p_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'Informe o motivo da alteração.' USING ERRCODE = '22023';
  END IF;
END;
$$;

-- Define a nova data de término. Serve para prorrogar, dar cortesia, encerrar
-- e reabrir um teste já terminado.
CREATE OR REPLACE FUNCTION public.admin_set_trial_end(
  p_subscription_id UUID, p_new_end TIMESTAMPTZ, p_reason TEXT, p_courtesy BOOLEAN DEFAULT FALSE)
RETURNS TIMESTAMPTZ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_sub public.subscriptions%ROWTYPE;
  v_event TEXT;
  v_ending BOOLEAN := p_new_end IS NULL OR p_new_end <= now();
BEGIN
  PERFORM public.assert_trial_admin(p_reason);
  IF p_new_end > now() + INTERVAL '1 year' THEN
    RAISE EXCEPTION 'A data pode ir até no máximo 1 ano à frente.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_sub FROM public.subscriptions WHERE id = p_subscription_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Assinatura não encontrada.' USING ERRCODE = 'P0002'; END IF;
  IF v_sub.status NOT IN ('free_trial', 'expired') OR (v_ending AND v_sub.status <> 'free_trial') THEN
    RAISE EXCEPTION 'Esta loja não está em período de teste (situação atual: %).', v_sub.status
      USING ERRCODE = '22023';
  END IF;

  v_event := CASE WHEN v_ending THEN 'free_trial_ended_by_admin'
                  WHEN p_courtesy THEN 'free_trial_courtesy' ELSE 'free_trial_extended' END;

  INSERT INTO public.subscription_events (
    subscription_id, company_id, event_type, previous_status, new_status, performed_by, reason, metadata
  ) VALUES (v_sub.id, v_sub.company_id, v_event, v_sub.status,
    CASE WHEN v_ending THEN 'expired' ELSE 'free_trial' END, auth.uid(), btrim(p_reason),
    jsonb_build_object('old_trial_ends_at', v_sub.trial_ends_at,
      'new_trial_ends_at', CASE WHEN v_ending THEN now() ELSE p_new_end END));

  IF v_ending THEN
    UPDATE public.subscriptions
    SET trial_ends_at = now(), trial_requires_plan = TRUE, trial_courtesy = FALSE, updated_at = now()
    WHERE id = v_sub.id;
    PERFORM public.expire_trial(v_sub.id, auth.uid(), btrim(p_reason));
    RETURN now();
  END IF;

  UPDATE public.subscriptions
  SET status = 'free_trial', trial_ends_at = p_new_end,
      trial_started_at = coalesce(trial_started_at, now()),
      -- Loja da regra antiga continua na regra antiga ao ser prorrogada.
      trial_requires_plan = v_sub.trial_requires_plan,
      trial_courtesy = p_courtesy,
      billing_anchor_day = EXTRACT(DAY FROM p_new_end)::SMALLINT, updated_at = now()
  WHERE id = v_sub.id;
  UPDATE public.pizzerias SET subscription_status = 'free_trial' WHERE id = v_sub.company_id;

  IF EXISTS (SELECT 1 FROM public.billing_cycles WHERE subscription_id = v_sub.id AND status = 'open') THEN
    UPDATE public.billing_cycles
    SET cycle_end = p_new_end - INTERVAL '1 microsecond', updated_at = now()
    WHERE subscription_id = v_sub.id AND status = 'open' AND cycle_type = 'free_trial';
    UPDATE public.subscriptions SET billing_cycle_ends_at = p_new_end - INTERVAL '1 microsecond'
    WHERE id = v_sub.id;
  ELSE
    PERFORM public.open_trial_cycle(v_sub.id, now(), p_new_end);
  END IF;

  IF p_courtesy THEN
    PERFORM public.cancel_trial_messages(v_sub.id, 'cortesia');
  ELSIF v_sub.trial_requires_plan THEN
    PERFORM public.schedule_trial_messages(v_sub.id);
  END IF;
  RETURN p_new_end;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_update_trial_settings(
  p_reason TEXT, p_hours INTEGER DEFAULT NULL, p_messages_enabled BOOLEAN DEFAULT NULL)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_old public.trial_settings%ROWTYPE;
BEGIN
  PERFORM public.assert_trial_admin(p_reason);
  IF p_hours IS NOT NULL AND p_hours NOT BETWEEN 1 AND 2160 THEN
    RAISE EXCEPTION 'A duração deve ficar entre 1 hora e 90 dias.' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_old FROM public.trial_settings WHERE id FOR UPDATE;
  UPDATE public.trial_settings
  SET default_trial_hours = coalesce(p_hours, default_trial_hours),
      messages_enabled = coalesce(p_messages_enabled, messages_enabled),
      updated_at = now(), updated_by = auth.uid()
  WHERE id;
  INSERT INTO public.trial_settings_audit (field, old_value, new_value, reason, performed_by)
  SELECT f.campo, f.antes, f.depois, btrim(p_reason), auth.uid()
  FROM (VALUES
    ('default_trial_hours', v_old.default_trial_hours::TEXT, p_hours::TEXT),
    ('messages_enabled', v_old.messages_enabled::TEXT, p_messages_enabled::TEXT)
  ) AS f(campo, antes, depois)
  WHERE f.depois IS NOT NULL AND f.depois IS DISTINCT FROM f.antes;
END;
$$;

-- Retrato real de cada loja que passou por teste. Uma consulta só, com as
-- contagens feitas em conjunto (nada de uma consulta por loja).
CREATE OR REPLACE FUNCTION public.admin_trial_overview(p_from TIMESTAMPTZ DEFAULT NULL, p_to TIMESTAMPTZ DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Apenas o administrador da plataforma pode fazer isto.' USING ERRCODE = '42501';
  END IF;

  RETURN coalesce((
    WITH base AS (
      SELECT s.*, g.duration_hours, p.name, p.business_type, p.phone, p.owner_id, p.address,
             p.logo_url, p.opening_hours, p.payment_methods, p.delivery_enabled, p.pickup_enabled,
             p.table_enabled, p.primary_color, p.secondary_color, p.selected_template,
             p.hero_image_url, p.hero_video_url, p.slug, p.api_key, p.sync_endpoint,
             p.public_url, p.provision_status, p.created_at AS signup_at,
             pl.code AS plan_code
      FROM public.subscriptions s
      JOIN public.pizzerias p ON p.id = s.company_id
      JOIN public.plans pl ON pl.id = s.plan_id
      LEFT JOIN public.trial_grants g ON g.subscription_id = s.id
      WHERE (s.trial_started_at IS NOT NULL OR s.trial_requires_plan
             OR s.status IN ('pending_activation', 'pending_payment'))
        AND (p_from IS NULL OR p.created_at >= p_from)
        AND (p_to IS NULL OR p.created_at < p_to)
      ORDER BY p.created_at DESC LIMIT 2000
    ),
    produtos AS (
      SELECT pizzeria_id, count(*) AS n FROM public.menu_products
      WHERE pizzeria_id IN (SELECT company_id FROM base) GROUP BY 1
    ),
    pedidos AS (
      SELECT tenant_id, count(*) AS n, min(created_at) AS primeiro FROM public.orders
      WHERE tenant_id IN (SELECT company_id FROM base) GROUP BY 1
    ),
    -- Contratou = pediu um plano no painel, ou pagou fatura de valor real.
    contratos AS (
      SELECT subscription_id, min(quando) AS quando FROM (
        SELECT subscription_id, created_at AS quando FROM public.subscription_events
        WHERE event_type IN ('premium_purchased', 'cents_contracted', 'checkout_return_activated')
          AND subscription_id IN (SELECT id FROM base)
        UNION ALL
        SELECT subscription_id, paid_at FROM public.invoices
        WHERE status = 'paid' AND total_cents > 0 AND paid_at IS NOT NULL
          AND subscription_id IN (SELECT id FROM base)
      ) x GROUP BY 1
    )
    SELECT jsonb_agg(jsonb_build_object(
      'subscription_id', b.id, 'company_id', b.company_id, 'name', b.name,
      'business_type', b.business_type, 'phone', b.phone, 'plan_code', b.plan_code,
      'status', b.status, 'signup_at', b.signup_at,
      'trial_started_at', b.trial_started_at, 'trial_ends_at', b.trial_ends_at,
      'requires_plan', b.trial_requires_plan, 'courtesy', b.trial_courtesy,
      'duration_hours', b.duration_hours,
      'last_access_at', u.last_sign_in_at,
      'contracted_at', c.quando,
      'products', coalesce(pr.n, 0), 'orders', coalesce(pe.n, 0), 'first_order_at', pe.primeiro,
      'signals', jsonb_build_object(
        'address', b.address, 'phone', b.phone, 'name', b.name,
        'logo_url', b.logo_url, 'opening_hours', b.opening_hours,
        'payment_methods', to_jsonb(b.payment_methods),
        'delivery_enabled', b.delivery_enabled, 'pickup_enabled', b.pickup_enabled,
        'table_enabled', b.table_enabled, 'primary_color', b.primary_color,
        'secondary_color', b.secondary_color, 'selected_template', b.selected_template,
        'hero_image_url', b.hero_image_url, 'hero_video_url', b.hero_video_url,
        'public_url', b.public_url, 'provision_status', b.provision_status,
        -- Só "tem ou não tem": a chave da loja nunca sai do banco.
        'connected', (coalesce(b.slug, '') <> '' AND coalesce(b.api_key, '') <> ''
                      AND coalesce(b.sync_endpoint, '') <> ''),
        'menu_shared', b.menu_link_shared_at IS NOT NULL,
        'demo_order', coalesce(oa.guide_decisions->>'pedido_teste' = 'feito', false))
    ) ORDER BY b.signup_at DESC)
    FROM base b
    LEFT JOIN produtos pr ON pr.pizzeria_id = b.company_id
    LEFT JOIN pedidos pe ON pe.tenant_id = b.company_id
    LEFT JOIN contratos c ON c.subscription_id = b.id
    LEFT JOIN auth.users u ON u.id = b.owner_id
    LEFT JOIN public.onboarding_answers oa ON oa.company_id = b.company_id
  ), '[]'::JSONB);
END;
$$;

-- ---------------------------------------------------------------------------
-- 7. Quem pode chamar o quê
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  f TEXT;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'schedule_trial_messages(uuid)', 'cancel_trial_messages(uuid, text)',
    'claim_trial_messages(integer)', 'finish_trial_message(uuid, boolean, text)',
    'trg_trial_messages_on_subscription()',
    'open_trial_cycle(uuid, timestamptz, timestamptz)',
    'start_free_trial(uuid, text, text, integer)', 'expire_trial(uuid, uuid, text)',
    'expire_due_trials()', 'require_plan_without_trial(uuid)',
    'contract_cents_plan(uuid, uuid, text)', 'assert_trial_admin(text)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'admin_set_trial_end(uuid, timestamptz, text, boolean)',
    'admin_update_trial_settings(text, integer, boolean)',
    'admin_trial_overview(timestamptz, timestamptz)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated', f);
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';

-- Anota no caderno de migrações, para o robô não tentar aplicar de novo.
DO $$
BEGIN
  IF to_regclass('supabase_migrations.schema_migrations') IS NOT NULL THEN
    INSERT INTO supabase_migrations.schema_migrations (version, name)
    VALUES ('20261224120000', 'teste_gratis_48_horas')
    ON CONFLICT (version) DO NOTHING;
  END IF;
END $$;

COMMIT;

SELECT default_trial_hours AS horas, messages_enabled AS mensagens_ligadas FROM public.trial_settings;
