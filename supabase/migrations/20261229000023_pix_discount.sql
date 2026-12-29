-- Desconto no Pix (migração 23).
-- * O administrador define o % em payment_settings.pix_discount_percent (0 a 30; 0 = sem desconto).
-- * A loja lê, sem login, as formas de pagamento ativas e o % do Pix (store_payment_display).
-- * No pedido, o cliente escolhe 'pix' ou 'card'. No Pix, o desconto vale sobre o valor dos PRODUTOS
--   (já com oferta relâmpago e cupom de produto), nunca sobre o frete, e soma em discount_cents
--   (pix_discount_cents guarda a parte do Pix). O total continua subtotal + frete - desconto.
-- * A função principal do pedido (create_store_order) não muda: o Pix é aplicado logo depois, na
--   mesma transação, pelas funções públicas de checkout.

alter table public.orders
  add column payment_choice text check (payment_choice is null or payment_choice in ('pix', 'card')),
  add column pix_discount_cents bigint not null default 0 check (pix_discount_cents >= 0);

-- % do Pix em vigor: só quando a forma "Pix" está ativa. Sem configuração = 0.
create function private.pix_discount_percent() returns numeric
language sql stable security definer set search_path = '' as $$
  select case when exists (select 1 from public.payment_methods where kind = 'pix' and active)
              then coalesce((select pix_discount_percent from public.payment_settings where id = 1), 0)
              else 0 end;
$$;
revoke execute on function private.pix_discount_percent() from public, anon, authenticated;

-- Desconto do Pix em centavos sobre a base de produtos (arredonda para baixo: nunca a mais).
create function private.pix_discount_cents(p_base bigint) returns bigint
language sql stable security definer set search_path = '' as $$
  select greatest(0, floor(greatest(p_base, 0) * private.pix_discount_percent() / 100))::bigint;
$$;
revoke execute on function private.pix_discount_cents(bigint) from public, anon, authenticated;

-- Para a loja (sem login): formas ativas (nome, tipo, parcelas) e o % do Pix. Nunca chave Pix nem instruções.
create function public.store_payment_display() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('methods', public.payment_options(), 'pixDiscountPercent', private.pix_discount_percent());
$$;
revoke execute on function public.store_payment_display() from public;
grant execute on function public.store_payment_display() to anon, authenticated;

-- Painel (só administrador): define o % do Pix. Registrado na auditoria.
create function public.save_pix_discount(p_percent numeric) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_admin();
  if p_percent is null or p_percent < 0 or p_percent > 30 or p_percent <> round(p_percent, 2) then
    raise exception 'invalid_percent' using errcode = '22023';
  end if;
  insert into public.payment_settings (id, pix_discount_percent, updated_by) values (1, p_percent, auth.uid())
  on conflict (id) do update set pix_discount_percent = excluded.pix_discount_percent, updated_by = excluded.updated_by;
  perform private.write_audit('pix_discount_saved', 'payment_settings', '1', 'success', jsonb_build_object('percent', p_percent));
end;
$$;
revoke execute on function public.save_pix_discount(numeric) from public, anon;
grant execute on function public.save_pix_discount(numeric) to authenticated;

create function public.admin_payment_settings() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_admin();
  return jsonb_build_object('pixDiscountPercent', coalesce((select pix_discount_percent from public.payment_settings where id = 1), 0));
end;
$$;
revoke execute on function public.admin_payment_settings() from public, anon;
grant execute on function public.admin_payment_settings() to authenticated;

-- Aplica a escolha de pagamento ao pedido recém-criado (mesma transação). Devolve o resumo atualizado.
create function private.apply_payment_choice(p_order jsonb, p_payment text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_order public.orders%rowtype;
  v_kind  text;
  v_product_discount bigint := 0;
  v_pix   bigint := 0;
begin
  if p_payment not in ('pix', 'card') then raise exception 'payment_invalid' using errcode = '22023'; end if;
  select * into v_order from public.orders where id = (p_order ->> 'id')::uuid for update;
  if p_payment = 'pix' then
    if not exists (select 1 from public.payment_methods where kind = 'pix' and active) then
      raise exception 'payment_invalid' using errcode = '22023';
    end if;
    select kind into v_kind from public.coupons where id = v_order.coupon_id;
    if v_kind in ('percent', 'fixed') then v_product_discount := v_order.discount_cents; end if;
    v_pix := private.pix_discount_cents(v_order.subtotal_cents - v_product_discount);
    -- O total nunca fica abaixo de R$ 1,00 (mínimo do Mercado Pago).
    v_pix := greatest(0, least(v_pix, v_order.subtotal_cents + v_order.shipping_cents - v_order.discount_cents - 100));
  end if;
  update public.orders
     set payment_choice = p_payment, pix_discount_cents = v_pix, discount_cents = discount_cents + v_pix,
         payment_method = case when p_payment = 'pix' then 'Mercado Pago · Pix' else 'Mercado Pago · Cartão' end
   where id = v_order.id
  returning * into v_order;
  return p_order || jsonb_build_object('discountCents', v_order.discount_cents, 'pixDiscountCents', v_pix,
                                       'payment', p_payment, 'totalCents', v_order.total_cents);
end;
$$;
revoke execute on function private.apply_payment_choice(jsonb, text) from public, anon, authenticated;

drop function public.store_checkout_create(jsonb, uuid, uuid, text);
drop function public.store_checkout_create_quoted(text, jsonb, uuid, uuid, integer, text, text);
create function public.store_checkout_create(p_items jsonb, p_method_id uuid, p_address_id uuid, p_coupon text default null, p_payment text default 'card')
returns jsonb language sql security definer set search_path = '' as $$
  select private.apply_payment_choice(
    private.create_store_order(p_items, p_method_id, p_address_id, null, null, nullif(p_coupon, '')), coalesce(p_payment, 'card'));
$$;
create function public.store_checkout_create_quoted(
  p_key text, p_items jsonb, p_method_id uuid, p_address_id uuid, p_shipping_cents integer, p_cep text,
  p_coupon text default null, p_payment text default 'card')
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform private.check_gateway_key(p_key);
  if p_shipping_cents is null then raise exception 'shipping_method_invalid' using errcode = '22023'; end if;
  return private.apply_payment_choice(
    private.create_store_order(p_items, p_method_id, p_address_id, p_shipping_cents, p_cep, nullif(p_coupon, '')), coalesce(p_payment, 'card'));
end;
$$;
revoke execute on function public.store_checkout_create(jsonb, uuid, uuid, text, text),
  public.store_checkout_create_quoted(text, jsonb, uuid, uuid, integer, text, text, text) from public, anon;
grant execute on function public.store_checkout_create(jsonb, uuid, uuid, text, text),
  public.store_checkout_create_quoted(text, jsonb, uuid, uuid, integer, text, text, text) to authenticated;
