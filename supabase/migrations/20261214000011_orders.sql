-- RAMAZZONI — THE GALLERY — Fase 10 / migração 11: clientes, pedidos e relatórios.
-- Contém dados pessoais: leitura SOMENTE para administrador com MFA (aal2). Ninguém escreve direto nas
-- tabelas; toda mudança passa por RPC que confere o perfil, valida e audita (sem dados pessoais no log).

create type public.order_status as enum ('new', 'paid', 'preparing', 'shipped', 'delivered', 'cancelled');
create type public.order_channel as enum ('manual', 'whatsapp', 'store');

create table public.customers (
  id           uuid primary key default gen_random_uuid(),
  -- Preenchido quando existir conta do cliente na loja (fase 11).
  auth_user_id uuid unique references auth.users (id) on delete set null,
  name         text not null check (char_length(name) between 2 and 120),
  email        text check (email is null or (char_length(email) <= 254 and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  phone        text check (phone is null or phone ~ '^\+?[0-9 ()-]{8,20}$'),
  notes        text check (notes is null or char_length(notes) <= 1000),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create trigger customers_touch before update on public.customers
  for each row execute function private.touch_updated_at();

create table public.orders (
  id               uuid primary key default gen_random_uuid(),
  number           bigint generated always as identity unique,
  customer_id      uuid not null references public.customers (id) on delete restrict,
  status           public.order_status not null default 'new',
  channel          public.order_channel not null default 'manual',
  subtotal_cents   bigint not null check (subtotal_cents >= 0),
  shipping_cents   integer not null default 0 check (shipping_cents between 0 and 10000000),
  total_cents      bigint generated always as (subtotal_cents + shipping_cents) stored,
  shipping_address text check (shipping_address is null or char_length(shipping_address) <= 500),
  tracking_code    text check (tracking_code is null or tracking_code ~ '^[A-Z0-9]{8,30}$'),
  notes            text check (notes is null or char_length(notes) <= 1000),
  created_by       uuid references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index orders_created_idx on public.orders (created_at desc);
create index orders_customer_idx on public.orders (customer_id);
create trigger orders_touch before update on public.orders
  for each row execute function private.touch_updated_at();

-- Itens guardam uma FOTOGRAFIA do produto: o pedido não muda se o catálogo mudar.
create table public.order_items (
  id               bigint generated always as identity primary key,
  order_id         uuid not null references public.orders (id) on delete cascade,
  variant_id       uuid references public.product_variants (id) on delete set null,
  product_name     text not null,
  color_name       text not null,
  size             text not null,
  sku              text not null,
  quantity         integer not null check (quantity between 1 and 100),
  unit_price_cents integer not null check (unit_price_cents between 0 and 10000000)
);
create index order_items_order_idx on public.order_items (order_id);

create table public.order_status_history (
  id          bigint generated always as identity primary key,
  order_id    uuid not null references public.orders (id) on delete cascade,
  from_status public.order_status,
  to_status   public.order_status not null,
  note        text check (note is null or char_length(note) <= 300),
  actor       uuid,
  at          timestamptz not null default now()
);
create index order_status_history_order_idx on public.order_status_history (order_id, id);

alter table public.customers            enable row level security;
alter table public.orders               enable row level security;
alter table public.order_items          enable row level security;
alter table public.order_status_history enable row level security;
revoke all on public.customers, public.orders, public.order_items, public.order_status_history from anon, authenticated;
grant select on public.customers, public.orders, public.order_items, public.order_status_history to authenticated;
create policy customers_admin_read on public.customers for select to authenticated using ((select private.is_admin()));
create policy orders_admin_read on public.orders for select to authenticated using ((select private.is_admin()));
create policy order_items_admin_read on public.order_items for select to authenticated using ((select private.is_admin()));
create policy order_history_admin_read on public.order_status_history for select to authenticated using ((select private.is_admin()));

create function public.save_customer(p_id uuid, p_name text, p_email text, p_phone text, p_notes text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  perform private.require_admin();
  if p_id is null then
    insert into public.customers (name, email, phone, notes)
    values (btrim(p_name), nullif(btrim(p_email), ''), nullif(btrim(p_phone), ''), nullif(btrim(p_notes), ''))
    returning id into v_id;
  else
    update public.customers
       set name = btrim(p_name), email = nullif(btrim(p_email), ''),
           phone = nullif(btrim(p_phone), ''), notes = nullif(btrim(p_notes), '')
     where id = p_id
     returning id into v_id;
    if v_id is null then raise exception 'customer_not_found' using errcode = 'P0002'; end if;
  end if;
  perform private.write_audit('save_customer', 'customers', v_id::text);
  return v_id;
end;
$$;

-- p_items: [{"variantId": uuid, "quantity": n, "unitPriceCents": n|null}]. Sem preço informado vale o do
-- catálogo. O estoque é baixado aqui, na mesma transação: se faltar um item, nada é gravado.
create function public.create_order(
  p_customer_id uuid, p_channel public.order_channel, p_items jsonb,
  p_shipping_cents integer, p_address text, p_notes text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order  public.orders%rowtype;
  v_item   record;
  v_var    public.product_variants%rowtype;
  v_name   text;
  v_qty    integer;
  v_price  integer;
  v_total  bigint := 0;
begin
  perform private.require_admin();
  if not exists (select 1 from public.customers where id = p_customer_id) then
    raise exception 'customer_not_found' using errcode = 'P0002';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 50 then
    raise exception 'invalid_items' using errcode = '22023';
  end if;

  insert into public.orders (customer_id, channel, subtotal_cents, shipping_cents, shipping_address, notes, created_by)
  values (p_customer_id, p_channel, 0, coalesce(p_shipping_cents, 0), nullif(btrim(p_address), ''),
          nullif(btrim(p_notes), ''), (select auth.uid()))
  returning * into v_order;

  -- Ordem fixa por variante: evita bloqueio mútuo entre dois pedidos simultâneos.
  for v_item in
    select (x ->> 'variantId')::uuid as variant_id, (x ->> 'quantity')::integer as quantity,
           (x ->> 'unitPriceCents')::integer as unit_price
      from jsonb_array_elements(p_items) x
     order by 1
  loop
    if v_item.quantity is null or v_item.quantity not between 1 and 100 then
      raise exception 'invalid_items' using errcode = '22023';
    end if;
    select * into v_var from public.product_variants where id = v_item.variant_id and active;
    if not found then raise exception 'variant_not_found' using errcode = 'P0002'; end if;
    v_price := coalesce(v_item.unit_price, v_var.price_cents);
    if v_price is null then raise exception 'price_required' using errcode = '22023'; end if;

    select quantity into v_qty from public.inventory where variant_id = v_var.id for update;
    if coalesce(v_qty, 0) < v_item.quantity then
      raise exception 'insufficient_stock' using errcode = '23514';
    end if;
    update public.inventory set quantity = v_qty - v_item.quantity where variant_id = v_var.id;
    insert into public.inventory_movements (variant_id, delta, quantity_after, reason, actor)
    values (v_var.id, -v_item.quantity, v_qty - v_item.quantity, 'Pedido #' || v_order.number, (select auth.uid()));

    select r.name into v_name
      from public.product_revisions r join public.products p on p.id = r.product_id
     where p.id = v_var.product_id
     order by (r.id is not distinct from p.published_revision_id) desc, r.revision_no desc
     limit 1;

    insert into public.order_items (order_id, variant_id, product_name, color_name, size, sku, quantity, unit_price_cents)
    values (v_order.id, v_var.id, coalesce(v_name, v_var.sku), v_var.color_name, v_var.size, v_var.sku, v_item.quantity, v_price);
    v_total := v_total + v_price::bigint * v_item.quantity;
  end loop;

  update public.orders set subtotal_cents = v_total where id = v_order.id;
  insert into public.order_status_history (order_id, to_status, actor) values (v_order.id, 'new', (select auth.uid()));
  perform private.write_audit('create_order', 'orders', v_order.id::text);
  return jsonb_build_object('id', v_order.id, 'number', v_order.number);
end;
$$;

create function public.set_order_status(p_order_id uuid, p_status public.order_status, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_from   public.order_status;
  v_number bigint;
  v_item   record;
  v_qty    integer;
begin
  perform private.require_admin();
  select status, number into v_from, v_number from public.orders where id = p_order_id for update;
  if not found then raise exception 'order_not_found' using errcode = 'P0002'; end if;
  if not (
    (v_from = 'new' and p_status in ('paid', 'preparing', 'cancelled')) or
    (v_from = 'paid' and p_status in ('preparing', 'cancelled')) or
    (v_from = 'preparing' and p_status in ('shipped', 'cancelled')) or
    (v_from = 'shipped' and p_status in ('delivered', 'cancelled'))
  ) then
    raise exception 'invalid_transition' using errcode = '22023';
  end if;

  -- Cancelar antes do envio devolve as peças ao estoque. Depois de enviado, a volta é conferida à mão.
  if p_status = 'cancelled' and v_from <> 'shipped' then
    for v_item in
      select variant_id, sum(quantity)::integer as quantity from public.order_items
       where order_id = p_order_id and variant_id is not null group by variant_id order by variant_id
    loop
      select quantity into v_qty from public.inventory where variant_id = v_item.variant_id for update;
      if found then
        update public.inventory set quantity = v_qty + v_item.quantity where variant_id = v_item.variant_id;
        insert into public.inventory_movements (variant_id, delta, quantity_after, reason, actor)
        values (v_item.variant_id, v_item.quantity, v_qty + v_item.quantity, 'Cancelamento do pedido #' || v_number, (select auth.uid()));
      end if;
    end loop;
  end if;

  update public.orders set status = p_status where id = p_order_id;
  insert into public.order_status_history (order_id, from_status, to_status, note, actor)
  values (p_order_id, v_from, p_status, nullif(btrim(p_note), ''), (select auth.uid()));
  perform private.write_audit('set_order_status', 'orders', p_order_id::text, 'success',
                              jsonb_build_object('from', v_from, 'to', p_status));
end;
$$;

create function public.set_order_tracking(p_order_id uuid, p_tracking text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_admin();
  update public.orders set tracking_code = nullif(upper(btrim(p_tracking)), '') where id = p_order_id;
  if not found then raise exception 'order_not_found' using errcode = 'P0002'; end if;
  perform private.write_audit('set_order_tracking', 'orders', p_order_id::text);
end;
$$;

-- Relatório por período (datas no horário de São Paulo). Cancelados contam à parte e não somam receita.
create function public.order_report(p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_start timestamptz := p_from::timestamp at time zone 'America/Sao_Paulo';
  v_end   timestamptz := (p_to + 1)::timestamp at time zone 'America/Sao_Paulo';
begin
  perform private.require_admin();
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then
    raise exception 'invalid_period' using errcode = '22023';
  end if;
  return (
    with o as (select * from public.orders where created_at >= v_start and created_at < v_end),
         ok as (select * from o where status <> 'cancelled')
    select jsonb_build_object(
      'orders', (select count(*) from ok),
      'cancelled', (select count(*) from o where status = 'cancelled'),
      'productsCents', (select coalesce(sum(subtotal_cents), 0) from ok),
      'shippingCents', (select coalesce(sum(shipping_cents), 0) from ok),
      'totalCents', (select coalesce(sum(total_cents), 0) from ok),
      'byStatus', (select coalesce(jsonb_object_agg(status, n), '{}'::jsonb)
                     from (select status, count(*) as n from o group by status) s),
      'topItems', (select coalesce(jsonb_agg(t order by t.quantity desc, t.sku), '[]'::jsonb)
                     from (select i.sku, max(i.product_name) as name, sum(i.quantity) as quantity,
                                  sum(i.quantity * i.unit_price_cents) as cents
                             from public.order_items i join ok on ok.id = i.order_id
                            group by i.sku order by 3 desc, i.sku limit 10) t)
    )
  );
end;
$$;

revoke execute on function public.save_customer(uuid, text, text, text, text) from public, anon;
revoke execute on function public.create_order(uuid, public.order_channel, jsonb, integer, text, text) from public, anon;
revoke execute on function public.set_order_status(uuid, public.order_status, text) from public, anon;
revoke execute on function public.set_order_tracking(uuid, text) from public, anon;
revoke execute on function public.order_report(date, date) from public, anon;
grant execute on function public.save_customer(uuid, text, text, text, text) to authenticated;
grant execute on function public.create_order(uuid, public.order_channel, jsonb, integer, text, text) to authenticated;
grant execute on function public.set_order_status(uuid, public.order_status, text) to authenticated;
grant execute on function public.set_order_tracking(uuid, text) to authenticated;
grant execute on function public.order_report(date, date) to authenticated;
