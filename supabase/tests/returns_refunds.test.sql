-- Cancelamento, devolução em 7 dias e reembolso. Dados fictícios; revertido ao final.
begin;
select * from no_plan();
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at) values
  ('5d000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'dev-a@test.example.invalid', now()),
  ('5d000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'dev-b@test.example.invalid', now()),
  ('5d000000-0000-0000-0000-000000000009', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'dev-adm@test.example.invalid', now());
insert into public.user_roles (user_id, role, active) values ('5d000000-0000-0000-0000-000000000009', 'admin', true);
insert into public.products (id, slug) values ('5d000000-0000-0000-0000-0000000000a1', 'dev-produto');
insert into public.product_variants (id, product_id, sku, color_id, color_name, size, price_cents) values
  ('5d000000-0000-0000-0000-0000000000b1', '5d000000-0000-0000-0000-0000000000a1', 'DEV-P', 'preto', 'Preto', 'P', 10000);
insert into public.inventory (variant_id, quantity) values ('5d000000-0000-0000-0000-0000000000b1', 10) on conflict (variant_id) do update set quantity = 10;
insert into public.customers (id, auth_user_id, name, consent_at) values
  ('5d000000-0000-0000-0000-0000000000c1', '5d000000-0000-0000-0000-000000000001', 'Cliente A', now()),
  ('5d000000-0000-0000-0000-0000000000c2', '5d000000-0000-0000-0000-000000000002', 'Cliente B', now());
select private.set_gateway_key('chave-de-teste-com-mais-de-32-caracteres');

-- o1 pago; o2 em separação; o3 enviado; o4 entregue há 7 dias; o5 entregue há 8 dias; o6 aguardando pagamento
create temp table o (k text primary key, id uuid, number bigint);
create function pg_temp.mk(p_k text, p_status public.order_status, p_pay text, p_delivered timestamptz default null) returns void language plpgsql as $$
declare v public.orders%rowtype;
begin
  insert into public.orders (customer_id, channel, status, subtotal_cents, shipping_cents, payment_status, payment_ref, delivered_at)
  values ('5d000000-0000-0000-0000-0000000000c1', 'store', p_status, 10000, 1500, p_pay, case when p_pay = 'approved' then 'ref-' || p_k end, p_delivered) returning * into v;
  insert into public.order_items (order_id, variant_id, product_name, color_name, size, sku, quantity, unit_price_cents)
  values (v.id, '5d000000-0000-0000-0000-0000000000b1', 'Peça', 'Preto', 'P', 'DEV-P', 1, 10000);
  insert into o values (p_k, v.id, v.number);
end $$;
select pg_temp.mk('o1', 'paid', 'approved');
select pg_temp.mk('o2', 'preparing', 'approved');
select pg_temp.mk('o3', 'shipped', 'approved');
select pg_temp.mk('o4', 'delivered', 'approved', now() - interval '7 days');
select pg_temp.mk('o5', 'delivered', 'approved', now() - interval '8 days');
select pg_temp.mk('o6', 'new', 'pending');
grant select on o to authenticated, anon;
create function pg_temp.act_as(p_uid uuid, p_aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', p_aal)::text, true);
  perform set_config('request.jwt.claim.sub', p_uid::text, true);
  execute 'set local role authenticated';
end $$;
create function pg_temp.stock() returns integer language sql security definer as $$ select quantity from public.inventory where variant_id = '5d000000-0000-0000-0000-0000000000b1' $$;

-- ---- cliente
select pg_temp.act_as('5d000000-0000-0000-0000-000000000002', 'aal1');
select throws_ok(format('select public.account_request_return(%s, null)', (select number from o where k = 'o1')), 'P0002', 'order_not_found', 'cliente não mexe em pedido alheio');
reset role;
select pg_temp.act_as('5d000000-0000-0000-0000-000000000001', 'aal1');
select is((select x ->> 'canReturn' from jsonb_array_elements(public.account_get() -> 'orders') x where (x ->> 'number')::bigint = (select number from o where k = 'o4')), 'return', 'no 7º dia ainda pode');
select is((select x ->> 'canReturn' from jsonb_array_elements(public.account_get() -> 'orders') x where (x ->> 'number')::bigint = (select number from o where k = 'o5')), null, 'no 8º dia não pode mais');
select throws_ok(format('select public.account_request_return(%s, null)', (select number from o where k = 'o5')), '22023', 'return_not_allowed', 'prazo encerrado');
select throws_ok(format('select public.account_request_return(%s, null)', (select number from o where k = 'o6')), '22023', 'return_not_allowed', 'sem pagamento não há reembolso');
select is(public.account_request_return((select number from o where k = 'o1'), 'mudei de ideia'), 'cancel', 'antes do envio é cancelamento');
select is(public.account_request_return((select number from o where k = 'o2'), null), 'cancel', 'em separação é cancelamento');
select is(public.account_request_return((select number from o where k = 'o4'), ''), 'return', 'entregue é devolução');
select throws_ok(format('select public.account_request_return(%s, null)', (select number from o where k = 'o1')), '22023', 'return_exists', 'um pedido só');
select is((select x #>> '{return,status}' from jsonb_array_elements(public.account_get() -> 'orders') x where (x ->> 'number')::bigint = (select number from o where k = 'o1')), 'requested', 'cliente acompanha');
select throws_ok(format('select public.set_order_return(%L, %L, null)', (select id from o where k = 'o4'), 'received'), '42501', null, 'cliente não aprova');
select throws_ok(format('select public.order_refund_begin(%L, true)', (select id from o where k = 'o1')), '42501', null, 'cliente não reembolsa');
select throws_ok(format('select public.gateway_mark_refunded(%L, %L, %L)', 'x', (select id from o where k = 'o1'), 'ref-o1'), '42501', null, 'sem a chave não marca reembolso');
select is((select count(*)::int from public.order_returns), 0, 'cliente não lê a tabela direto');
select throws_ok($$insert into public.order_returns (order_id, kind) select id, 'cancel' from o limit 1$$, '42501', null, 'sem escrita direta');
select throws_ok('select public.account_delete()', '22023', 'open_orders', 'conta com devolução aberta não é apagada');
reset role;

-- ---- administrador
select pg_temp.act_as('5d000000-0000-0000-0000-000000000009', 'aal1');
select throws_ok(format('select public.order_refund_begin(%L, true)', (select id from o where k = 'o1')), '42501', null, 'administrador sem MFA não reembolsa');
reset role;
select pg_temp.act_as('5d000000-0000-0000-0000-000000000009', 'aal2');
select is(public.order_refund_begin((select id from o where k = 'o1'), null) ->> 'ref', 'ref-o1', 'cancelamento pago pode reembolsar');
select throws_ok(format('select public.order_refund_begin(%L, true)', (select id from o where k = 'o6')), '22023', 'refund_not_allowed', 'sem pagamento não reembolsa');
select throws_ok(format('select public.order_refund_begin(%L, true)', (select id from o where k = 'o3')), '22023', 'return_not_received', 'enviado sem devolução não reembolsa');
select throws_ok(format('select public.order_refund_begin(%L, true)', (select id from o where k = 'o4')), '22023', 'return_not_received', 'peça ainda não chegou');
select throws_ok(format('select public.set_order_return(%L, %L, null)', (select id from o where k = 'o1'), 'received'), '22023', 'invalid_transition', 'cancelamento não tem peça para receber');
select throws_ok(format('select public.set_order_return(%L, %L, %L)', (select id from o where k = 'o4'), 'rejected', ' '), '22023', 'message_required', 'recusa exige explicação');
select lives_ok(format('select public.set_order_return(%L, %L, %L)', (select id from o where k = 'o4'), 'message', 'Poste com o código X'), 'recado ao cliente');
select lives_ok(format('select public.set_order_return(%L, %L, null)', (select id from o where k = 'o4'), 'received'), 'peça recebida');
select is((select message from public.order_returns where order_id = (select id from o where k = 'o4')), 'Poste com o código X', 'recado é mantido');
select lives_ok(format('select public.order_refund_begin(%L, true)', (select id from o where k = 'o4')), 'recebida: pode reembolsar');
-- cancelamento pedido, mas a peça acabou saindo: vira devolução
select lives_ok(format('select public.set_order_status(%L, %L, null)', (select id from o where k = 'o2'), 'shipped'), 'envia');
select is((select kind from public.order_returns where order_id = (select id from o where k = 'o2')), 'return', 'cancelamento vira devolução');
select lives_ok(format('select public.set_order_status(%L, %L, null)', (select id from o where k = 'o2'), 'delivered'), 'entrega');
select isnt((select delivered_at from public.orders where id = (select id from o where k = 'o2')), null, 'guarda a data da entrega');
select lives_ok(format('select public.set_order_return(%L, %L, null)', (select id from o where k = 'o2'), 'received'), 'recebida com defeito');
select lives_ok(format('select public.order_refund_begin(%L, false)', (select id from o where k = 'o2')), 'reembolsa sem repor');
reset role;

-- ---- servidor (chave do gateway)
set local role anon;
select throws_ok(format('select public.gateway_mark_refunded(%L, %L, %L)', 'chave-de-teste-com-mais-de-32-caracteres', (select id from o where k = 'o1'), 'outra'), '22023', 'ref_mismatch', 'pagamento de outro pedido');
select is(public.gateway_mark_refunded('chave-de-teste-com-mais-de-32-caracteres', (select id from o where k = 'o1'), 'ref-o1'), 'refunded', 'reembolsa');
select is(public.gateway_mark_refunded('chave-de-teste-com-mais-de-32-caracteres', (select id from o where k = 'o1'), 'ref-o1'), 'already', 'repetir é inofensivo');
select is(pg_temp.stock(), 11, 'antes do envio a peça volta ao estoque uma vez só');
select is(public.gateway_mark_refunded('chave-de-teste-com-mais-de-32-caracteres', (select id from o where k = 'o4'), 'ref-o4'), 'refunded', 'devolução reembolsada');
select is(pg_temp.stock(), 12, 'peça devolvida volta ao estoque');
select is(public.gateway_mark_refunded('chave-de-teste-com-mais-de-32-caracteres', (select id from o where k = 'o2'), 'ref-o2'), 'refunded', 'devolução com defeito reembolsada');
select is(public.gateway_mark_refunded('chave-de-teste-com-mais-de-32-caracteres', (select id from o where k = 'o3'), 'ref-o3'), 'refunded', 'estorno feito no site do Mercado Pago');
select is(pg_temp.stock(), 12, 'com defeito ou sem devolução o estoque não muda');
reset role;
select results_eq($$select status::text, payment_status from public.orders where id = (select id from o where k = 'o4')$$, $$values ('cancelled', 'refunded')$$, 'pedido fechado');
select is((select status from public.order_returns where order_id = (select id from o where k = 'o4')), 'refunded', 'devolução fechada');
update public.orders set payment_status = 'approved' where id = (select id from o where k = 'o1');
select is((select payment_status from public.orders where id = (select id from o where k = 'o1')), 'refunded', 'aviso atrasado não desfaz o reembolso');
select * from finish();
rollback;
