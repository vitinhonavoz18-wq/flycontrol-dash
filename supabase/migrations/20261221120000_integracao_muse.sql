-- ============================================================================
-- Integração Muse — chaves de integração, lojas autorizadas, histórico,
-- fila de sincronização, demonstrações e convites (FlyDelivery / FlyControl)
-- ============================================================================
--
-- SÓ ACRESCENTA. Nenhuma tabela, coluna ou registro existente é apagado.
-- A única mudança em tabela existente são os gatilhos que carimbam a hora da
-- última alteração (`updated_at`) no cardápio — a coluna já existia; agora ela
-- é preenchida sempre, e não só quando a tela lembrava de preencher. É isso que
-- permite perceber quando o lojista mexeu num item enquanto o Muse também
-- mexia (é como o carimbo de "recebido às 14h32" no pedido de papel).
--
-- Todas as tabelas novas ficam TRANCADAS para o navegador (RLS ligado, sem
-- nenhuma regra de acesso, e permissões revogadas de anon/authenticated).
-- Só o servidor, com a chave de serviço, lê e grava — depois de conferir quem
-- está chamando. A chave do Muse nunca é guardada: só o resumo (hash) dela.
--
-- Reversão: docs/REVERTER-NO-SUPABASE-integracao-muse.sql
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Chaves de integração
-- ---------------------------------------------------------------------------
create table if not exists public.integration_keys (
  id uuid primary key default gen_random_uuid(),
  integration text not null default 'muse' check (integration in ('muse')),
  label text not null check (char_length(label) between 1 and 80),
  -- Parte pública da chave (aparece mascarada na tela). Não abre nada sozinha.
  key_id text not null unique check (key_id ~ '^[a-z0-9]{12}$'),
  -- SHA-256 da chave completa, em hexadecimal. A chave em si não é guardada.
  key_hash text not null check (key_hash ~ '^[0-9a-f]{64}$'),
  scopes text[] not null default '{}'::text[],
  all_stores boolean not null default false,
  include_created_stores boolean not null default true,
  status text not null default 'active' check (status in ('active', 'suspended', 'revoked')),
  expires_at timestamptz,
  rate_limit_per_minute integer not null default 60 check (rate_limit_per_minute between 1 and 600),
  last_used_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  suspended_at timestamptz,
  revoked_at timestamptz,
  revoked_by uuid,
  replaced_by uuid references public.integration_keys(id) on delete set null,
  constraint integration_keys_scopes_validos check (
    scopes <@ array[
      'stores:read', 'stores:write', 'accounts:create',
      'menu:read', 'menu:write', 'menu:import', 'menu:publish'
    ]::text[]
  )
);

drop trigger if exists trg_integration_keys_updated on public.integration_keys;
create trigger trg_integration_keys_updated before update on public.integration_keys
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 2. Lojas que cada chave pode tocar
-- ---------------------------------------------------------------------------
-- `admin` = escolhida pelo administrador na tela; `created_by_integration` =
-- loja que nasceu de um convite feito por esta chave. Nunca por coincidência
-- de nome, e-mail ou endereço.
create table if not exists public.integration_key_stores (
  key_id uuid not null references public.integration_keys(id) on delete cascade,
  pizzeria_id uuid not null references public.pizzerias(id) on delete cascade,
  origin text not null check (origin in ('admin', 'created_by_integration')),
  added_by uuid,
  created_at timestamptz not null default now(),
  primary key (key_id, pizzeria_id)
);
create index if not exists integration_key_stores_pizzeria_idx
  on public.integration_key_stores (pizzeria_id);

-- ---------------------------------------------------------------------------
-- 3. Histórico de operações (também guarda a resposta para repetição segura)
-- ---------------------------------------------------------------------------
create table if not exists public.integration_operations (
  id uuid primary key default gen_random_uuid(),
  key_id uuid not null references public.integration_keys(id) on delete cascade,
  operation text not null check (char_length(operation) between 1 and 60),
  idempotency_key text check (idempotency_key is null or char_length(idempotency_key) between 8 and 200),
  request_hash text,
  pizzeria_id uuid references public.pizzerias(id) on delete set null,
  draft_id uuid,
  status text not null default 'running'
    check (status in ('running', 'succeeded', 'failed', 'rejected', 'sync_pending')),
  http_status integer,
  -- Resposta de negócio (sem segredos) e resumo do que mudou.
  result jsonb,
  -- Autorização de substituição integral / remoção em massa (resumo da versão).
  confirmation_hash text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint integration_operations_idem unique (key_id, idempotency_key)
);
create index if not exists integration_operations_key_created_idx
  on public.integration_operations (key_id, created_at desc);
create index if not exists integration_operations_pizzeria_idx
  on public.integration_operations (pizzeria_id, created_at desc);

drop trigger if exists trg_integration_operations_updated on public.integration_operations;
create trigger trg_integration_operations_updated before update on public.integration_operations
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 4. Fila de sincronização com o site de pedidos (SiteCreatorFly)
-- ---------------------------------------------------------------------------
-- Cada linha é UM passo que falta fazer do lado do site. Se o site cair no
-- meio, a linha fica `pending` e a retomada faz só o que faltou.
create table if not exists public.integration_sync_queue (
  id uuid primary key default gen_random_uuid(),
  pizzeria_id uuid not null references public.pizzerias(id) on delete cascade,
  operation_id uuid references public.integration_operations(id) on delete set null,
  entity text not null check (entity in ('category', 'product', 'extra', 'pizza_size', 'restaurant', 'combo')),
  entity_id uuid not null,
  action text not null check (action in ('create', 'update', 'status')),
  status text not null default 'pending' check (status in ('pending', 'done', 'failed')),
  attempts integer not null default 0,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists integration_sync_queue_pendentes_idx
  on public.integration_sync_queue (pizzeria_id, status, created_at);

drop trigger if exists trg_integration_sync_queue_updated on public.integration_sync_queue;
create trigger trg_integration_sync_queue_updated before update on public.integration_sync_queue
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 5. Referências estáveis dos itens (o "código" que o Muse usa para cada item)
-- ---------------------------------------------------------------------------
create table if not exists public.integration_item_refs (
  pizzeria_id uuid not null references public.pizzerias(id) on delete cascade,
  entity text not null check (entity in ('category', 'product', 'extra', 'pizza_size', 'combo')),
  ref text not null check (ref ~ '^[a-z0-9][a-z0-9._-]{0,79}$'),
  entity_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (pizzeria_id, entity, ref)
);
create unique index if not exists integration_item_refs_entity_idx
  on public.integration_item_refs (pizzeria_id, entity, entity_id);

-- ---------------------------------------------------------------------------
-- 6. Demonstrações (loja em preparo, ainda SEM conta, sem cobrança, sem pedido)
-- ---------------------------------------------------------------------------
-- Não é uma linha em `pizzerias`: por isso não aparece no app, na busca, no
-- painel de ninguém, nem entra em cobrança ou teste grátis.
create table if not exists public.integration_store_drafts (
  id uuid primary key default gen_random_uuid(),
  key_id uuid not null references public.integration_keys(id) on delete cascade,
  external_ref text check (external_ref is null or external_ref ~ '^[a-z0-9][a-z0-9._-]{0,79}$'),
  status text not null default 'draft' check (status in ('draft', 'invited', 'converted', 'archived')),
  business jsonb not null default '{}'::jsonb,
  menu jsonb not null default '{}'::jsonb,
  version integer not null default 1,
  preview_token_hash text unique,
  preview_expires_at timestamptz,
  pizzeria_id uuid references public.pizzerias(id) on delete set null,
  converted_at timestamptz,
  materialization jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint integration_store_drafts_ref unique (key_id, external_ref)
);

drop trigger if exists trg_integration_store_drafts_updated on public.integration_store_drafts;
create trigger trg_integration_store_drafts_updated before update on public.integration_store_drafts
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 7. Convites para o responsável concluir o cadastro (senha e aceites são dele)
-- ---------------------------------------------------------------------------
create table if not exists public.integration_invites (
  id uuid primary key default gen_random_uuid(),
  draft_id uuid not null references public.integration_store_drafts(id) on delete cascade,
  key_id uuid not null references public.integration_keys(id) on delete cascade,
  email text not null check (char_length(email) between 3 and 254),
  owner_name text,
  whatsapp text,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'expired', 'revoked')),
  accepted_at timestamptz,
  pizzeria_id uuid references public.pizzerias(id) on delete set null,
  created_at timestamptz not null default now()
);
-- Um convite em aberto por demonstração: impede convite duplicado.
create unique index if not exists integration_invites_um_aberto_idx
  on public.integration_invites (draft_id) where status = 'pending';

-- ---------------------------------------------------------------------------
-- 8. Limite de chamadas por chave (janela de um minuto)
-- ---------------------------------------------------------------------------
create table if not exists public.integration_rate_windows (
  key_id uuid not null references public.integration_keys(id) on delete cascade,
  window_start timestamptz not null,
  hits integer not null default 0,
  primary key (key_id, window_start)
);

-- Conta uma chamada e diz se ainda cabe no minuto. Atômica: duas chamadas ao
-- mesmo tempo não passam as duas "pelo mesmo buraco".
create or replace function public.integration_take_hit(p_key_id uuid, p_limit integer)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_window timestamptz := date_trunc('minute', now());
  v_hits integer;
begin
  insert into public.integration_rate_windows as w (key_id, window_start, hits)
  values (p_key_id, v_window, 1)
  on conflict (key_id, window_start) do update set hits = w.hits + 1
  returning hits into v_hits;

  -- Faxina barata: apaga janelas velhas desta chave.
  delete from public.integration_rate_windows
   where key_id = p_key_id and window_start < v_window - interval '10 minutes';

  return v_hits <= greatest(p_limit, 1);
end;
$$;

revoke all on function public.integration_take_hit(uuid, integer) from public, anon, authenticated;
grant execute on function public.integration_take_hit(uuid, integer) to service_role;

-- ---------------------------------------------------------------------------
-- 9. Tranca: nada disso é acessível pelo navegador
-- ---------------------------------------------------------------------------
alter table public.integration_keys enable row level security;
alter table public.integration_key_stores enable row level security;
alter table public.integration_operations enable row level security;
alter table public.integration_sync_queue enable row level security;
alter table public.integration_item_refs enable row level security;
alter table public.integration_store_drafts enable row level security;
alter table public.integration_invites enable row level security;
alter table public.integration_rate_windows enable row level security;

revoke all on public.integration_keys from anon, authenticated;
revoke all on public.integration_key_stores from anon, authenticated;
revoke all on public.integration_operations from anon, authenticated;
revoke all on public.integration_sync_queue from anon, authenticated;
revoke all on public.integration_item_refs from anon, authenticated;
revoke all on public.integration_store_drafts from anon, authenticated;
revoke all on public.integration_invites from anon, authenticated;
revoke all on public.integration_rate_windows from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 10. Carimbo de "última alteração" no cardápio (detecção de edição simultânea)
-- ---------------------------------------------------------------------------
drop trigger if exists trg_menu_categories_updated on public.menu_categories;
create trigger trg_menu_categories_updated before update on public.menu_categories
  for each row execute function public.set_updated_at();

drop trigger if exists trg_menu_products_updated on public.menu_products;
create trigger trg_menu_products_updated before update on public.menu_products
  for each row execute function public.set_updated_at();

drop trigger if exists trg_menu_extras_updated on public.menu_extras;
create trigger trg_menu_extras_updated before update on public.menu_extras
  for each row execute function public.set_updated_at();

drop trigger if exists trg_pizzeria_pizza_sizes_updated on public.pizzeria_pizza_sizes;
create trigger trg_pizzeria_pizza_sizes_updated before update on public.pizzeria_pizza_sizes
  for each row execute function public.set_updated_at();

comment on table public.integration_keys is
  'Integração Muse: chaves emitidas pelo administrador. Só o hash é guardado.';
comment on table public.integration_store_drafts is
  'Integração Muse: demonstrações de cardápio para prospects. Não são lojas: sem cobrança, sem pedidos, fora do app.';
