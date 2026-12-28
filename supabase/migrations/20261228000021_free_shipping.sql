-- RAMAZZONI — THE GALLERY — migração 21: frete grátis configurável (estados/regiões + valor mínimo).
-- O administrador escolhe os estados, o valor mínimo dos produtos e quais formas de envio ficam grátis.
-- O estado sai do CEP (faixas dos Correios), não do que o cliente digitou. O banco aplica a regra de novo
-- na hora de criar o pedido: o navegador e o servidor só mostram; quem decide é aqui.

alter table public.shipping_settings
  add column free_enabled    boolean not null default false,
  add column free_min_cents  integer not null default 0 check (free_min_cents between 0 and 100000000),
  add column free_ufs        text[]  not null default '{}',
  add column free_method_ids uuid[]  not null default '{}';

create function private.valid_ufs() returns text[] language sql immutable as $$
  select array['AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO'];
$$;
alter table public.shipping_settings add constraint free_ufs_valid check (free_ufs <@ private.valid_ufs());

-- Estado pelo CEP (faixas oficiais dos Correios). null = CEP fora das faixas.
create function private.uf_of_cep(p_cep text) returns text language plpgsql immutable set search_path = '' as $$
declare n integer;
begin
  if coalesce(p_cep, '') !~ '^[0-9]{5}-?[0-9]{3}$' then return null; end if;
  n := left(replace(p_cep, '-', ''), 5)::integer;
  return case
    when n between  1000 and 19999 then 'SP' when n between 20000 and 28999 then 'RJ' when n between 29000 and 29999 then 'ES'
    when n between 30000 and 39999 then 'MG' when n between 40000 and 48999 then 'BA' when n between 49000 and 49999 then 'SE'
    when n between 50000 and 56999 then 'PE' when n between 57000 and 57999 then 'AL' when n between 58000 and 58999 then 'PB'
    when n between 59000 and 59999 then 'RN' when n between 60000 and 63999 then 'CE' when n between 64000 and 64999 then 'PI'
    when n between 65000 and 65999 then 'MA' when n between 66000 and 68899 then 'PA' when n between 68900 and 68999 then 'AP'
    when n between 69000 and 69299 then 'AM' when n between 69300 and 69399 then 'RR' when n between 69400 and 69899 then 'AM'
    when n between 69900 and 69999 then 'AC' when n between 70000 and 72799 then 'DF' when n between 72800 and 72999 then 'GO'
    when n between 73000 and 73699 then 'DF' when n between 73700 and 76799 then 'GO' when n between 76800 and 76999 then 'RO'
    when n between 77000 and 77999 then 'TO' when n between 78000 and 78899 then 'MT' when n between 79000 and 79999 then 'MS'
    when n between 80000 and 87999 then 'PR' when n between 88000 and 89999 then 'SC' when n between 90000 and 99999 then 'RS'
    else null end;
end;
$$;

create function private.free_shipping_applies(p_subtotal bigint, p_cep text, p_method_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select s.free_enabled and p_subtotal >= s.free_min_cents and p_method_id = any (s.free_method_ids)
                          and private.uf_of_cep(p_cep) = any (s.free_ufs)
                     from public.shipping_settings s where s.id), false);
$$;
revoke execute on function private.free_shipping_applies(bigint, text, uuid) from public, anon, authenticated;

create function public.save_free_shipping(p_enabled boolean, p_min_cents integer, p_ufs text[], p_method_ids uuid[])
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_admin();
  if p_min_cents is null or p_min_cents not between 0 and 100000000 then raise exception 'invalid_min' using errcode = '22023'; end if;
  if not (coalesce(p_ufs, '{}') <@ private.valid_ufs()) then raise exception 'invalid_ufs' using errcode = '22023'; end if;
  if exists (select 1 from unnest(coalesce(p_method_ids, '{}')) m
              where not exists (select 1 from public.shipping_methods x where x.id = m and x.kind <> 'pickup')) then
    raise exception 'invalid_methods' using errcode = '22023';
  end if;
  if p_enabled and (cardinality(coalesce(p_ufs, '{}')) = 0 or cardinality(coalesce(p_method_ids, '{}')) = 0) then
    raise exception 'free_needs_regions_and_methods' using errcode = '22023';
  end if;
  update public.shipping_settings
     set free_enabled = p_enabled, free_min_cents = p_min_cents,
         free_ufs = (select coalesce(array_agg(distinct u order by u), '{}') from unnest(coalesce(p_ufs, '{}')) u),
         free_method_ids = (select coalesce(array_agg(distinct m), '{}') from unnest(coalesce(p_method_ids, '{}')) m),
         updated_at = now()
   where id;
  perform private.write_audit('free_shipping_saved', 'shipping_settings', 'free',
    'success', jsonb_build_object('enabled', p_enabled, 'minCents', p_min_cents, 'ufs', to_jsonb(p_ufs)));
end;
$$;
revoke execute on function public.save_free_shipping(boolean, integer, text[], uuid[]) from public, anon;
grant execute on function public.save_free_shipping(boolean, integer, text[], uuid[]) to authenticated;

-- Cotação: igual à migração 13, mais o valor dos produtos e a regra de frete grátis (é informação pública).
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
  select coalesce(sum(coalesce(v.price_cents, 0)::bigint * (e ->> 'quantity')::integer), 0)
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

create or replace function private.create_store_order(p_items jsonb, p_method_id uuid, p_address_id uuid, p_quoted_cents integer, p_quoted_cep text)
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
  update public.orders set subtotal_cents = v_total, shipping_cents = v_method.price_cents where id = v_order.id;
  insert into public.order_status_history (order_id, to_status, note, actor) values (v_order.id, 'new', 'Pedido da loja, aguardando pagamento', v_uid);
  return jsonb_build_object('id', v_order.id, 'number', v_order.number, 'subtotalCents', v_total,
                            'shippingCents', v_method.price_cents, 'shippingName', v_method.name,
                            'totalCents', v_total + v_method.price_cents, 'items', v_lines);
end;
$$;
revoke execute on function private.create_store_order(jsonb, uuid, uuid, integer, text) from public, anon, authenticated;
