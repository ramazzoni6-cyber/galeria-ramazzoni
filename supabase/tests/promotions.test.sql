-- Migração 22: cupons e ofertas relâmpago. Dados fictícios.
begin;
select * from no_plan();
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at) values
  ('9a000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'promo-cliente@test.example.invalid', now()),
  ('9a000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'promo-admin@test.example.invalid', now()),
  ('9a000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'promo-outro@test.example.invalid', now());
insert into public.user_roles (user_id, role, active) values ('9a000000-0000-0000-0000-000000000002', 'admin', true);
insert into public.products (id, slug) values ('9a000000-0000-0000-0000-0000000000a1', 'promo-camiseta'), ('9a000000-0000-0000-0000-0000000000a2', 'promo-calca');
insert into public.product_revisions (id, product_id, revision_no, state, name) values
  ('9a000000-0000-0000-0000-0000000000d1', '9a000000-0000-0000-0000-0000000000a1', 1, 'approved', 'Camiseta Promo'),
  ('9a000000-0000-0000-0000-0000000000d2', '9a000000-0000-0000-0000-0000000000a2', 1, 'approved', 'Calça Promo');
update public.products set status = 'published', published_revision_id = '9a000000-0000-0000-0000-0000000000d1' where id = '9a000000-0000-0000-0000-0000000000a1';
update public.products set status = 'published', published_revision_id = '9a000000-0000-0000-0000-0000000000d2' where id = '9a000000-0000-0000-0000-0000000000a2';
insert into public.product_variants (id, product_id, sku, color_id, color_name, size, price_cents) values
  ('9a000000-0000-0000-0000-0000000000b1', '9a000000-0000-0000-0000-0000000000a1', 'PROMO-CAM', 'preto', 'Preto', 'P', 10000),
  ('9a000000-0000-0000-0000-0000000000b2', '9a000000-0000-0000-0000-0000000000a2', 'PROMO-CAL', 'preto', 'Preto', 'P', 20000);
insert into public.inventory (variant_id, quantity) values ('9a000000-0000-0000-0000-0000000000b1', 50), ('9a000000-0000-0000-0000-0000000000b2', 50)
  on conflict (variant_id) do update set quantity = excluded.quantity;
insert into public.shipping_methods (id, kind, name, service_code, price_cents) values
  ('9a000000-0000-0000-0000-0000000000c1', 'fixed', 'Entrega', null, 2000);

create function pg_temp.act_as(p_uid uuid, p_aal text default 'aal1') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', p_aal)::text, true);
  perform set_config('request.jwt.claim.sub', p_uid::text, true);
  execute 'set local role authenticated';
end $$;
create temp table ids (k text primary key, v uuid);
grant select, insert on ids to authenticated;

-- administração
select pg_temp.act_as('9a000000-0000-0000-0000-000000000001');
select throws_ok($$select public.save_coupon(null, 'X10', 'percent', 10, 0, '{}', null, null, null, null, true, '')$$, '42501', null, 'cliente não cria cupom');
select throws_ok($$select public.save_flash_sale(null, '9a000000-0000-0000-0000-0000000000a1', 20, now(), now() + interval '1 day', true)$$, '42501', null, 'cliente não cria oferta');
reset role;
select pg_temp.act_as('9a000000-0000-0000-0000-000000000002', 'aal2');
insert into ids values ('pct', public.save_coupon(null, 'bemvindo10', 'percent', 10, 0, '{}', null, null, null, 1, true, 'boas-vindas'));
insert into ids values ('frete', public.save_coupon(null, 'FRETEGRATIS', 'free_shipping', 0, 15000, '{}', null, null, null, null, true, ''));
insert into ids values ('calca', public.save_coupon(null, 'CALCA50', 'fixed', 5000, 0, array['9a000000-0000-0000-0000-0000000000a2']::uuid[], null, null, 1, null, true, ''));
insert into ids values ('fmeio', public.save_coupon(null, 'FRETE50', 'shipping_percent', 50, 0, '{}', null, null, null, null, true, ''));
insert into ids values ('velho', public.save_coupon(null, 'VENCIDO', 'percent', 10, 0, '{}', now() - interval '2 days', now() - interval '1 day', null, null, true, ''));
select throws_ok($$select public.save_coupon(null, 'BEMVINDO10', 'percent', 5, 0, '{}', null, null, null, null, true, '')$$, '23505', 'coupon_code_taken', 'código repetido recusado');
select throws_ok($$select public.save_coupon(null, 'DEMAIS', 'percent', 99, 0, '{}', null, null, null, null, true, '')$$, '23514', null, 'desconto acima de 95% recusado');
select throws_ok($$select public.save_coupon(null, 'FRETEPROD', 'free_shipping', 0, 0, array['9a000000-0000-0000-0000-0000000000a2']::uuid[], null, null, null, null, true, '')$$, '23514', null, 'cupom de frete não escolhe produto');
insert into ids values ('oferta', public.save_flash_sale(null, '9a000000-0000-0000-0000-0000000000a1', 20, now() - interval '1 hour', now() + interval '1 day', true));
select throws_ok($$select public.save_flash_sale(null, '9a000000-0000-0000-0000-0000000000a1', 30, now(), now() + interval '2 hours', true)$$, '23514', 'flash_sale_overlap', 'duas ofertas ao mesmo tempo no mesmo produto: recusado');
reset role;
select is((select code from public.coupons where id = (select v from ids where k = 'pct')), 'BEMVINDO10', 'código fica em maiúsculas');
select ok(exists(select 1 from public.audit_logs where action = 'coupon_saved'), 'cupom auditado');

-- loja vê só a oferta no ar
set local role anon;
select is(jsonb_array_length(public.store_flash_sales()), 1, 'uma oferta no ar');
select is((public.store_flash_sales() -> 0 ->> 'slug'), 'promo-camiseta', 'oferta pelo slug');
select throws_ok($$select public.coupon_preview('BEMVINDO10', '[{"sku":"PROMO-CAM","quantity":1}]', 0)$$, '42501', null, 'anônimo não consulta cupom');
reset role;

-- compra
select pg_temp.act_as('9a000000-0000-0000-0000-000000000001');
select public.account_save_profile('Cliente Promo', '11 90000-0000', true);
select public.account_save_address(null, 'Cliente Promo', '01001000', 'Praça da Sé', '1', '', 'Sé', 'São Paulo', 'SP');
reset role;
insert into ids select 'addr', id from public.customer_addresses where customer_id = (select id from public.customers where auth_user_id = '9a000000-0000-0000-0000-000000000001');
select pg_temp.act_as('9a000000-0000-0000-0000-000000000001');
select is((public.coupon_preview('bemvindo10', '[{"sku":"PROMO-CAM","quantity":2}]', 2000) ->> 'discountCents')::int, 1600, 'prévia: 10% sobre R$ 160 (camiseta com 20% de oferta)');
select throws_ok($$select public.coupon_preview('NAOEXISTE', '[{"sku":"PROMO-CAM","quantity":1}]', 0)$$, '22023', 'coupon_invalid', 'cupom inexistente');
select throws_ok($$select public.coupon_preview('VENCIDO', '[{"sku":"PROMO-CAM","quantity":1}]', 0)$$, '22023', 'coupon_expired', 'cupom vencido');
select throws_ok($$select public.coupon_preview('FRETEGRATIS', '[{"sku":"PROMO-CAM","quantity":1}]', 2000)$$, '22023', 'coupon_min_not_reached', 'abaixo da compra mínima');
select throws_ok($$select public.coupon_preview('CALCA50', '[{"sku":"PROMO-CAM","quantity":1}]', 2000)$$, '22023', 'coupon_not_applicable', 'cupom só da calça não vale para camiseta');
select is((public.coupon_preview('FRETE50', '[{"sku":"PROMO-CAM","quantity":1}]', 2000) ->> 'discountCents')::int, 1000, 'metade do frete');

create temp table r (k text, j jsonb);
grant select, insert on r to authenticated;
insert into r values ('oferta', public.store_checkout_create('[{"sku":"PROMO-CAM","quantity":1}]', '9a000000-0000-0000-0000-0000000000c1', (select v from ids where k = 'addr')));
select is((select (j ->> 'subtotalCents')::int from r where k = 'oferta'), 8000, 'oferta relâmpago: camiseta sai por R$ 80');
insert into r values ('pct', public.store_checkout_create('[{"sku":"PROMO-CAM","quantity":2}]', '9a000000-0000-0000-0000-0000000000c1', (select v from ids where k = 'addr'), 'bemvindo10'));
select is((select (j ->> 'totalCents')::int from r where k = 'pct'), 16000 + 2000 - 1600, 'total com cupom de 10%');
select throws_ok(format($$select public.store_checkout_create('[{"sku":"PROMO-CAM","quantity":1}]', %L, %L, 'BEMVINDO10')$$, '9a000000-0000-0000-0000-0000000000c1', (select v from ids where k = 'addr')), '22023', 'coupon_already_used', '1 uso por cliente');
reset role;
update public.orders set status = 'cancelled' where id in (select (j ->> 'id')::uuid from r where k in ('oferta', 'pct'));
select pg_temp.act_as('9a000000-0000-0000-0000-000000000001');
insert into r values ('frete', public.store_checkout_create('[{"sku":"PROMO-CAL","quantity":1}]', '9a000000-0000-0000-0000-0000000000c1', (select v from ids where k = 'addr'), 'FRETEGRATIS'));
select is((select (j ->> 'totalCents')::int from r where k = 'frete'), 20000, 'cupom de frete grátis zera o frete');
insert into r values ('calca', public.store_checkout_create('[{"sku":"PROMO-CAL","quantity":1},{"sku":"PROMO-CAM","quantity":1}]', '9a000000-0000-0000-0000-0000000000c1', (select v from ids where k = 'addr'), 'CALCA50'));
reset role;
select is((select (j ->> 'discountCents')::int from r where k = 'calca'), 5000, 'R$ 50 só sobre a calça');
select is((select discount_cents::int from public.orders where id = (select (j ->> 'id')::uuid from r where k = 'calca')), 5000, 'desconto gravado no pedido');
select is((select total_cents::int from public.orders where id = (select (j ->> 'id')::uuid from r where k = 'calca')), 20000 + 8000 + 2000 - 5000, 'total do pedido desconta');
select is((select coupon_code from public.orders where id = (select (j ->> 'id')::uuid from r where k = 'calca')), 'CALCA50', 'código guardado no pedido');

-- limite total: CALCA50 tem 1 uso
update public.orders set status = 'cancelled' where id in (select (j ->> 'id')::uuid from r where k in ('frete'));
select pg_temp.act_as('9a000000-0000-0000-0000-000000000003');
select public.account_save_profile('Outro Cliente', '11 90000-0001', true);
select throws_ok($$select public.coupon_preview('CALCA50', '[{"sku":"PROMO-CAL","quantity":1}]', 0)$$, '22023', 'coupon_exhausted', 'cupom esgotado para outro cliente');
reset role;
-- pedido cancelado devolve o uso
update public.orders set status = 'cancelled' where id = (select (j ->> 'id')::uuid from r where k = 'calca');
select pg_temp.act_as('9a000000-0000-0000-0000-000000000003');
select is((public.coupon_preview('CALCA50', '[{"sku":"PROMO-CAL","quantity":1}]', 0) ->> 'discountCents')::int, 5000, 'cancelado libera o uso');
reset role;

-- oferta encerrada volta ao preço normal
update public.orders set status = 'cancelled' where customer_id = (select id from public.customers where auth_user_id = '9a000000-0000-0000-0000-000000000001');
update public.flash_sales set ends_at = now() - interval '1 minute', starts_at = now() - interval '2 hours';
set local role anon;
select is(jsonb_array_length(public.store_flash_sales()), 0, 'oferta encerrada some da loja');
reset role;
select pg_temp.act_as('9a000000-0000-0000-0000-000000000001');
select is((public.store_checkout_create('[{"sku":"PROMO-CAM","quantity":1}]', '9a000000-0000-0000-0000-0000000000c1', (select v from ids where k = 'addr')) ->> 'subtotalCents')::int, 10000, 'sem oferta: preço cheio');
reset role;

select * from finish();
rollback;
