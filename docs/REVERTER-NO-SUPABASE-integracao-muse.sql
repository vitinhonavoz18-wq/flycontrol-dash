-- ============================================================================
-- REVERTER a integração Muse (migração 20261221120000_integracao_muse.sql)
--
-- O que isto faz: desliga a porta do Muse no banco. Todas as chaves param de
-- funcionar na hora (a tabela delas some), junto com demonstrações, convites,
-- histórico e a fila de publicação da integração.
--
-- O que isto NÃO toca: lojas, contas, cardápios, pedidos e cobranças. Itens
-- que o Muse já gravou no cardápio de uma loja continuam lá, como se o
-- lojista os tivesse cadastrado. Os gatilhos de "última alteração" do
-- cardápio (trg_menu_*_updated) já existiam antes desta migração e ficam.
--
-- ATENÇÃO: apaga o histórico da integração e as demonstrações ainda não
-- convertidas. Se quiser guardar, exporte as tabelas integration_* antes.
-- Antes de rodar, tire do ar a versão do painel com a rota
-- /api/integrations/muse/v1 (ou ela responderá "erro interno").
-- ============================================================================
begin;

drop function if exists public.integration_take_hit(uuid, integer);

drop table if exists public.integration_rate_windows;
drop table if exists public.integration_invites;
drop table if exists public.integration_store_drafts;
drop table if exists public.integration_item_refs;
drop table if exists public.integration_sync_queue;
drop table if exists public.integration_operations;
drop table if exists public.integration_key_stores;
drop table if exists public.integration_keys;

commit;
