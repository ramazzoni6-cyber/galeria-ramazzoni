-- Fase 12: envio. Escrita só para administrador; a cotação pública só enxerga produto publicado.
begin;
select * from no_plan();
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at) values
  ('5e000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'env-adm@test.example.invalid', now()),
  ('5e000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'env-ed@test.example.invalid', now());
insert into public.user_roles (user_id, role, active) values
  ('5e000000-0000-0000-0000-000000000001', 'admin', true), ('5e000000-0000-0000-0000-000000000002', 'editor', true);
insert into public.products (id, slug) values ('5f000000-0000-0000-0000-000000000001', 'envio-produto');
insert into public.product_variants (product_id, sku, color_id, color_name, size, price_cents) values
  ('5f000000-0000-0000-0000-000000000001', 'ENVIO-P', 'preto', 'Preto', 'P', 19900);
create function pg_temp.act_as(p_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  perform set_config('request.jwt.claim.sub', p_uid::text, true);
  execute 'set local role authenticated';
end $$;

select pg_temp.act_as('5e000000-0000-0000-0000-000000000002');
select throws_ok($$select public.save_shipping_settings('01001000')$$, '42501', null, 'editor não configura envio');
select throws_ok($$select public.save_product_shipping('5f000000-0000-0000-0000-000000000001', 500, 30, 25, 5)$$, '42501', null, 'editor não grava medidas');
select is((select count(*)::int from public.shipping_settings), 0, 'editor não lê a configuração');
reset role;

select pg_temp.act_as('5e000000-0000-0000-0000-000000000001');
select lives_ok($$select public.save_shipping_settings('01001000')$$, 'admin grava CEP de origem');
select lives_ok($$select public.save_product_shipping('5f000000-0000-0000-0000-000000000001', 500, 30, 25, 5)$$, 'admin grava medidas');
select lives_ok($$select public.save_shipping_method(null, 'correios', 'PAC', '03298', 999, 2, true)$$, 'método Correios');
select is((select price_cents from public.shipping_methods where name = 'PAC'), 0, 'Correios não guarda preço fixo');
select throws_ok($$select public.save_shipping_method(null, 'correios', 'Sem código', '', 0, 0, true)$$, '23514', null, 'Correios exige código');
select throws_ok($$select public.save_product_shipping('5f000000-0000-0000-0000-000000000001', 40000, 30, 25, 5)$$, '23514', null, 'peso acima do limite');
select is(public.shipping_quote_input('[{"sku":"ENVIO-P","quantity":2}]') ->> 'complete', 'true', 'admin cota rascunho');
reset role;

select set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true);
set local role anon;
select throws_ok($$select * from public.shipping_settings$$, '42501', null, 'visitante não lê a tabela');
select throws_ok($$select public.save_shipping_settings('99999999')$$, '42501', null, 'visitante não grava');
select is(public.shipping_quote_input('[{"sku":"ENVIO-P","quantity":1}]') ->> 'complete', 'false', 'visitante não vê rascunho');
select throws_ok($$select public.shipping_quote_input('[{"sku":"ENVIO-P","quantity":0}]')$$, '22023', null, 'quantidade inválida');
reset role;
select * from finish();
rollback;
