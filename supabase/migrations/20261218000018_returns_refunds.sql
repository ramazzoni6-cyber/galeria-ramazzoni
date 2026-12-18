-- RAMAZZONI — THE GALLERY — migração 18: cancelamento, devolução em 7 dias e reembolso.
-- O cliente PEDE; só o administrador aprova. O dinheiro volta pelo Mercado Pago, chamado pelo servidor (BFF),
-- e o pedido só vira "reembolsado" por gateway_mark_refunded, que exige a chave do servidor.

alter table public.orders drop constraint orders_payment_status_check;
alter table public.orders
  add constraint orders_payment_status_check check (payment_status in ('none', 'pending', 'approved', 'refunded')),
  add column delivered_at timestamptz,
  add column refunded_at  timestamptz;
update public.orders o set delivered_at = (select max(h.at) from public.order_status_history h where h.order_id = o.id and h.to_status = 'delivered')
 where o.status = 'delivered';

create table public.order_returns (
  order_id     uuid primary key references public.orders (id) on delete cascade,
  kind         text not null check (kind in ('cancel', 'return')),
  status       text not null default 'requested' check (status in ('requested', 'received', 'rejected', 'refunded')),
  reason       text check (reason is null or char_length(reason) <= 300),
  message      text check (message is null or char_length(message) <= 500),
  restock      boolean not null default false,
  requested_at timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create trigger order_returns_touch before update on public.order_returns
  for each row execute function private.touch_updated_at();
alter table public.order_returns enable row level security;
revoke all on public.order_returns from anon, authenticated;
grant select on public.order_returns to authenticated;
create policy order_returns_admin_read on public.order_returns for select to authenticated using ((select private.is_admin()));

-- Marca a data de entrega, que abre os 7 dias, e impede que um aviso atrasado desfaça um reembolso.
-- Se a peça saiu com um cancelamento em aberto, o pedido do cliente passa a ser uma devolução.
create function private.orders_before_update() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.payment_status = 'refunded' then new.payment_status := 'refunded'; end if;
  if new.status is distinct from old.status then
    if new.status = 'delivered' then new.delivered_at := now(); end if;
    if new.status = 'shipped' then
      update public.order_returns set kind = 'return' where order_id = new.id and kind = 'cancel' and status = 'requested';
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function private.orders_before_update() from public, anon, authenticated;
create trigger orders_returns_guard before update on public.orders
  for each row execute function private.orders_before_update();

-- Último dia para pedir a devolução: 7 dias corridos depois do dia da entrega, no horário de Brasília.
create function private.return_deadline(p_delivered timestamptz) returns date
language sql stable set search_path = '' as $$
  select (p_delivered at time zone 'America/Sao_Paulo')::date + 7;
$$;

create function private.return_kind(p_order public.orders) returns text
language sql stable set search_path = '' as $$
  select case
    when p_order.payment_status <> 'approved' then null
    when p_order.status in ('paid', 'preparing') then 'cancel'
    when p_order.status = 'shipped' then 'return'
    when p_order.status = 'delivered'
     and (now() at time zone 'America/Sao_Paulo')::date <= coalesce(private.return_deadline(p_order.delivered_at), 'infinity'::date) then 'return'
  end;
$$;
revoke execute on function private.return_deadline(timestamptz), private.return_kind(public.orders) from public, anon, authenticated;

create function public.account_request_return(p_number bigint, p_reason text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_uid   uuid := private.require_account();
  v_order public.orders%rowtype;
  v_kind  text;
begin
  select o.* into v_order from public.orders o join public.customers c on c.id = o.customer_id
   where o.number = p_number and c.auth_user_id = v_uid for update of o;
  if not found then raise exception 'order_not_found' using errcode = 'P0002'; end if;
  if exists (select 1 from public.order_returns where order_id = v_order.id) then
    raise exception 'return_exists' using errcode = '22023';
  end if;
  v_kind := private.return_kind(v_order);
  if v_kind is null then raise exception 'return_not_allowed' using errcode = '22023'; end if;
  insert into public.order_returns (order_id, kind, reason) values (v_order.id, v_kind, nullif(btrim(left(p_reason, 300)), ''));
  insert into public.order_status_history (order_id, from_status, to_status, note, actor)
  values (v_order.id, v_order.status, v_order.status,
          case v_kind when 'cancel' then 'Cliente pediu o cancelamento' else 'Cliente pediu a devolução' end, v_uid);
  return v_kind;
end;
$$;

-- p_action: 'message' (só recado ao cliente), 'received' (peça chegou) ou 'rejected' (exige explicação).
create function public.set_order_return(p_order_id uuid, p_action text, p_message text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_ret    public.order_returns%rowtype;
  v_status public.order_status;
  v_msg    text := nullif(btrim(p_message), '');
begin
  perform private.require_admin();
  select status into v_status from public.orders where id = p_order_id for update;
  select * into v_ret from public.order_returns where order_id = p_order_id for update;
  if not found then raise exception 'return_not_found' using errcode = 'P0002'; end if;
  if p_action is null or p_action not in ('message', 'received', 'rejected') then raise exception 'invalid_action' using errcode = '22023'; end if;
  if v_ret.status not in ('requested', 'received')
     or (p_action = 'received' and (v_ret.kind <> 'return' or v_ret.status <> 'requested')) then
    raise exception 'invalid_transition' using errcode = '22023';
  end if;
  if p_action <> 'received' and v_msg is null then raise exception 'message_required' using errcode = '22023'; end if;
  update public.order_returns
     set status = case when p_action = 'message' then status else p_action end, message = coalesce(v_msg, message)
   where order_id = p_order_id;
  if p_action <> 'message' then
    insert into public.order_status_history (order_id, from_status, to_status, note, actor)
    values (p_order_id, v_status, v_status, case p_action when 'received' then 'Peça devolvida recebida' else 'Pedido do cliente recusado' end, (select auth.uid()));
  end if;
  perform private.write_audit('order_return_' || p_action, 'orders', p_order_id::text);
end;
$$;

-- Confere se o pedido pode ser reembolsado ANTES de o servidor chamar o Mercado Pago. Depois do envio,
-- só com a peça devolvida e recebida. p_restock: a peça voltou boa para vender.
create function public.order_refund_begin(p_order_id uuid, p_restock boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_order public.orders%rowtype;
  v_ret   public.order_returns%rowtype;
begin
  perform private.require_admin();
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception 'order_not_found' using errcode = 'P0002'; end if;
  if v_order.payment_status <> 'approved' or v_order.payment_ref is null then raise exception 'refund_not_allowed' using errcode = '22023'; end if;
  if v_order.status in ('shipped', 'delivered') then
    select * into v_ret from public.order_returns where order_id = p_order_id for update;
    if not found or v_ret.status <> 'received' then raise exception 'return_not_received' using errcode = '22023'; end if;
    update public.order_returns set restock = coalesce(p_restock, false) where order_id = p_order_id;
  end if;
  perform private.write_audit('order_refund_requested', 'orders', p_order_id::text);
  return jsonb_build_object('number', v_order.number, 'ref', v_order.payment_ref, 'totalCents', v_order.total_cents);
end;
$$;

-- Chamada depois de o Mercado Pago confirmar o estorno (pelo painel ou pelo aviso). Repetir é inofensivo.
create function public.gateway_mark_refunded(p_key text, p_order_id uuid, p_ref text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_order   public.orders%rowtype;
  v_restock boolean;
begin
  perform private.check_gateway_key(p_key);
  select * into v_order from public.orders where id = p_order_id and channel = 'store' for update;
  if not found then raise exception 'order_not_found' using errcode = 'P0002'; end if;
  if v_order.payment_ref is distinct from p_ref then raise exception 'ref_mismatch' using errcode = '22023'; end if;
  if v_order.payment_status = 'refunded' then return 'already'; end if;

  -- Antes do envio a peça nunca saiu: volta sempre. Cancelado já devolveu. Depois do envio, só se marcado.
  v_restock := v_order.status in ('new', 'paid', 'preparing')
    or (v_order.status in ('shipped', 'delivered')
        and exists (select 1 from public.order_returns where order_id = p_order_id and status = 'received' and restock));
  if v_restock then
    perform private.restore_order_stock(p_order_id, 'Reembolso do pedido #' || v_order.number, (select auth.uid()));
  end if;
  update public.orders set payment_status = 'refunded', refunded_at = now(), status = 'cancelled' where id = p_order_id;
  update public.order_returns set status = 'refunded' where order_id = p_order_id;
  insert into public.order_status_history (order_id, from_status, to_status, note, actor)
  values (p_order_id, v_order.status, 'cancelled',
          'Pagamento devolvido (Mercado Pago)' || case when v_restock then '; peças de volta ao estoque' else '' end, (select auth.uid()));
  return 'refunded';
end;
$$;

revoke execute on function public.account_request_return(bigint, text), public.set_order_return(uuid, text, text),
  public.order_refund_begin(uuid, boolean), public.gateway_mark_refunded(text, uuid, text) from public, anon;
grant execute on function public.account_request_return(bigint, text), public.set_order_return(uuid, text, text),
  public.order_refund_begin(uuid, boolean) to authenticated;
grant execute on function public.gateway_mark_refunded(text, uuid, text) to anon, authenticated;

-- A conta do cliente passa a mostrar o que ele pode pedir e o andamento.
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
        'deliveredAt', o.delivered_at, 'refundedAt', o.refunded_at,
        -- O que o cliente pode pedir agora: 'cancel' (antes do envio), 'return' (até 7 dias da entrega) ou nulo.
        'canReturn', case when r.order_id is null then private.return_kind(o) end,
        'returnUntil', case when o.status = 'delivered' then private.return_deadline(o.delivered_at) end,
        'return', case when r.order_id is not null then jsonb_build_object(
            'kind', r.kind, 'status', r.status, 'message', r.message, 'requestedAt', r.requested_at) end,
        'items', (select coalesce(jsonb_agg(jsonb_build_object(
            'name', i.product_name, 'color', i.color_name, 'size', i.size, 'quantity', i.quantity,
            'unitPriceCents', i.unit_price_cents) order by i.id), '[]'::jsonb)
          from public.order_items i where i.order_id = o.id)) order by o.created_at desc), '[]'::jsonb)
      from public.orders o left join public.order_returns r on r.order_id = o.id where o.customer_id = v_c.id)
  );
end;
$$;

-- Não apaga a conta com devolução em aberto; ao apagar, o texto livre da devolução também sai.
create or replace function public.account_delete()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_account();
  v_cid uuid;
begin
  if exists (select 1 from public.user_roles where user_id = v_uid) then
    raise exception 'staff_account' using errcode = '22023';
  end if;
  select id into v_cid from public.customers where auth_user_id = v_uid for update;
  -- Pedido em andamento ainda precisa do nome e do endereço para ser entregue.
  if exists (select 1 from public.orders where customer_id = v_cid and status in ('new', 'paid', 'preparing'))
     or exists (select 1 from public.order_returns r join public.orders o on o.id = r.order_id
                 where o.customer_id = v_cid and r.status in ('requested', 'received')) then
    raise exception 'open_orders' using errcode = '22023';
  end if;
  if v_cid is not null then
    if exists (select 1 from public.orders where customer_id = v_cid) then
      delete from public.customer_addresses where customer_id = v_cid;
      update public.customers
         set name = 'Cliente removido', email = null, phone = null, notes = null, consent_at = null
       where id = v_cid;
      update public.order_returns set reason = null, message = null
       where order_id in (select id from public.orders where customer_id = v_cid);
      update public.orders set shipping_address = null where customer_id = v_cid and status in ('delivered', 'cancelled');
    else
      delete from public.customers where id = v_cid;
    end if;
  end if;
  perform private.write_audit('account_deleted', 'customers', v_cid::text);
  delete from auth.users where id = v_uid;
end;
$$;
