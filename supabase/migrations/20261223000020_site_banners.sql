-- RAMAZZONI — THE GALLERY — banners do topo do catálogo da loja.
-- O administrador envia PNG, JPEG ou SVG pelo painel; o servidor (BFF) confere o arquivo, converte para
-- WebP/JPEG (o SVG vira imagem, nunca é servido como SVG) e grava no bucket público em banners/<id>/.
-- A loja lê só os banners ativos. Escrita somente por RPC de administrador (aal2), auditada.

create table public.site_banners (
  id          uuid primary key,
  alt         text not null check (char_length(alt) between 2 and 200),
  link        text check (link is null or (char_length(link) <= 500 and link ~ '^(/([^/\\\s][^\\\s]*)?|https://[^/\\\s]+[^\\\s]*)$')),
  sort_order  integer not null default 0 check (sort_order between 0 and 999),
  active      boolean not null default true,
  width       integer not null check (width between 1 and 12000),
  height      integer not null check (height between 1 and 12000),
  source_type text not null check (source_type in ('png', 'jpeg', 'svg')),
  public_path text not null check (public_path ~ '^banners/[0-9a-f-]{36}$'),
  derivatives jsonb not null check (jsonb_typeof(derivatives) = 'array'),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create trigger site_banners_touch before update on public.site_banners
  for each row execute function private.touch_updated_at();

alter table public.site_banners enable row level security;
revoke all on public.site_banners from anon, authenticated;
grant select on public.site_banners to anon, authenticated;
create policy site_banners_public_read on public.site_banners for select to anon, authenticated using (active);
create policy site_banners_admin_read on public.site_banners for select to authenticated using ((select private.is_admin()));

-- Limite de 10 banners. p_id é o mesmo id da pasta já gravada no bucket.
create function public.create_banner(p_id uuid, p_alt text, p_link text, p_width integer, p_height integer,
  p_source_type text, p_derivatives jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_next integer;
begin
  perform private.require_admin();
  if (select count(*) from public.site_banners) >= 10 then
    raise exception 'too_many_banners' using errcode = '22023';
  end if;
  select coalesce(max(sort_order) + 1, 0) into v_next from public.site_banners;
  insert into public.site_banners (id, alt, link, sort_order, width, height, source_type, public_path, derivatives)
  values (p_id, p_alt, nullif(p_link, ''), least(v_next, 999), p_width, p_height, p_source_type, 'banners/' || p_id::text, p_derivatives);
  perform private.write_audit('banner_created', 'site_banners', p_id::text);
  return p_id;
end;
$$;

create function public.update_banner(p_id uuid, p_alt text, p_link text, p_sort_order integer, p_active boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_admin();
  update public.site_banners
     set alt = p_alt, link = nullif(p_link, ''), sort_order = p_sort_order, active = p_active
   where id = p_id;
  if not found then
    raise exception 'banner_not_found' using errcode = 'P0002';
  end if;
  perform private.write_audit('banner_updated', 'site_banners', p_id::text);
end;
$$;

-- Devolve os caminhos dos arquivos para o servidor apagá-los do bucket.
create function public.delete_banner(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_derivs jsonb;
begin
  perform private.require_admin();
  delete from public.site_banners where id = p_id returning derivatives into v_derivs;
  if not found then
    raise exception 'banner_not_found' using errcode = 'P0002';
  end if;
  perform private.write_audit('banner_deleted', 'site_banners', p_id::text);
  return v_derivs;
end;
$$;

revoke execute on function public.create_banner(uuid, text, text, integer, integer, text, jsonb) from public, anon;
revoke execute on function public.update_banner(uuid, text, text, integer, boolean) from public, anon;
revoke execute on function public.delete_banner(uuid) from public, anon;
grant execute on function public.create_banner(uuid, text, text, integer, integer, text, jsonb) to authenticated;
grant execute on function public.update_banner(uuid, text, text, integer, boolean) to authenticated;
grant execute on function public.delete_banner(uuid) to authenticated;

-- Storage: o administrador grava os derivados dos banners no bucket público, só em banners/.
create policy media_public_admin_insert_banners on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'media-public'
    and (select private.is_admin())
    and (storage.foldername(name))[1] = 'banners'
  );
