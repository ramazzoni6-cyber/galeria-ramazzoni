begin;
select plan(9);

insert into auth.users (id, email) values ('6e000000-0000-0000-0000-000000000001', 'pag-admin@test.invalid');
insert into public.user_roles (user_id, role, active) values ('6e000000-0000-0000-0000-000000000001', 'admin', true);

select set_config('request.jwt.claims', '{"sub":"6e000000-0000-0000-0000-000000000001","role":"authenticated","aal":"aal2"}', true),
       set_config('request.jwt.claim.sub', '6e000000-0000-0000-0000-000000000001', true);
set local role authenticated;
select lives_ok($$select public.save_payment_method(null, 'pix', 'Pix', 'chave de teste', 6, true)$$, 'admin cria Pix');
select is((select max_installments from public.payment_methods where name = 'Pix'), 1, 'Pix não parcela');
select lives_ok($$select public.save_payment_method(null, 'credit_card', 'Cartão', '', 3, false)$$, 'cartão desativado');
select throws_ok($$select public.save_payment_method(null, 'boleto', 'Boleto', '', 1, true)$$, '23514', null, 'tipo desconhecido');
select throws_ok($$select public.set_order_payment('6e000000-0000-0000-0000-00000000ffff', null)$$, 'P0002', null, 'pedido inexistente');
reset role;

select set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true);
set local role anon;
select throws_ok($$select * from public.payment_methods$$, '42501', null, 'visitante não lê a tabela');
select throws_ok($$select public.delete_payment_method('6e000000-0000-0000-0000-000000000001')$$, '42501', null, 'visitante não exclui');
select is(jsonb_array_length(public.payment_options()), 1, 'só métodos ativos');
select ok(not (public.payment_options() -> 0 ? 'instructions'), 'instruções não saem para o público');
reset role;
select * from finish();
rollback;
