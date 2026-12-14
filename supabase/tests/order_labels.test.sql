begin;
select plan(9);

insert into auth.users (id, email) values ('7e000000-0000-0000-0000-000000000001', 'etq-admin@test.invalid');
insert into public.user_roles (user_id, role, active) values ('7e000000-0000-0000-0000-000000000001', 'admin', true);
insert into public.customers (id, name) values ('7e000000-0000-0000-0000-000000000002', 'Cliente Etiqueta');
insert into public.orders (id, customer_id, subtotal_cents) values ('7e000000-0000-0000-0000-000000000003', '7e000000-0000-0000-0000-000000000002', 100);

select set_config('request.jwt.claims', '{"sub":"7e000000-0000-0000-0000-000000000001","role":"authenticated","aal":"aal2"}', true),
       set_config('request.jwt.claim.sub', '7e000000-0000-0000-0000-000000000001', true);
set local role authenticated;
select lives_ok($$select public.begin_order_label('7e000000-0000-0000-0000-000000000003', '{"name":"A"}', false)$$, 'reserva');
select throws_ok($$select public.begin_order_label('7e000000-0000-0000-0000-000000000003', '{}', false)$$, '23505', null, 'segundo clique barrado');
select lives_ok($$select public.begin_order_label('7e000000-0000-0000-0000-000000000003', '{}', true)$$, 'repetir conferido');
select lives_ok($$select public.release_order_label('7e000000-0000-0000-0000-000000000003')$$, 'recusa libera');
select lives_ok($$select public.begin_order_label('7e000000-0000-0000-0000-000000000003', '{"name":"A"}', false)$$, 'reserva de novo');
select lives_ok($$select public.finish_order_label('7e000000-0000-0000-0000-000000000003', 'aa123456789br', 'PAC', 'https://exemplo.invalid/r')$$, 'conclui');
select is((select tracking_code from public.orders where id = '7e000000-0000-0000-0000-000000000003'), 'AA123456789BR', 'rastreio salvo');
select throws_ok($$select public.begin_order_label('7e000000-0000-0000-0000-000000000003', '{}', true)$$, '23505', null, 'pronta não repete');
reset role;

select set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true);
set local role anon;
select throws_ok($$select public.begin_order_label('7e000000-0000-0000-0000-000000000003', '{}', true)$$, '42501', null, 'visitante não gera');
reset role;
select * from finish();
rollback;
