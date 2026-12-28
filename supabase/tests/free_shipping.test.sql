-- Migração 21: frete grátis por estado (pelo CEP) + valor mínimo + forma de envio. Dados fictícios.
begin;
select * from no_plan();
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at) values
  ('fe000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'fg-cliente@test.example.invalid', now()),
  ('fe000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'fg-admin@test.example.invalid', now());
insert into public.user_roles (user_id, role, active) values ('fe000000-0000-0000-0000-000000000002', 'admin', true);
insert into public.products (id, slug) values ('fe000000-0000-0000-0000-0000000000a1', 'fg-produto');
insert into public.product_revisions (id, product_id, revision_no, state, name) values
  ('fe000000-0000-0000-0000-0000000000d1', 'fe000000-0000-0000-0000-0000000000a1', 1, 'approved', 'Camiseta FG');
update public.products set status = 'published', published_revision_id = 'fe000000-0000-0000-0000-0000000000d1' where id = 'fe000000-0000-0000-0000-0000000000a1';
insert into public.product_variants (id, product_id, sku, color_id, color_name, size, price_cents) values
  ('fe000000-0000-0000-0000-0000000000b1', 'fe000000-0000-0000-0000-0000000000a1', 'FG-P', 'preto', 'Preto', 'P', 10000);
insert into public.inventory (variant_id, quantity) values ('fe000000-0000-0000-0000-0000000000b1', 20)
  on conflict (variant_id) do update set quantity = excluded.quantity;
insert into public.shipping_methods (id, kind, name, service_code, price_cents) values
  ('fe000000-0000-0000-0000-0000000000c1', 'fixed', 'Entrega padrão', null, 1500),
  ('fe000000-0000-0000-0000-0000000000c2', 'fixed', 'Entrega expressa', null, 3000),
  ('fe000000-0000-0000-0000-0000000000c3', 'correios', 'PAC', '03298', 0),
  ('fe000000-0000-0000-0000-0000000000c4', 'pickup', 'Retirada', null, 0);
select private.set_gateway_key('chave-de-teste-com-mais-de-32-caracteres');

create function pg_temp.act_as(p_uid uuid, p_aal text default 'aal1') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', p_aal)::text, true);
  perform set_config('request.jwt.claim.sub', p_uid::text, true);
  execute 'set local role authenticated';
end $$;

-- estado pelo CEP
select is(private.uf_of_cep('14400-000'), 'SP', 'Franca é SP');
select is(private.uf_of_cep('88010000'), 'SC', 'Florianópolis é SC');
select is(private.uf_of_cep('69301000'), 'RR', 'Boa Vista é RR');
select is(private.uf_of_cep('73100000'), 'DF', 'faixa 73000 é DF');
select is(private.uf_of_cep('abc'), null, 'CEP inválido não tem estado');

-- configuração: só administrador (aal2), com validação
select pg_temp.act_as('fe000000-0000-0000-0000-000000000001');
select throws_ok($$select public.save_free_shipping(true, 0, array['SP'], array['fe000000-0000-0000-0000-0000000000c1']::uuid[])$$, '42501', null, 'cliente não configura frete grátis');
reset role;
select pg_temp.act_as('fe000000-0000-0000-0000-000000000002', 'aal2');
select throws_ok($$select public.save_free_shipping(true, 0, array['XX'], array['fe000000-0000-0000-0000-0000000000c1']::uuid[])$$, '22023', 'invalid_ufs', 'estado inexistente recusado');
select throws_ok($$select public.save_free_shipping(true, 0, array['SP'], array['fe000000-0000-0000-0000-0000000000c4']::uuid[])$$, '22023', 'invalid_methods', 'retirada não entra (já é grátis)');
select throws_ok($$select public.save_free_shipping(true, 0, '{}', array['fe000000-0000-0000-0000-0000000000c1']::uuid[])$$, '22023', 'free_needs_regions_and_methods', 'ligado precisa de estados');
select lives_ok($$select public.save_free_shipping(true, 20000, array['SP','MG','SP'], array['fe000000-0000-0000-0000-0000000000c1','fe000000-0000-0000-0000-0000000000c3']::uuid[])$$, 'admin salva: SP e MG, acima de R$ 200, entrega padrão e PAC');
reset role;
select is((select free_ufs from public.shipping_settings where id), array['MG','SP'], 'estados sem repetição');
select ok(exists(select 1 from public.audit_logs where action = 'free_shipping_saved'), 'alteração auditada');

-- cotação pública traz a regra e o valor dos produtos
set local role anon;
select is((public.shipping_quote_input('[{"sku":"FG-P","quantity":3}]') ->> 'subtotalCents')::int, 30000, 'cotação traz o valor dos produtos');
select is((public.shipping_quote_input('[{"sku":"FG-P","quantity":1}]') -> 'free' ->> 'minCents')::int, 20000, 'cotação traz o valor mínimo');
reset role;

-- compra
select pg_temp.act_as('fe000000-0000-0000-0000-000000000001');
select public.account_save_profile('Cliente FG', '11 90000-0000', true);
select public.account_save_address(null, 'Cliente FG', '14400000', 'Rua A', '1', '', 'Centro', 'Franca', 'SP');
select public.account_save_address(null, 'Cliente FG', '90010000', 'Rua B', '2', '', 'Centro', 'Porto Alegre', 'SP'); -- estado digitado errado: vale o CEP
reset role;
create temp table a as select id, cep from public.customer_addresses where customer_id = (select id from public.customers where auth_user_id = 'fe000000-0000-0000-0000-000000000001');
grant select on a to authenticated;
select pg_temp.act_as('fe000000-0000-0000-0000-000000000001');
select is((public.store_checkout_create('[{"sku":"FG-P","quantity":2}]', 'fe000000-0000-0000-0000-0000000000c1', (select id from a where cep = '14400000')) ->> 'shippingCents')::int, 0, 'SP, R$ 200, entrega padrão: frete grátis');
select is((public.store_checkout_create('[{"sku":"FG-P","quantity":1}]', 'fe000000-0000-0000-0000-0000000000c1', (select id from a where cep = '14400000')) ->> 'shippingCents')::int, 1500, 'abaixo do mínimo: paga frete');
select is((public.store_checkout_create('[{"sku":"FG-P","quantity":2}]', 'fe000000-0000-0000-0000-0000000000c2', (select id from a where cep = '14400000')) ->> 'totalCents')::int, 23000, 'expressa não está no frete grátis');
reset role;
update public.orders set status = 'cancelled' where customer_id = (select id from public.customers where auth_user_id = 'fe000000-0000-0000-0000-000000000001');
select pg_temp.act_as('fe000000-0000-0000-0000-000000000001');
select is((public.store_checkout_create('[{"sku":"FG-P","quantity":3}]', 'fe000000-0000-0000-0000-0000000000c1', (select id from a where cep = '90010000')) ->> 'shippingCents')::int, 1500, 'RS (pelo CEP) fora da região: paga, mesmo com SP digitado');
reset role;
update public.orders set status = 'cancelled' where customer_id = (select id from public.customers where auth_user_id = 'fe000000-0000-0000-0000-000000000001');
select pg_temp.act_as('fe000000-0000-0000-0000-000000000001');
select is((public.store_checkout_create_quoted('chave-de-teste-com-mais-de-32-caracteres', '[{"sku":"FG-P","quantity":2}]', 'fe000000-0000-0000-0000-0000000000c3', (select id from a where cep = '14400000'), 2890, '14400000') ->> 'shippingCents')::int, 0, 'PAC cotado vira grátis no banco');
reset role;
select is((select o.shipping_cents::int from public.orders o where o.shipping_address like '%PAC%' and o.status <> 'cancelled'), 0, 'pedido gravado com frete zero');

select pg_temp.act_as('fe000000-0000-0000-0000-000000000002', 'aal2');
select lives_ok($$select public.save_free_shipping(false, 20000, array['SP'], array['fe000000-0000-0000-0000-0000000000c1']::uuid[])$$, 'admin desliga');
reset role;
update public.orders set status = 'cancelled' where customer_id = (select id from public.customers where auth_user_id = 'fe000000-0000-0000-0000-000000000001');
select pg_temp.act_as('fe000000-0000-0000-0000-000000000001');
select is((public.store_checkout_create('[{"sku":"FG-P","quantity":2}]', 'fe000000-0000-0000-0000-0000000000c1', (select id from a where cep = '14400000')) ->> 'shippingCents')::int, 1500, 'desligado: paga frete');
reset role;

select * from finish();
rollback;
