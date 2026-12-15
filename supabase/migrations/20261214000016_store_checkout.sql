-- RAMAZZONI — THE GALLERY — Fases 13/14, migração 16: compra na loja com pagamento pelo gateway.
-- O cliente logado cria o PRÓPRIO pedido: preço, estoque e frete vêm do banco, nunca do navegador.
-- A confirmação do pagamento só entra por gateway_confirm_payment, que exige uma chave guardada em
-- hash aqui e no servidor (BFF). Nenhuma credencial do gateway nem service_role passa pelo banco.

alter table public.orders
  add column payment_status text not null default 'none' check (payment_status in ('none', 'pending', 'approved')),
  add column payment_ref    text check (payment_ref is null or char_length(payment_ref) <= 64),
  add column paid_at        timestamptz;

create table private.gateway_key (
  id       boolean primary key default true check (id),
  key_hash bytea not null
);
revoke all on private.gateway_key from public, anon, authenticated;

-- Rodada uma vez por quem administra o banco (SQL Editor): select private.set_gateway_key($$valor$$);
create function private.set_gateway_key(p_key text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_key is null or char_length(p_key) < 32 then raise exception 'key_too_short' using errcode = '22023'; end if;
  insert into private.gateway_key (id, key_hash) values (true, sha256(convert_to(p_key, 'UTF8')))
  on conflict (id) do update set key_hash = excluded.key_hash;
end;
$$;
revoke execute on function private.set_gateway_key(text) from public, anon, authenticated;

create function private.check_gateway_key(p_key text) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from private.gateway_key where key_hash = sha256(convert_to(coalesce(p_key, ''), 'UTF8'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
end;
$$;
revoke execute on function private.check_gateway_key(text) from public, anon, authenticated;

-- Devolve as peças do pedido ao estoque (cancelamento ou pagamento não concluído).
create function private.restore_order_stock(p_order_id uuid, p_reason text, p_actor uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_item record;
  v_qty  integer;
begin
  for v_item in
    select variant_id, sum(quantity)::integer as quantity from public.order_items
     where order_id = p_order_id and variant_id is not null group by variant_id order by variant_id
  loop
    select quantity into v_qty from public.inventory where variant_id = v_item.variant_id for update;
    if found then
      update public.inventory set quantity = v_qty + v_item.quantity where variant_id = v_item.variant_id;
      insert into public.inventory_movements (variant_id, delta, quantity_after, reason, actor)
      values (v_item.variant_id, v_item.quantity, v_qty + v_item.quantity, p_reason, p_actor);
    end if;
  end loop;
end;
$$;
revoke execute on function private.restore_order_stock(uuid, text, uuid) from public, anon, authenticated;

-- p_items: [{"sku": "...", "quantity": n}]. Só peças PUBLICADAS e ativas, só frete fixo ou retirada
-- (frete dos Correios ainda não tem como ser conferido no banco). O estoque é baixado na mesma transação.
create function public.store_checkout_create(p_items jsonb, p_method_id uuid, p_address_id uuid)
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
  select * into v_method from public.shipping_methods where id = p_method_id and active and kind in ('fixed', 'pickup');
  if not found then raise exception 'shipping_method_invalid' using errcode = '22023'; end if;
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

-- O cliente desiste (ou o gateway falhou) antes de pagar: o pedido é cancelado e o estoque volta.
create function public.store_checkout_cancel(p_order_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid   uuid := private.require_account();
  v_order public.orders%rowtype;
begin
  select o.* into v_order from public.orders o join public.customers c on c.id = o.customer_id
   where o.id = p_order_id and c.auth_user_id = v_uid and o.channel = 'store' for update of o;
  if not found then raise exception 'order_not_found' using errcode = 'P0002'; end if;
  if v_order.status <> 'new' or v_order.payment_status <> 'pending' then raise exception 'invalid_transition' using errcode = '22023'; end if;
  perform private.restore_order_stock(v_order.id, 'Cancelamento do pedido #' || v_order.number || ' (cliente)', v_uid);
  update public.orders set status = 'cancelled' where id = v_order.id;
  insert into public.order_status_history (order_id, from_status, to_status, note, actor)
  values (v_order.id, 'new', 'cancelled', 'Cancelado pelo cliente antes do pagamento', v_uid);
end;
$$;

create function public.gateway_confirm_payment(p_key text, p_order_id uuid, p_ref text, p_amount_cents bigint)
returns text language plpgsql security definer set search_path = '' as $$
declare v_order public.orders%rowtype;
begin
  perform private.check_gateway_key(p_key);
  select * into v_order from public.orders where id = p_order_id and channel = 'store' for update;
  if not found then raise exception 'order_not_found' using errcode = 'P0002'; end if;
  if v_order.total_cents <> p_amount_cents then raise exception 'amount_mismatch' using errcode = '22023'; end if;
  if v_order.payment_status = 'approved' then return 'already'; end if;
  update public.orders set payment_status = 'approved', payment_ref = left(p_ref, 64), paid_at = now(),
         status = case when status = 'new' then 'paid'::public.order_status else status end
   where id = v_order.id;
  if v_order.status = 'new' then
    insert into public.order_status_history (order_id, from_status, to_status, note) values (v_order.id, 'new', 'paid', 'Pagamento aprovado (Mercado Pago)');
    return 'paid';
  end if;
  -- Pagamento chegou depois do cancelamento: o estoque já voltou; a equipe confere e devolve o valor.
  insert into public.order_status_history (order_id, from_status, to_status, note)
  values (v_order.id, v_order.status, v_order.status, 'ATENÇÃO: pagamento aprovado em pedido não novo. Conferir no Mercado Pago.');
  return 'late';
end;
$$;

create function public.gateway_expire_pending(p_key text, p_hours integer default 7) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_order record;
  v_n     integer := 0;
begin
  perform private.check_gateway_key(p_key);
  for v_order in
    select id, number from public.orders
     where channel = 'store' and status = 'new' and payment_status = 'pending'
       and created_at < now() - make_interval(hours => greatest(p_hours, 1))
     order by id for update
  loop
    perform private.restore_order_stock(v_order.id, 'Pagamento não concluído do pedido #' || v_order.number, null);
    update public.orders set status = 'cancelled' where id = v_order.id;
    insert into public.order_status_history (order_id, from_status, to_status, note)
    values (v_order.id, 'new', 'cancelled', 'Pagamento não concluído no prazo');
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

revoke execute on function public.store_checkout_create(jsonb, uuid, uuid), public.store_checkout_cancel(uuid),
  public.gateway_confirm_payment(text, uuid, text, bigint), public.gateway_expire_pending(text, integer) from public, anon;
grant execute on function public.store_checkout_create(jsonb, uuid, uuid), public.store_checkout_cancel(uuid) to authenticated;
grant execute on function public.gateway_confirm_payment(text, uuid, text, bigint), public.gateway_expire_pending(text, integer) to anon, authenticated;

-- O cliente passa a ver também se o pagamento foi aprovado.
create or replace function public.account_get()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_account();
  v_c   public.customers%rowtype;
  v_email text;
begin
  select email::text into v_email from auth.users where id = v_uid;
  select * into v_c from public.customers where auth_user_id = v_uid;
  if not found then
    return jsonb_build_object('email', v_email, 'profile', null, 'addresses', '[]'::jsonb, 'orders', '[]'::jsonb);
  end if;
  return jsonb_build_object(
    'email', v_email,
    'profile', jsonb_build_object('name', v_c.name, 'phone', v_c.phone, 'consentAt', v_c.consent_at),
    'addresses', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', a.id, 'recipient', a.recipient, 'cep', a.cep, 'street', a.street, 'number', a.number,
        'complement', a.complement, 'district', a.district, 'city', a.city, 'state', a.state) order by a.created_at), '[]'::jsonb)
      from public.customer_addresses a where a.customer_id = v_c.id),
    'orders', (select coalesce(jsonb_agg(jsonb_build_object(
        'number', o.number, 'status', o.status, 'paymentStatus', o.payment_status, 'createdAt', o.created_at,
        'shippingCents', o.shipping_cents, 'totalCents', o.total_cents, 'trackingCode', o.tracking_code,
        'items', (select coalesce(jsonb_agg(jsonb_build_object(
            'name', i.product_name, 'color', i.color_name, 'size', i.size, 'quantity', i.quantity,
            'unitPriceCents', i.unit_price_cents) order by i.id), '[]'::jsonb)
          from public.order_items i where i.order_id = o.id)) order by o.created_at desc), '[]'::jsonb)
      from public.orders o where o.customer_id = v_c.id)
  );
end;
$$;
