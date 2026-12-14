-- Fase 10: clientes, pedidos, estoque e relatório. Dados fictícios; revertido ao final.
begin;
select * from no_plan();
insert into auth.users (id, instance_id, aud, role, email) values
  ('aa000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'od-admin@test.example.invalid'),
  ('aa000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'od-editor@test.example.invalid');
insert into public.user_roles (user_id, role, active) values
  ('aa000000-0000-0000-0000-000000000001', 'admin', true), ('aa000000-0000-0000-0000-000000000002', 'editor', true);
insert into public.products (id, slug) values ('ab000000-0000-0000-0000-000000000001', 'od-produto');
insert into public.product_variants (id, product_id, sku, color_id, color_name, size, price_cents) values
  ('ac000000-0000-0000-0000-000000000001', 'ab000000-0000-0000-0000-000000000001', 'OD-P', 'preto', 'Preto', 'P', 10000),
  ('ac000000-0000-0000-0000-000000000002', 'ab000000-0000-0000-0000-000000000001', 'OD-M', 'preto', 'Preto', 'M', null);
update public.inventory set quantity = 5 where variant_id in ('ac000000-0000-0000-0000-000000000001', 'ac000000-0000-0000-0000-000000000002');
create temp table ids (k text primary key, v uuid);
grant all on ids to authenticated;
create function pg_temp.act_as(p_uid uuid, p_aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', p_aal)::text, true);
  perform set_config('request.jwt.claim.sub', p_uid::text, true);
  execute 'set local role authenticated';
end $$;

select pg_temp.act_as('aa000000-0000-0000-0000-000000000002', 'aal2');
select throws_ok($$select public.save_customer(null, 'Fulano', null, null, null)$$, '42501', null, 'editor não cadastra cliente');
reset role;
set local role anon;
select throws_ok($$select * from public.customers$$, '42501', null, 'anônimo não lê clientes');
select throws_ok($$select public.order_report(current_date, current_date)$$, '42501', null, 'anônimo não lê relatório');
reset role;
select pg_temp.act_as('aa000000-0000-0000-0000-000000000001', 'aal1');
select throws_ok($$select public.save_customer(null, 'Fulano', null, null, null)$$, '42501', null, 'administrador sem MFA não cadastra');
reset role;

select pg_temp.act_as('aa000000-0000-0000-0000-000000000001', 'aal2');
insert into ids select 'c', public.save_customer(null, 'Cliente Teste', 'c@test.example.invalid', '11 90000-0000', '');
select is((select count(*)::int from public.customers where id = (select v from ids where k = 'c')), 1, 'administrador cadastra e lê cliente');
select throws_ok($$insert into public.customers (name) values ('Direto')$$, '42501', null, 'sem escrita direta na tabela');

select throws_ok(format($$select public.create_order(%L, 'manual', '[{"variantId":"ac000000-0000-0000-0000-000000000001","quantity":6}]', 0, null, null)$$, (select v from ids where k = 'c')),
  '23514', 'insufficient_stock', 'sem estoque o pedido é recusado');
select throws_ok(format($$select public.create_order(%L, 'manual', '[{"variantId":"ac000000-0000-0000-0000-000000000002","quantity":1}]', 0, null, null)$$, (select v from ids where k = 'c')),
  '22023', 'price_required', 'variante sem preço exige preço informado');
select is((select count(*)::int from public.orders), 0, 'recusa não deixa pedido pela metade');

insert into ids select 'o', (public.create_order((select v from ids where k = 'c'), 'whatsapp',
  '[{"variantId":"ac000000-0000-0000-0000-000000000001","quantity":2},{"variantId":"ac000000-0000-0000-0000-000000000002","quantity":1,"unitPriceCents":5000}]',
  1500, 'Rua Teste, 1', null) ->> 'id')::uuid;
select is((select total_cents::int from public.orders where id = (select v from ids where k = 'o')), 26500, 'total = itens + frete, preço do catálogo');
select is((select quantity from public.inventory where variant_id = 'ac000000-0000-0000-0000-000000000001'), 3, 'estoque baixado');
select throws_ok(format($$select public.set_order_status(%L, 'delivered', null)$$, (select v from ids where k = 'o')), '22023', 'invalid_transition', 'não pula etapas');
select is((public.order_report((now() at time zone 'America/Sao_Paulo')::date, (now() at time zone 'America/Sao_Paulo')::date) ->> 'totalCents')::int, 26500, 'relatório soma o pedido');
select lives_ok(format($$select public.set_order_status(%L, 'cancelled', 'desistiu')$$, (select v from ids where k = 'o')), 'cancela');
select is((select quantity from public.inventory where variant_id = 'ac000000-0000-0000-0000-000000000001'), 5, 'cancelamento devolve o estoque');
select is((public.order_report((now() at time zone 'America/Sao_Paulo')::date, (now() at time zone 'America/Sao_Paulo')::date) ->> 'totalCents')::int, 0, 'cancelado não soma receita');
select throws_ok(format($$select public.set_order_status(%L, 'paid', null)$$, (select v from ids where k = 'o')), '22023', 'invalid_transition', 'cancelado é final');
reset role;
select pg_temp.act_as('aa000000-0000-0000-0000-000000000002', 'aal2');
select is((select count(*)::int from public.orders), 0, 'editor não vê pedidos');
select * from finish();
rollback;
