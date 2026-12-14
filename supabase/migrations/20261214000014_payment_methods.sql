-- RAMAZZONI — THE GALLERY — migração 14: formas de pagamento combinadas no atendimento.
-- Só configuração e registro no pedido: NENHUMA cobrança, cartão ou chave de gateway passa pelo banco.

create table public.payment_methods (
  id               uuid primary key default gen_random_uuid(),
  kind             text not null check (kind in ('pix', 'credit_card', 'debit_card', 'cash', 'bank_transfer', 'payment_link', 'other')),
  name             text not null check (char_length(name) between 2 and 60),
  instructions     text check (instructions is null or char_length(instructions) <= 500),
  max_installments integer not null default 1 check (max_installments between 1 and 12),
  active           boolean not null default true,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create trigger payment_methods_touch before update on public.payment_methods
  for each row execute function private.touch_updated_at();

alter table public.payment_methods enable row level security;
revoke all on public.payment_methods from anon, authenticated;
grant select on public.payment_methods to authenticated;
create policy payment_methods_admin_read on public.payment_methods for select to authenticated using ((select private.is_admin()));

-- Fotografia do nome no pedido: o histórico não muda se o método for editado ou excluído.
alter table public.orders add column payment_method text check (payment_method is null or char_length(payment_method) <= 60);

create function public.save_payment_method(
  p_id uuid, p_kind text, p_name text, p_instructions text, p_max_installments integer, p_active boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform private.require_admin();
  if p_id is null then
    if (select count(*) from public.payment_methods) >= 10 then
      raise exception 'method_limit' using errcode = '22023';
    end if;
    insert into public.payment_methods (kind, name, instructions, max_installments, active)
    values (p_kind, btrim(p_name), nullif(btrim(p_instructions), ''),
            case when p_kind in ('credit_card', 'payment_link') then p_max_installments else 1 end, p_active)
    returning id into v_id;
  else
    update public.payment_methods
       set kind = p_kind, name = btrim(p_name), instructions = nullif(btrim(p_instructions), ''),
           max_installments = case when p_kind in ('credit_card', 'payment_link') then p_max_installments else 1 end,
           active = p_active
     where id = p_id returning id into v_id;
    if v_id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  end if;
  perform private.write_audit('payment_method_saved', 'payment_methods', v_id::text);
  return v_id;
end;
$$;

create function public.delete_payment_method(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_admin();
  delete from public.payment_methods where id = p_id;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  perform private.write_audit('payment_method_deleted', 'payment_methods', p_id::text);
end;
$$;

-- p_method_id nulo limpa a forma de pagamento do pedido.
create function public.set_order_payment(p_order_id uuid, p_method_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_name text;
begin
  perform private.require_admin();
  if p_method_id is not null then
    select name into v_name from public.payment_methods where id = p_method_id and active;
    if v_name is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  end if;
  update public.orders set payment_method = v_name where id = p_order_id;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  perform private.write_audit('order_payment_set', 'orders', p_order_id::text);
end;
$$;

-- O que a loja pode mostrar: nome, tipo e parcelas. As instruções (ex.: chave Pix) ficam só no painel.
create function public.payment_options()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('name', name, 'kind', kind, 'maxInstallments', max_installments) order by created_at), '[]'::jsonb)
    from public.payment_methods where active;
$$;

revoke all on function public.save_payment_method(uuid, text, text, text, integer, boolean),
  public.delete_payment_method(uuid), public.set_order_payment(uuid, uuid), public.payment_options() from public, anon;
grant execute on function public.save_payment_method(uuid, text, text, text, integer, boolean),
  public.delete_payment_method(uuid), public.set_order_payment(uuid, uuid) to authenticated;
grant execute on function public.payment_options() to anon, authenticated;
