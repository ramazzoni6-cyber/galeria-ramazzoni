-- RAMAZZONI — THE GALLERY — Fase 12 / migração 13: métodos de envio e medidas dos produtos.
-- Escrita só por RPC de administrador (auditada). A única porta pública é shipping_quote_input, que devolve
-- o necessário para calcular o frete de itens PUBLICADOS. As credenciais dos Correios NÃO ficam no banco.

create table public.shipping_settings (
  id         boolean primary key default true check (id),
  origin_cep text check (origin_cep is null or origin_cep ~ '^[0-9]{8}$'),
  updated_at timestamptz not null default now()
);
insert into public.shipping_settings (id) values (true);

create table public.shipping_methods (
  id           uuid primary key default gen_random_uuid(),
  kind         text not null check (kind in ('correios', 'fixed', 'pickup')),
  name         text not null check (char_length(name) between 2 and 60),
  service_code text check (service_code is null or service_code ~ '^[0-9]{5}$'),
  price_cents  integer not null default 0 check (price_cents between 0 and 10000000),
  extra_days   integer not null default 0 check (extra_days between 0 and 60),
  active       boolean not null default true,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint correios_needs_code check ((kind = 'correios') = (service_code is not null))
);
create trigger shipping_methods_touch before update on public.shipping_methods
  for each row execute function private.touch_updated_at();

create table public.product_shipping (
  product_id uuid primary key references public.products (id) on delete cascade,
  weight_g   integer not null check (weight_g between 1 and 30000),
  length_cm  integer not null check (length_cm between 1 and 100),
  width_cm   integer not null check (width_cm between 1 and 100),
  height_cm  integer not null check (height_cm between 1 and 100),
  updated_at timestamptz not null default now()
);

alter table public.shipping_settings enable row level security;
alter table public.shipping_methods  enable row level security;
alter table public.product_shipping  enable row level security;
revoke all on public.shipping_settings, public.shipping_methods, public.product_shipping from anon, authenticated;
grant select on public.shipping_settings, public.shipping_methods, public.product_shipping to authenticated;
create policy shipping_settings_admin_read on public.shipping_settings for select to authenticated using ((select private.is_admin()));
create policy shipping_methods_admin_read on public.shipping_methods for select to authenticated using ((select private.is_admin()));
create policy product_shipping_admin_read on public.product_shipping for select to authenticated using ((select private.is_admin()));

create function public.save_shipping_settings(p_origin_cep text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_admin();
  update public.shipping_settings set origin_cep = nullif(p_origin_cep, ''), updated_at = now() where id;
  perform private.write_audit('shipping_settings_saved', 'shipping_settings', 'origin');
end;
$$;

create function public.save_shipping_method(
  p_id uuid, p_kind text, p_name text, p_service_code text, p_price_cents integer, p_extra_days integer, p_active boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform private.require_admin();
  if p_id is null then
    if (select count(*) from public.shipping_methods) >= 10 then
      raise exception 'method_limit' using errcode = '22023';
    end if;
    insert into public.shipping_methods (kind, name, service_code, price_cents, extra_days, active)
    values (p_kind, btrim(p_name), nullif(p_service_code, ''),
            case when p_kind = 'fixed' then p_price_cents else 0 end, p_extra_days, p_active)
    returning id into v_id;
  else
    update public.shipping_methods
       set kind = p_kind, name = btrim(p_name), service_code = nullif(p_service_code, ''),
           price_cents = case when p_kind = 'fixed' then p_price_cents else 0 end,
           extra_days = p_extra_days, active = p_active
     where id = p_id returning id into v_id;
    if v_id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  end if;
  perform private.write_audit('shipping_method_saved', 'shipping_methods', v_id::text);
  return v_id;
end;
$$;

create function public.delete_shipping_method(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_admin();
  delete from public.shipping_methods where id = p_id;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  perform private.write_audit('shipping_method_deleted', 'shipping_methods', p_id::text);
end;
$$;

create function public.save_product_shipping(p_product_id uuid, p_weight_g integer, p_length_cm integer, p_width_cm integer, p_height_cm integer)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_admin();
  if not exists (select 1 from public.products where id = p_product_id) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  insert into public.product_shipping (product_id, weight_g, length_cm, width_cm, height_cm)
  values (p_product_id, p_weight_g, p_length_cm, p_width_cm, p_height_cm)
  on conflict (product_id) do update
    set weight_g = excluded.weight_g, length_cm = excluded.length_cm, width_cm = excluded.width_cm,
        height_cm = excluded.height_cm, updated_at = now();
  perform private.write_audit('product_shipping_saved', 'products', p_product_id::text);
end;
$$;

-- p_items: [{"sku": "...", "quantity": 1}] (loja) ou [{"variantId": "...", "quantity": 1}] (painel).
-- "complete" = todos os itens encontrados e com peso/medidas. Visitante só alcança produto publicado.
create function public.shipping_quote_input(p_items jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_items jsonb;
  v_admin boolean := coalesce(private.is_admin(), false);
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 50 then
    raise exception 'invalid_items' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(p_items) e
              where coalesce(e ->> 'quantity', '') !~ '^[0-9]{1,3}$' or (e ->> 'quantity')::integer not between 1 and 100) then
    raise exception 'invalid_items' using errcode = '22023';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('quantity', (e ->> 'quantity')::integer, 'priceCents', v.price_cents,
           'weightG', s.weight_g, 'lengthCm', s.length_cm, 'widthCm', s.width_cm, 'heightCm', s.height_cm)), '[]'::jsonb)
    into v_items
    from jsonb_array_elements(p_items) e
    join public.product_variants v on (v.sku = e ->> 'sku' or v.id::text = e ->> 'variantId') and v.active
    join public.products p on p.id = v.product_id and (p.status = 'published' or v_admin)
    join public.product_shipping s on s.product_id = p.id;
  return jsonb_build_object(
    'originCep', (select origin_cep from public.shipping_settings where id),
    'complete', jsonb_array_length(v_items) = jsonb_array_length(p_items),
    'items', v_items,
    'methods', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'kind', m.kind, 'name', m.name,
                  'serviceCode', m.service_code, 'priceCents', m.price_cents, 'extraDays', m.extra_days) order by m.created_at), '[]'::jsonb)
                  from public.shipping_methods m where m.active));
end;
$$;

revoke execute on function public.save_shipping_settings(text) from public, anon;
revoke execute on function public.save_shipping_method(uuid, text, text, text, integer, integer, boolean) from public, anon;
revoke execute on function public.delete_shipping_method(uuid) from public, anon;
revoke execute on function public.save_product_shipping(uuid, integer, integer, integer, integer) from public, anon;
grant execute on function public.save_shipping_settings(text) to authenticated;
grant execute on function public.save_shipping_method(uuid, text, text, text, integer, integer, boolean) to authenticated;
grant execute on function public.delete_shipping_method(uuid) to authenticated;
grant execute on function public.save_product_shipping(uuid, integer, integer, integer, integer) to authenticated;
grant execute on function public.shipping_quote_input(jsonb) to anon, authenticated;
