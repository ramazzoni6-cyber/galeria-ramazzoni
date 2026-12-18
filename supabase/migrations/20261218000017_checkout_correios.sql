-- RAMAZZONI — THE GALLERY — migração 17: pagar frete dos Correios pelo site.
-- O banco não fala com os Correios: quem calcula é o servidor (BFF), que prova quem é com a chave do gateway.
-- O cliente sozinho continua limitado a frete fixo ou retirada e nunca informa o preço do frete.

-- Mesmo corpo da migração 16; p_quoted_cents nulo = frete fixo/retirada, preenchido = só Correios.
create function private.create_store_order(p_items jsonb, p_method_id uuid, p_address_id uuid, p_quoted_cents integer, p_quoted_cep text)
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

  update public.orders set subtotal_cents = v_total where id = v_order.id;
  insert into public.order_status_history (order_id, to_status, note, actor) values (v_order.id, 'new', 'Pedido da loja, aguardando pagamento', v_uid);
  return jsonb_build_object('id', v_order.id, 'number', v_order.number, 'subtotalCents', v_total,
                            'shippingCents', v_method.price_cents, 'shippingName', v_method.name,
                            'totalCents', v_total + v_method.price_cents, 'items', v_lines);
end;
$$;
revoke execute on function private.create_store_order(jsonb, uuid, uuid, integer, text) from public, anon, authenticated;

create or replace function public.store_checkout_create(p_items jsonb, p_method_id uuid, p_address_id uuid)
returns jsonb language sql security definer set search_path = '' as $$
  select private.create_store_order(p_items, p_method_id, p_address_id, null, null);
$$;

create function public.store_checkout_create_quoted(
  p_key text, p_items jsonb, p_method_id uuid, p_address_id uuid, p_shipping_cents integer, p_cep text)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform private.check_gateway_key(p_key);
  if p_shipping_cents is null then raise exception 'shipping_method_invalid' using errcode = '22023'; end if;
  return private.create_store_order(p_items, p_method_id, p_address_id, p_shipping_cents, p_cep);
end;
$$;
revoke execute on function public.store_checkout_create_quoted(text, jsonb, uuid, uuid, integer, text) from public, anon;
grant execute on function public.store_checkout_create_quoted(text, jsonb, uuid, uuid, integer, text) to authenticated;
