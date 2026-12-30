-- Cor principal do anúncio (migração 25): a equipe escolhe qual cor a loja mostra primeiro
-- (catálogo, galeria 3D e página do produto). Sem escolha, continua a primeira em ordem alfabética.
-- products.featured_color_id guarda o código da cor (o mesmo color_id das variações). A projeção pública
-- leva 'featuredColorId' e já entrega as variações com a cor principal primeiro.

alter table public.products add column featured_color_id text check (featured_color_id is null or featured_color_id ~ '^[a-z0-9-]{1,40}$');

create or replace function private.build_catalog_payload(p_product_id uuid, p_revision_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_slug text;
  v_featured text;
  v_rev  record;
begin
  select p.slug, case when exists (select 1 from public.product_variants v where v.product_id = p.id and v.active and v.color_id = p.featured_color_id)
                      then p.featured_color_id end
    into v_slug, v_featured from public.products p where p.id = p_product_id;
  select r.*, c.name as collection_name
    into v_rev
    from public.product_revisions r
    left join public.collections c on c.id = r.collection_id
   where r.id = p_revision_id and r.product_id = p_product_id;

  return jsonb_build_object(
    'id', p_product_id,
    'slug', v_slug,
    'name', v_rev.name,
    'collection', v_rev.collection_name,
    'shortDescription', v_rev.short_description,
    'description', v_rev.description,
    'composition', v_rev.composition,
    'origin', v_rev.origin,
    'care', to_jsonb(v_rev.care),
    'sizeGuide', (select jsonb_build_object('unit', g.unit, 'columns', g.columns, 'rows', g.rows)
                    from public.size_guides g where g.product_id = p_product_id),
    'currency', 'BRL',
    'featuredColorId', v_featured,
    'variants', coalesce((
      select jsonb_agg(jsonb_build_object(
               'sku', v.sku,
               'colorId', v.color_id,
               'colorName', v.color_name,
               'swatch', v.swatch,
               'size', v.size,
               'priceCents', v.price_cents,
               'compareAtPriceCents', v.compare_at_price_cents,
               'availability', v.availability,
               'mediaSetId', v_slug || '-' || v.color_id)
             order by (v.color_id is not distinct from v_featured) desc, v.color_id, v.size)
        from public.product_variants v
       where v.product_id = p_product_id and v.active), '[]'::jsonb),
    'mediaSets', coalesce((
      select jsonb_object_agg(ms.set_id, ms.items)
        from (select v_slug || '-' || i.color_id as set_id,
                     jsonb_agg(jsonb_build_object(
                       'id', i.id,
                       'role', i.role,
                       'alt', i.alt,
                       'path', i.public_path,
                       'derivatives', i.derivatives,
                       'width', i.width,
                       'height', i.height,
                       'order', i.sort_order) order by i.sort_order) as items
                from public.product_images i
               where i.product_id = p_product_id and i.approved and i.public_path is not null
               group by i.color_id) ms), '{}'::jsonb)
  );
end;
$$;

-- Equipe (editor ou administrador) marca a cor principal. null = volta ao automático.
create function public.set_featured_color(p_product_id uuid, p_color_id text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_staff();
  if not exists (select 1 from public.products where id = p_product_id) then raise exception 'not_found' using errcode = 'P0002'; end if;
  if p_color_id is not null and not exists (
       select 1 from public.product_variants where product_id = p_product_id and color_id = p_color_id and active) then
    raise exception 'color_not_found' using errcode = '22023';
  end if;
  update public.products set featured_color_id = p_color_id where id = p_product_id;
  perform private.refresh_published_catalog(p_product_id);
  perform private.write_audit('featured_color_set', 'product', p_product_id::text, 'success', jsonb_build_object('color', p_color_id));
end;
$$;
revoke execute on function public.set_featured_color(uuid, text) from public, anon;
grant execute on function public.set_featured_color(uuid, text) to authenticated;
