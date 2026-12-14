-- RAMAZZONI — THE GALLERY — Fase 11 / migração 12: conta do cliente na loja.
-- O cliente é um usuário do Auth SEM linha em user_roles: não passa em is_staff()/is_admin() e, portanto,
-- não acessa nada do painel. Ele também não recebe GRANT em tabela alguma: só chama as RPCs account_*,
-- que sempre filtram pelo próprio auth.uid() (nenhuma recebe o id do cliente como parâmetro).

alter table public.customers add column consent_at timestamptz;

create table public.customer_addresses (
  id          uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers (id) on delete cascade,
  recipient   text not null check (char_length(recipient) between 2 and 120),
  cep         text not null check (cep ~ '^[0-9]{8}$'),
  street      text not null check (char_length(street) between 2 and 120),
  number      text not null check (char_length(number) between 1 and 20),
  complement  text check (complement is null or char_length(complement) <= 60),
  district    text not null check (char_length(district) between 2 and 80),
  city        text not null check (char_length(city) between 2 and 80),
  state       text not null check (state ~ '^[A-Z]{2}$'),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index customer_addresses_customer_idx on public.customer_addresses (customer_id);
create trigger customer_addresses_touch before update on public.customer_addresses
  for each row execute function private.touch_updated_at();
alter table public.customer_addresses enable row level security;
revoke all on public.customer_addresses from anon, authenticated;
grant select on public.customer_addresses to authenticated;
create policy customer_addresses_admin_read on public.customer_addresses
  for select to authenticated using ((select private.is_admin()));

-- Exige login com e-mail CONFIRMADO. Devolve o auth.uid().
create function private.require_account()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null or not exists (select 1 from auth.users u where u.id = v_uid and u.email_confirmed_at is not null) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return v_uid;
end;
$$;
revoke execute on function private.require_account() from public, anon, authenticated;

create function public.account_get()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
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
    -- Observações e histórico são internos da loja e não vão para o cliente.
    'orders', (select coalesce(jsonb_agg(jsonb_build_object(
        'number', o.number, 'status', o.status, 'createdAt', o.created_at, 'shippingCents', o.shipping_cents,
        'totalCents', o.total_cents, 'trackingCode', o.tracking_code,
        'items', (select coalesce(jsonb_agg(jsonb_build_object(
            'name', i.product_name, 'color', i.color_name, 'size', i.size, 'quantity', i.quantity,
            'unitPriceCents', i.unit_price_cents) order by i.id), '[]'::jsonb)
          from public.order_items i where i.order_id = o.id)) order by o.created_at desc), '[]'::jsonb)
      from public.orders o where o.customer_id = v_c.id)
  );
end;
$$;

create function public.account_save_profile(p_name text, p_phone text, p_accept_privacy boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_account();
begin
  update public.customers set name = btrim(p_name), phone = nullif(btrim(p_phone), '') where auth_user_id = v_uid;
  if found then return; end if;
  if p_accept_privacy is not true then
    raise exception 'consent_required' using errcode = '22023';
  end if;
  -- Não vincula a cadastros feitos pela equipe com o mesmo e-mail: um e-mail digitado errado no balcão
  -- entregaria pedidos e endereço de outra pessoa.
  insert into public.customers (auth_user_id, name, email, phone, consent_at)
  select v_uid, btrim(p_name), u.email::text, nullif(btrim(p_phone), ''), now() from auth.users u where u.id = v_uid;
end;
$$;

create function public.account_save_address(
  p_id uuid, p_recipient text, p_cep text, p_street text, p_number text,
  p_complement text, p_district text, p_city text, p_state text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_account();
  v_cid uuid;
  v_id  uuid;
begin
  select id into v_cid from public.customers where auth_user_id = v_uid for update;
  if v_cid is null then raise exception 'profile_required' using errcode = '22023'; end if;
  if p_id is null then
    if (select count(*) from public.customer_addresses where customer_id = v_cid) >= 5 then
      raise exception 'address_limit' using errcode = '22023';
    end if;
    insert into public.customer_addresses (customer_id, recipient, cep, street, number, complement, district, city, state)
    values (v_cid, btrim(p_recipient), p_cep, btrim(p_street), btrim(p_number), nullif(btrim(p_complement), ''),
            btrim(p_district), btrim(p_city), upper(btrim(p_state)))
    returning id into v_id;
  else
    update public.customer_addresses
       set recipient = btrim(p_recipient), cep = p_cep, street = btrim(p_street), number = btrim(p_number),
           complement = nullif(btrim(p_complement), ''), district = btrim(p_district), city = btrim(p_city),
           state = upper(btrim(p_state))
     where id = p_id and customer_id = v_cid
     returning id into v_id;
    if v_id is null then raise exception 'address_not_found' using errcode = 'P0002'; end if;
  end if;
  return v_id;
end;
$$;

create function public.account_delete_address(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_account();
begin
  delete from public.customer_addresses a using public.customers c
   where a.id = p_id and a.customer_id = c.id and c.auth_user_id = v_uid;
  if not found then raise exception 'address_not_found' using errcode = 'P0002'; end if;
end;
$$;

-- Exclusão pedida pelo titular (LGPD). Pedidos já feitos são mantidos (obrigação fiscal), ligados a um
-- cadastro anonimizado; sem pedidos, o cadastro é apagado. Contas da equipe não se excluem por aqui.
create function public.account_delete()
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
  if exists (select 1 from public.orders where customer_id = v_cid and status in ('new', 'paid', 'preparing')) then
    raise exception 'open_orders' using errcode = '22023';
  end if;
  if v_cid is not null then
    if exists (select 1 from public.orders where customer_id = v_cid) then
      delete from public.customer_addresses where customer_id = v_cid;
      update public.customers
         set name = 'Cliente removido', email = null, phone = null, notes = null, consent_at = null
       where id = v_cid;
      update public.orders set shipping_address = null where customer_id = v_cid and status in ('delivered', 'cancelled');
    else
      delete from public.customers where id = v_cid;
    end if;
  end if;
  perform private.write_audit('account_deleted', 'customers', v_cid::text);
  delete from auth.users where id = v_uid;
end;
$$;

revoke execute on function public.account_get() from public, anon;
revoke execute on function public.account_save_profile(text, text, boolean) from public, anon;
revoke execute on function public.account_save_address(uuid, text, text, text, text, text, text, text, text) from public, anon;
revoke execute on function public.account_delete_address(uuid) from public, anon;
revoke execute on function public.account_delete() from public, anon;
grant execute on function public.account_get() to authenticated;
grant execute on function public.account_save_profile(text, text, boolean) to authenticated;
grant execute on function public.account_save_address(uuid, text, text, text, text, text, text, text, text) to authenticated;
grant execute on function public.account_delete_address(uuid) to authenticated;
grant execute on function public.account_delete() to authenticated;
