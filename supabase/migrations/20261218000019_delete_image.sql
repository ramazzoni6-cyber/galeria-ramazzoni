-- RAMAZZONI — THE GALLERY — excluir uma foto do produto (ex.: enviada em duplicidade).
-- Só administrador (aal2). Mantém a mesma trava de unpublish_image: a última foto aprovada de uma cor
-- ativa de produto publicado não pode sair. A exclusão da linha é auditada pelo gatilho product_images_audit.
create function public.delete_image(p_image_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_img record;
begin
  perform private.require_admin();
  select * into v_img from public.product_images where id = p_image_id for update;
  if not found then
    raise exception 'image_not_found' using errcode = 'P0002';
  end if;
  if v_img.approved then
    perform public.unpublish_image(p_image_id); -- trava da última foto + atualização da vitrine
  end if;
  delete from public.product_images where id = p_image_id;
end;
$$;
revoke execute on function public.delete_image(uuid) from public, anon;
grant execute on function public.delete_image(uuid) to authenticated;

-- Storage: o administrador só remove do bucket privado arquivos de fotos que já não existem no banco.
-- O original de uma foto cadastrada continua protegido.
create policy media_private_admin_delete_orphans on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'media-private'
    and (select private.is_admin())
    and (storage.foldername(name))[1] = 'products'
    and not exists (
      select 1 from public.product_images i
       where regexp_replace(i.object_key, '[^/]+$', '') = regexp_replace(objects.name, '[^/]+$', ''))
  );
