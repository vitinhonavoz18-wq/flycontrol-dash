-- Adicional com foto (issue 67).
--
-- O Muse (e, depois, a tela do painel) passa a poder dar uma imagem a um
-- adicional, como já faz com produto, bebida e categoria. A foto vai para o
-- cardápio online junto com o resto do adicional.
--
-- Só ACRESCENTA uma coluna opcional: nenhuma linha existente muda, nenhum
-- dado é apagado. Adicional sem foto continua exatamente como está hoje.
alter table public.menu_extras add column if not exists image_url text;

comment on column public.menu_extras.image_url is
  'Foto do adicional (https). Opcional. Enviada ao cardápio online como image_url.';
