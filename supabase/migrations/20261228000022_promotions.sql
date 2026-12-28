-- RAMAZZONI — THE GALLERY — migração 22: promoções.
--  * Cupons: desconto em % ou R$ nos produtos (todos ou só alguns), frete grátis, desconto em % ou R$ no frete.
--    Validade, compra mínima, limite total e por cliente. O banco calcula o desconto; o navegador só mostra.
--  * Ofertas relâmpago: % de desconto num produto durante um período. O preço da oferta vale no pedido.
-- Escrita só por RPC de administrador (auditada). A loja lê só as ofertas no ar (store_flash_sales).

create table public.coupons (
  id                    uuid primary key default gen_random_uuid(),
  code                  text not null unique check (code ~ '^[A-Z0-9][A-Z0-9_-]{2,29}$'),
  kind                  text not null check (kind in ('percent', 'fixed', 'free_shipping', 'shipping_percent', 'shipping_fixed')),
  value                 integer not null default 0,
  min_subtotal_cents    integer not null default 0 check (min_subtotal_cents between 0 and 100000000),
  product_ids           uuid[] not null default '{}',
  starts_at             timestamptz,
  ends_at               timestamptz,
  max_uses              integer check (max_uses is null or max_uses between 1 and 1000000),
  max_uses_per_customer integer check (max_uses_per_customer is null or max_uses_per_customer between 1 and 1000),
  active                boolean not null default true,
  note                  text check (note is null or char_length(note) <= 200),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  constraint coupon_value_ok check (case kind
    when 'percent' then value between 1 and 95
    when 'shipping_percent' then value between 1 and 100
    when 'free_shipping' then value = 0
    else value between 1 and 100000000 end),
  constraint coupon_window_ok check (starts_at is null or ends_at is null or ends_at > starts_at),
  constraint coupon_products_only_for_products check (cardinality(product_ids) = 0 or kind in ('percent', 'fixed'))
);
create trigger coupons_touch before update on public.coupons for each row execute function private.touch_updated_at();

create table public.flash_sales (
  id         uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete cascade,
  percent    integer not null check (percent between 1 and 90),
  starts_at  timestamptz not null,
  ends_at    timestamptz not null,
  active     boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint flash_window_ok check (ends_at > starts_at and ends_at - starts_at <= interval '31 days')
);
create index flash_sales_product_idx on public.flash_sales (product_id, ends_at);
create trigger flash_sales_touch before update on public.flash_sales for each row execute function private.touch_updated_at();

alter table public.coupons enable row level security;
alter table public.flash_sales enable row level security;
revoke all on public.coupons, public.flash_sales from anon, authenticated;
grant select on public.coupons, public.flash_sales to authenticated;
create policy coupons_admin_read on public.coupons for select to authenticated using ((select private.is_admin()));
create policy flash_sales_admin_read on public.flash_sales for select to authenticated using ((select private.is_admin()));

-- Pedido guarda o desconto e o cupom usado. O total passa a descontar.
alter table public.orders
  add column discount_cents bigint not null default 0 check (discount_cents >= 0),
  add column coupon_id uuid references public.coupons (id) on delete set null,
  add column coupon_code text check (coupon_code is null or char_length(coupon_code) <= 30);
alter table public.orders drop column total_cents;
alter table public.orders add column total_cents bigint generated always as (subtotal_cents + shipping_cents - discount_cents) stored;
alter table public.orders add constraint orders_discount_le_total check (discount_cents <= subtotal_cents + shipping_cents);
create index orders_coupon_idx on public.orders (coupon_id) where coupon_id is not null;

-- % da oferta relâmpago no ar agora para o produto (0 = nenhuma). Se houver duas, vale a maior.
create function private.sale_percent(p_product_id uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select coalesce(max(percent), 0) from public.flash_sales
   where product_id = p_product_id and active and now() >= starts_at and now() < ends_at;
$$;
create function private.sale_price(p_price integer, p_product_id uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select case when p_price is null then null else round(p_price * (100 - private.sale_percent(p_product_id)) / 100.0)::integer end;
$$;
revoke execute on function private.sale_percent(uuid), private.sale_price(integer, uuid) from public, anon, authenticated;

-- Ofertas no ar, para a loja (público: só produto publicado, sem dado interno).
create function public.store_flash_sales() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('slug', p.slug, 'percent', s.percent, 'endsAt', s.ends_at) order by s.ends_at), '[]'::jsonb)
    from (select distinct on (product_id) product_id, percent, ends_at from public.flash_sales
           where active and now() >= starts_at and now() < ends_at order by product_id, percent desc) s
    join public.products p on p.id = s.product_id and p.status = 'published';
$$;
grant execute on function public.store_flash_sales() to anon, authenticated;

-- Confere o cupom e calcula o desconto. p_items = [{sku, quantity}] (preço de oferta já aplicado).
-- Devolve {id, code, kind, discountCents, subtotalCents}. Erros: coupon_invalid, coupon_expired,
-- coupon_not_started, coupon_min_not_reached, coupon_exhausted, coupon_already_used, coupon_not_applicable.
create function private.coupon_check(p_code text, p_customer_id uuid, p_items jsonb, p_shipping_cents bigint, p_lock boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c          public.coupons%rowtype;
  v_sub      bigint;
  v_base     bigint;
  v_discount bigint;
  v_used     integer;
begin
  if coalesce(p_code, '') !~* '^[A-Z0-9][A-Z0-9_-]{2,29}$' then raise exception 'coupon_invalid' using errcode = '22023'; end if;
  if p_lock then
    select * into c from public.coupons where code = upper(p_code) for update;
  else
    select * into c from public.coupons where code = upper(p_code);
  end if;
  if not found or not c.active then raise exception 'coupon_invalid' using errcode = '22023'; end if;
  if c.starts_at is not null and now() < c.starts_at then raise exception 'coupon_not_started' using errcode = '22023'; end if;
  if c.ends_at is not null and now() >= c.ends_at then raise exception 'coupon_expired' using errcode = '22023'; end if;

  select coalesce(sum(private.sale_price(v.price_cents, v.product_id)::bigint * (e ->> 'quantity')::integer), 0),
         coalesce(sum(private.sale_price(v.price_cents, v.product_id)::bigint * (e ->> 'quantity')::integer)
                    filter (where cardinality(c.product_ids) = 0 or v.product_id = any (c.product_ids)), 0)
    into v_sub, v_base
    from jsonb_array_elements(p_items) e
    join public.product_variants v on v.sku = e ->> 'sku' and v.active
    join public.products p on p.id = v.product_id and p.status = 'published';

  if v_sub < c.min_subtotal_cents then raise exception 'coupon_min_not_reached' using errcode = '22023'; end if;
  if c.max_uses is not null then
    select count(*) into v_used from public.orders where coupon_id = c.id and status <> 'cancelled';
    if v_used >= c.max_uses then raise exception 'coupon_exhausted' using errcode = '22023'; end if;
  end if;
  if c.max_uses_per_customer is not null and p_customer_id is not null then
    select count(*) into v_used from public.orders where coupon_id = c.id and customer_id = p_customer_id and status <> 'cancelled';
    if v_used >= c.max_uses_per_customer then raise exception 'coupon_already_used' using errcode = '22023'; end if;
  end if;

  v_discount := case c.kind
    when 'percent' then round(v_base * c.value / 100.0)
    when 'fixed' then least(c.value, v_base)
    when 'free_shipping' then p_shipping_cents
    when 'shipping_percent' then round(p_shipping_cents * c.value / 100.0)
    when 'shipping_fixed' then least(c.value, p_shipping_cents) end;
  if c.kind in ('percent', 'fixed') and v_base = 0 then raise exception 'coupon_not_applicable' using errcode = '22023'; end if;
  -- O Mercado Pago não cobra zero: o pedido fica com pelo menos R$ 1,00.
  v_discount := greatest(0, least(v_discount, v_sub + p_shipping_cents - 100));
  return jsonb_build_object('id', c.id, 'code', c.code, 'kind', c.kind, 'value', c.value,
                            'discountCents', v_discount, 'subtotalCents', v_sub);
end;
$$;
revoke execute on function private.coupon_check(text, uuid, jsonb, bigint, boolean) from public, anon, authenticated;

-- Prévia para o cliente logado (o pedido confere tudo de novo).
create function public.coupon_preview(p_code text, p_items jsonb, p_shipping_cents integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_customer uuid;
begin
  perform private.require_account();
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 50
     or exists (select 1 from jsonb_array_elements(p_items) e
                 where jsonb_typeof(e) <> 'object' or coalesce(e ->> 'quantity', '') !~ '^[0-9]{1,3}$'
                    or (e ->> 'quantity')::integer not between 1 and 100) then
    raise exception 'invalid_items' using errcode = '22023';
  end if;
  if p_shipping_cents is null or p_shipping_cents not between 0 and 10000000 then raise exception 'invalid_items' using errcode = '22023'; end if;
  select id into v_customer from public.customers where auth_user_id = auth.uid();
  return private.coupon_check(p_code, v_customer, p_items, p_shipping_cents, false) - 'id';
end;
$$;
revoke execute on function public.coupon_preview(text, jsonb, integer) from public, anon;
grant execute on function public.coupon_preview(text, jsonb, integer) to authenticated;

-- Administração (auditada).
create function public.save_coupon(p_id uuid, p_code text, p_kind text, p_value integer, p_min_subtotal_cents integer,
  p_product_ids uuid[], p_starts_at timestamptz, p_ends_at timestamptz, p_max_uses integer, p_max_uses_per_customer integer,
  p_active boolean, p_note text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform private.require_admin();
  if exists (select 1 from unnest(coalesce(p_product_ids, '{}')) x where not exists (select 1 from public.products p where p.id = x)) then
    raise exception 'invalid_products' using errcode = '22023';
  end if;
  if exists (select 1 from public.coupons where code = upper(p_code) and id is distinct from p_id) then
    raise exception 'coupon_code_taken' using errcode = '23505';
  end if;
  if p_id is null then
    insert into public.coupons (code, kind, value, min_subtotal_cents, product_ids, starts_at, ends_at, max_uses, max_uses_per_customer, active, note)
    values (upper(p_code), p_kind, coalesce(p_value, 0), coalesce(p_min_subtotal_cents, 0), coalesce(p_product_ids, '{}'), p_starts_at, p_ends_at,
            p_max_uses, p_max_uses_per_customer, coalesce(p_active, true), nullif(p_note, ''))
    returning id into v_id;
  else
    update public.coupons set code = upper(p_code), kind = p_kind, value = coalesce(p_value, 0), min_subtotal_cents = coalesce(p_min_subtotal_cents, 0),
           product_ids = coalesce(p_product_ids, '{}'), starts_at = p_starts_at, ends_at = p_ends_at, max_uses = p_max_uses,
           max_uses_per_customer = p_max_uses_per_customer, active = coalesce(p_active, true), note = nullif(p_note, '')
     where id = p_id returning id into v_id;
    if v_id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  end if;
  perform private.write_audit('coupon_saved', 'coupon', v_id::text, 'success', jsonb_build_object('code', upper(p_code), 'kind', p_kind));
  return v_id;
end;
$$;

create function public.delete_coupon(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_admin();
  delete from public.coupons where id = p_id;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  perform private.write_audit('coupon_deleted', 'coupon', p_id::text);
end;
$$;

create function public.save_flash_sale(p_id uuid, p_product_id uuid, p_percent integer, p_starts_at timestamptz, p_ends_at timestamptz, p_active boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform private.require_admin();
  if not exists (select 1 from public.products where id = p_product_id) then raise exception 'not_found' using errcode = 'P0002'; end if;
  if coalesce(p_active, true) and exists (select 1 from public.flash_sales
       where product_id = p_product_id and active and id is distinct from p_id and starts_at < p_ends_at and p_starts_at < ends_at) then
    raise exception 'flash_sale_overlap' using errcode = '23514';
  end if;
  if p_id is null then
    insert into public.flash_sales (product_id, percent, starts_at, ends_at, active)
    values (p_product_id, p_percent, p_starts_at, p_ends_at, coalesce(p_active, true)) returning id into v_id;
  else
    update public.flash_sales set product_id = p_product_id, percent = p_percent, starts_at = p_starts_at, ends_at = p_ends_at,
           active = coalesce(p_active, true) where id = p_id returning id into v_id;
    if v_id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  end if;
  perform private.write_audit('flash_sale_saved', 'flash_sale', v_id::text, 'success', jsonb_build_object('percent', p_percent));
  return v_id;
end;
$$;

create function public.delete_flash_sale(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_admin();
  delete from public.flash_sales where id = p_id;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  perform private.write_audit('flash_sale_deleted', 'flash_sale', p_id::text);
end;
$$;

revoke execute on function public.save_coupon(uuid, text, text, integer, integer, uuid[], timestamptz, timestamptz, integer, integer, boolean, text),
  public.delete_coupon(uuid), public.save_flash_sale(uuid, uuid, integer, timestamptz, timestamptz, boolean), public.delete_flash_sale(uuid) from public, anon;
grant execute on function public.save_coupon(uuid, text, text, integer, integer, uuid[], timestamptz, timestamptz, integer, integer, boolean, text),
  public.delete_coupon(uuid), public.save_flash_sale(uuid, uuid, integer, timestamptz, timestamptz, boolean), public.delete_flash_sale(uuid) to authenticated;

create or replace function public.shipping_quote_input(p_items jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_items jsonb;
  v_sub   bigint;
  v_admin boolean := coalesce(private.is_admin(), false);
  v_s     public.shipping_settings%rowtype;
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
  select coalesce(sum(coalesce(private.sale_price(v.price_cents, v.product_id), 0)::bigint * (e ->> 'quantity')::integer), 0)
    into v_sub
    from jsonb_array_elements(p_items) e
    join public.product_variants v on (v.sku = e ->> 'sku' or v.id::text = e ->> 'variantId') and v.active
    join public.products p on p.id = v.product_id and (p.status = 'published' or v_admin);
  select * into v_s from public.shipping_settings where id;
  return jsonb_build_object(
    'originCep', v_s.origin_cep,
    'complete', jsonb_array_length(v_items) = jsonb_array_length(p_items),
    'items', v_items,
    'subtotalCents', v_sub,
    'free', jsonb_build_object('enabled', v_s.free_enabled, 'minCents', v_s.free_min_cents,
                               'ufs', to_jsonb(v_s.free_ufs), 'methodIds', to_jsonb(v_s.free_method_ids)),
    'methods', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'kind', m.kind, 'name', m.name,
                  'serviceCode', m.service_code, 'priceCents', m.price_cents, 'extraDays', m.extra_days) order by m.created_at), '[]'::jsonb)
                  from public.shipping_methods m where m.active));
end;
$$;

-- create_store_order: igual à migração 21, com preço de oferta e cupom (p_coupon).
drop function public.store_checkout_create(jsonb, uuid, uuid);
drop function public.store_checkout_create_quoted(text, jsonb, uuid, uuid, integer, text);
drop function private.create_store_order(jsonb, uuid, uuid, integer, text);
create function private.create_store_order(p_items jsonb, p_method_id uuid, p_address_id uuid, p_quoted_cents integer, p_quoted_cep text, p_coupon text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid    uuid := private.require_account();
  v_c      public.customers%rowtype;
  v_addr   public.customer_addresses%rowtype;
  v_method public.shipping_methods%rowtype;
  v_order  public.orders%rowtype;
  v_item   record;
  v_var    public.product_variants%rowtype;
  v_qty    integer;
  v_name   text;
  v_total  bigint := 0;
  v_lines  jsonb := '[]'::jsonb;
  v_coupon jsonb;
  v_discount bigint := 0;
begin
  select * into v_c from public.customers where auth_user_id = v_uid;
  if not found or v_c.consent_at is null then raise exception 'profile_required' using errcode = '22023'; end if;
  select * into v_addr from public.customer_addresses where id = p_address_id and customer_id = v_c.id;
  if not found then raise exception 'address_required' using errcode = '22023'; end if;
  select * into v_method from public.shipping_methods where id = p_method_id and active
     and (case when p_quoted_cents is null then kind in ('fixed', 'pickup') else kind = 'correios' end);
  if not found then raise exception 'shipping_method_invalid' using errcode = '22023'; end if;
  if p_quoted_cents is not null then
    if p_quoted_cents not between 1 and 10000000 then raise exception 'shipping_method_invalid' using errcode = '22023'; end if;
    -- O frete foi calculado para este CEP: se o endereço mudou no meio do caminho, recusa.
    if v_addr.cep is distinct from p_quoted_cep then raise exception 'address_required' using errcode = '22023'; end if;
    v_method.price_cents := p_quoted_cents;
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 50
     or exists (select 1 from jsonb_array_elements(p_items) e
                 where jsonb_typeof(e) <> 'object' or coalesce(e ->> 'sku', '') = ''
                    or coalesce(e ->> 'quantity', '') !~ '^[0-9]{1,3}$' or (e ->> 'quantity')::integer not between 1 and 100) then
    raise exception 'invalid_items' using errcode = '22023';
  end if;
  -- Quem deixou um pagamento em aberto termina ou cancela antes de abrir outro (evita prender estoque).
  if (select count(*) from public.orders where customer_id = v_c.id and channel = 'store' and payment_status = 'pending' and status = 'new') >= 3 then
    raise exception 'too_many_pending' using errcode = '23514';
  end if;

  insert into public.orders (customer_id, channel, subtotal_cents, shipping_cents, shipping_address, recipient,
                             payment_method, payment_status, created_by)
  values (v_c.id, 'store', 0, v_method.price_cents,
          left(concat_ws(', ', v_addr.recipient, v_addr.street || ' ' || v_addr.number, nullif(v_addr.complement, ''), v_addr.district,
                         v_addr.city || '/' || v_addr.state, 'CEP ' || v_addr.cep, '(' || v_method.name || ')'), 500),
          jsonb_build_object('name', v_addr.recipient, 'street', v_addr.street, 'number', v_addr.number,
                             'complement', coalesce(v_addr.complement, ''), 'district', coalesce(v_addr.district, ''),
                             'city', v_addr.city, 'state', v_addr.state, 'cep', v_addr.cep),
          'Mercado Pago', 'pending', v_uid)
  returning * into v_order;

  for v_item in
    select e ->> 'sku' as sku, sum((e ->> 'quantity')::integer)::integer as quantity
      from jsonb_array_elements(p_items) e group by 1 order by 1
  loop
    select v.* into v_var from public.product_variants v join public.products p on p.id = v.product_id
     where v.sku = v_item.sku and v.active and p.status = 'published';
    if not found then raise exception 'variant_not_found' using errcode = 'P0002'; end if;
    if v_var.price_cents is null then raise exception 'price_required' using errcode = '22023'; end if;
    v_var.price_cents := private.sale_price(v_var.price_cents, v_var.product_id); -- oferta relâmpago (migração 22)
    if v_item.quantity > 100 then raise exception 'invalid_items' using errcode = '22023'; end if;

    select quantity into v_qty from public.inventory where variant_id = v_var.id for update;
    if coalesce(v_qty, 0) < v_item.quantity then raise exception 'insufficient_stock' using errcode = '23514'; end if;
    update public.inventory set quantity = v_qty - v_item.quantity where variant_id = v_var.id;
    insert into public.inventory_movements (variant_id, delta, quantity_after, reason, actor)
    values (v_var.id, -v_item.quantity, v_qty - v_item.quantity, 'Pedido #' || v_order.number || ' (loja)', v_uid);

    select r.name into v_name
      from public.product_revisions r join public.products p on p.id = r.product_id
     where p.id = v_var.product_id
     order by (r.id is not distinct from p.published_revision_id) desc, r.revision_no desc limit 1;
    v_name := coalesce(v_name, v_var.sku);

    insert into public.order_items (order_id, variant_id, product_name, color_name, size, sku, quantity, unit_price_cents)
    values (v_order.id, v_var.id, v_name, v_var.color_name, v_var.size, v_var.sku, v_item.quantity, v_var.price_cents);
    v_total := v_total + v_var.price_cents::bigint * v_item.quantity;
    v_lines := v_lines || jsonb_build_object('title', left(v_name || ' · ' || v_var.color_name || ' · ' || v_var.size, 120),
                                             'quantity', v_item.quantity, 'unitPriceCents', v_var.price_cents);
  end loop;

  -- Frete grátis (migração 21): estado pelo CEP do endereço, valor dos produtos e forma de envio.
  if private.free_shipping_applies(v_total, v_addr.cep, v_method.id) then
    v_method.price_cents := 0;
  end if;
  -- Cupom (migração 22): conferido e travado aqui, depois do frete grátis por região.
  if p_coupon is not null then
    v_coupon := private.coupon_check(p_coupon, v_c.id, p_items, v_method.price_cents, true);
    v_discount := (v_coupon ->> 'discountCents')::bigint;
  end if;
  update public.orders set subtotal_cents = v_total, shipping_cents = v_method.price_cents, discount_cents = v_discount,
         coupon_id = (v_coupon ->> 'id')::uuid, coupon_code = v_coupon ->> 'code' where id = v_order.id;
  insert into public.order_status_history (order_id, to_status, note, actor) values (v_order.id, 'new', 'Pedido da loja, aguardando pagamento', v_uid);
  return jsonb_build_object('id', v_order.id, 'number', v_order.number, 'subtotalCents', v_total,
                            'shippingCents', v_method.price_cents, 'shippingName', v_method.name,
                            'discountCents', v_discount, 'couponCode', v_coupon ->> 'code',
                            'totalCents', v_total + v_method.price_cents - v_discount, 'items', v_lines);
end;
$$;
revoke execute on function private.create_store_order(jsonb, uuid, uuid, integer, text, text) from public, anon, authenticated;

create function public.store_checkout_create(p_items jsonb, p_method_id uuid, p_address_id uuid, p_coupon text default null)
returns jsonb language sql security definer set search_path = '' as $$
  select private.create_store_order(p_items, p_method_id, p_address_id, null, null, nullif(p_coupon, ''));
$$;
create function public.store_checkout_create_quoted(
  p_key text, p_items jsonb, p_method_id uuid, p_address_id uuid, p_shipping_cents integer, p_cep text, p_coupon text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform private.check_gateway_key(p_key);
  if p_shipping_cents is null then raise exception 'shipping_method_invalid' using errcode = '22023'; end if;
  return private.create_store_order(p_items, p_method_id, p_address_id, p_shipping_cents, p_cep, nullif(p_coupon, ''));
end;
$$;
revoke execute on function public.store_checkout_create(jsonb, uuid, uuid, text), public.store_checkout_create_quoted(text, jsonb, uuid, uuid, integer, text, text) from public, anon;
grant execute on function public.store_checkout_create(jsonb, uuid, uuid, text), public.store_checkout_create_quoted(text, jsonb, uuid, uuid, integer, text, text) to authenticated;
