-- Fases 13/14: compra da loja. Preço e estoque vêm do banco; só a chave do gateway confirma pagamento.
begin;
select * from no_plan();
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at) values
  ('5c000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'loja-a@test.example.invalid', now()),
  ('5c000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'loja-b@test.example.invalid', now());
insert into public.products (id, slug) values
  ('5c000000-0000-0000-0000-0000000000a1', 'loja-publicado'),
  ('5c000000-0000-0000-0000-0000000000a2', 'loja-rascunho');
insert into public.product_revisions (id, product_id, revision_no, state, name) values
  ('5c000000-0000-0000-0000-0000000000d1', '5c000000-0000-0000-0000-0000000000a1', 1, 'approved', 'Camiseta Loja');
update public.products set status = 'published', published_revision_id = '5c000000-0000-0000-0000-0000000000d1'
 where id = '5c000000-0000-0000-0000-0000000000a1';
insert into public.product_variants (id, product_id, sku, color_id, color_name, size, price_cents) values
  ('5c000000-0000-0000-0000-0000000000b1', '5c000000-0000-0000-0000-0000000000a1', 'LOJA-P', 'preto', 'Preto', 'P', 10000),
  ('5c000000-0000-0000-0000-0000000000b2', '5c000000-0000-0000-0000-0000000000a2', 'LOJA-RASC', 'preto', 'Preto', 'P', 5000);
insert into public.inventory (variant_id, quantity) values ('5c000000-0000-0000-0000-0000000000b1', 3), ('5c000000-0000-0000-0000-0000000000b2', 3)
  on conflict (variant_id) do update set quantity = excluded.quantity;
insert into public.shipping_methods (id, kind, name, service_code, price_cents) values
  ('5c000000-0000-0000-0000-0000000000c1', 'fixed', 'Frete fixo', null, 1500),
  ('5c000000-0000-0000-0000-0000000000c2', 'correios', 'PAC', '03298', 0);
select private.set_gateway_key('chave-de-teste-com-mais-de-32-caracteres');
create function pg_temp.act_as(p_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  perform set_config('request.jwt.claim.sub', p_uid::text, true);
  execute 'set local role authenticated';
end $$;

select pg_temp.act_as('5c000000-0000-0000-0000-000000000001');
select throws_ok($$select public.store_checkout_create('[{"sku":"LOJA-P","quantity":1}]', '5c000000-0000-0000-0000-0000000000c1', gen_random_uuid())$$, '22023', 'profile_required', 'sem perfil não compra');
select public.account_save_profile('Cliente Loja', '11 90000-0000', true);
select public.account_save_address(null, 'Cliente Loja', '01001000', 'Praça da Sé', '1', '', 'Sé', 'São Paulo', 'sp');
reset role;
create temp table addr as select id from public.customer_addresses;
create temp table made (r jsonb);
create temp table made2 (r jsonb);
grant select on addr, made, made2 to authenticated, anon;
grant insert on made, made2 to authenticated;

select pg_temp.act_as('5c000000-0000-0000-0000-000000000001');
select throws_ok($$select public.store_checkout_create('[{"sku":"LOJA-P","quantity":1}]', '5c000000-0000-0000-0000-0000000000c1', gen_random_uuid())$$, '22023', 'address_required', 'endereço tem que ser dele');
select throws_ok(format($$select public.store_checkout_create('[{"sku":"LOJA-P","quantity":1}]', '5c000000-0000-0000-0000-0000000000c2', %L)$$, (select id from addr)), '22023', 'shipping_method_invalid', 'sozinho, o cliente não usa frete Correios');
select throws_ok(format($$select public.store_checkout_create('[{"sku":"LOJA-RASC","quantity":1}]', '5c000000-0000-0000-0000-0000000000c1', %L)$$, (select id from addr)), 'P0002', 'variant_not_found', 'rascunho não vende');
select throws_ok(format($$select public.store_checkout_create('[{"sku":"LOJA-P","quantity":4}]', '5c000000-0000-0000-0000-0000000000c1', %L)$$, (select id from addr)), '23514', 'insufficient_stock', 'sem estoque');
select throws_ok(format($$select public.store_checkout_create('[{"sku":"LOJA-P","quantity":-1,"unitPriceCents":1}]', '5c000000-0000-0000-0000-0000000000c1', %L)$$, (select id from addr)), '22023', 'invalid_items', 'quantidade inválida');
insert into made select public.store_checkout_create('[{"sku":"LOJA-P","quantity":2,"unitPriceCents":1}]', '5c000000-0000-0000-0000-0000000000c1', (select id from addr));
select is((select (r ->> 'totalCents')::int from made), 21500, 'total = 2 x preço do banco (ignora preço do cliente) + frete');
reset role;
select is((select quantity from public.inventory where variant_id = '5c000000-0000-0000-0000-0000000000b1'), 1, 'estoque baixou');
select is((select payment_status from public.orders where id = ((select r ->> 'id' from made))::uuid), 'pending', 'aguardando pagamento');

select pg_temp.act_as('5c000000-0000-0000-0000-000000000002');
select throws_ok(format($$select public.store_checkout_cancel(%L)$$, (select r ->> 'id' from made)), 'P0002', 'order_not_found', 'outro cliente não cancela');
reset role;
select pg_temp.act_as('5c000000-0000-0000-0000-000000000001');
select throws_ok(format($$select public.gateway_confirm_payment('x', %L, 'p1', 21500)$$, (select r ->> 'id' from made)), '42501', null, 'cliente não confirma pagamento');
reset role;

set local role anon;
select throws_ok(format($$select public.gateway_confirm_payment('chave-errada', %L, 'p1', 21500)$$, (select r ->> 'id' from made)), '42501', null, 'chave errada');
select throws_ok(format($$select public.gateway_confirm_payment('chave-de-teste-com-mais-de-32-caracteres', %L, 'p1', 100)$$, (select r ->> 'id' from made)), '22023', 'amount_mismatch', 'valor diferente');
select is(public.gateway_confirm_payment('chave-de-teste-com-mais-de-32-caracteres', (select r ->> 'id' from made)::uuid, 'p1', 21500), 'paid', 'confirma');
select is(public.gateway_confirm_payment('chave-de-teste-com-mais-de-32-caracteres', (select r ->> 'id' from made)::uuid, 'p1', 21500), 'already', 'repetir é inofensivo');
reset role;
select is((select status::text from public.orders where id = ((select r ->> 'id' from made))::uuid), 'paid', 'pedido pago');

-- Expiração: pedido pendente antigo é cancelado e o estoque volta.
select pg_temp.act_as('5c000000-0000-0000-0000-000000000001');
insert into made2 select public.store_checkout_create('[{"sku":"LOJA-P","quantity":1}]', '5c000000-0000-0000-0000-0000000000c1', (select id from addr));
reset role;
update public.orders set created_at = now() - interval '8 hours' where id = ((select r ->> 'id' from made2))::uuid;
set local role anon;
select is(public.gateway_expire_pending('chave-de-teste-com-mais-de-32-caracteres'), 1, 'expirou um');
reset role;
select is((select quantity from public.inventory where variant_id = '5c000000-0000-0000-0000-0000000000b1'), 1, 'estoque voltou');
select is((select status::text from public.orders where id = ((select r ->> 'id' from made2))::uuid), 'cancelled', 'pedido cancelado');
select pg_temp.act_as('5c000000-0000-0000-0000-000000000001');
select is(public.account_get() #>> '{orders,0,paymentStatus}', 'approved', 'cliente vê pagamento aprovado');
reset role;

-- Frete dos Correios: só com a chave do servidor, só método Correios e só para o CEP calculado.
select pg_temp.act_as('5c000000-0000-0000-0000-000000000001');
select throws_ok(format($$select public.store_checkout_create_quoted('chave-errada', '[{"sku":"LOJA-P","quantity":1}]', '5c000000-0000-0000-0000-0000000000c2', %L, 1839, '01001000')$$, (select id from addr)), '42501', 'forbidden', 'frete calculado exige a chave do servidor');
select throws_ok(format($$select public.store_checkout_create_quoted('chave-de-teste-com-mais-de-32-caracteres', '[{"sku":"LOJA-P","quantity":1}]', '5c000000-0000-0000-0000-0000000000c1', %L, 1, '01001000')$$, (select id from addr)), '22023', 'shipping_method_invalid', 'frete fixo não aceita preço de fora');
select throws_ok(format($$select public.store_checkout_create_quoted('chave-de-teste-com-mais-de-32-caracteres', '[{"sku":"LOJA-P","quantity":1}]', '5c000000-0000-0000-0000-0000000000c2', %L, 0, '01001000')$$, (select id from addr)), '22023', 'shipping_method_invalid', 'frete Correios nunca é zero');
select throws_ok(format($$select public.store_checkout_create_quoted('chave-de-teste-com-mais-de-32-caracteres', '[{"sku":"LOJA-P","quantity":1}]', '5c000000-0000-0000-0000-0000000000c2', %L, null, '01001000')$$, (select id from addr)), '22023', 'shipping_method_invalid', 'frete Correios exige valor');
select throws_ok(format($$select public.store_checkout_create_quoted('chave-de-teste-com-mais-de-32-caracteres', '[{"sku":"LOJA-P","quantity":1}]', '5c000000-0000-0000-0000-0000000000c2', %L, 1839, '69005070')$$, (select id from addr)), '22023', 'address_required', 'CEP diferente do calculado');
select is((public.store_checkout_create_quoted('chave-de-teste-com-mais-de-32-caracteres', '[{"sku":"LOJA-P","quantity":1}]', '5c000000-0000-0000-0000-0000000000c2', (select id from addr), 1839, '01001000') ->> 'totalCents')::int, 11839, 'peça + frete calculado');
select throws_ok($$select private.create_store_order('[]', null, null, 1, '', null)$$, '42501', null, 'função interna fechada');
reset role;
set local role anon;
select throws_ok($$select public.store_checkout_create_quoted('chave-de-teste-com-mais-de-32-caracteres', '[]', null, null, 1, '')$$, '42501', null, 'visitante não cria pedido');
reset role;
select * from finish();
rollback;
