-- Migração 23: desconto no Pix. Dados fictícios.
begin;
select * from no_plan();
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at) values
  ('9b000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pix-cliente@test.example.invalid', now()),
  ('9b000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pix-admin@test.example.invalid', now());
insert into public.user_roles (user_id, role, active) values ('9b000000-0000-0000-0000-000000000002', 'admin', true);
insert into public.products (id, slug) values ('9b000000-0000-0000-0000-0000000000a1', 'pix-camiseta');
insert into public.product_revisions (id, product_id, revision_no, state, name) values
  ('9b000000-0000-0000-0000-0000000000d1', '9b000000-0000-0000-0000-0000000000a1', 1, 'approved', 'Camiseta Pix');
update public.products set status = 'published', published_revision_id = '9b000000-0000-0000-0000-0000000000d1' where id = '9b000000-0000-0000-0000-0000000000a1';
insert into public.product_variants (id, product_id, sku, color_id, color_name, size, price_cents) values
  ('9b000000-0000-0000-0000-0000000000b1', '9b000000-0000-0000-0000-0000000000a1', 'PIX-CAM', 'preto', 'Preto', 'P', 15990);
insert into public.inventory (variant_id, quantity) values ('9b000000-0000-0000-0000-0000000000b1', 50)
  on conflict (variant_id) do update set quantity = excluded.quantity;
insert into public.shipping_methods (id, kind, name, service_code, price_cents) values
  ('9b000000-0000-0000-0000-0000000000c1', 'fixed', 'Entrega Pix', null, 2000);
delete from public.payment_methods;
insert into public.payment_methods (kind, name, max_installments, active) values ('pix', 'Pix', 1, true), ('credit_card', 'Cartão de crédito', 3, true);

create function pg_temp.act_as(p_uid uuid, p_aal text default 'aal1') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', p_aal)::text, true);
  perform set_config('request.jwt.claim.sub', p_uid::text, true);
  execute 'set local role authenticated';
end $$;
create temp table r (k text primary key, j jsonb);
grant select, insert on r to authenticated;

-- loja sem desconto configurado
set local role anon;
select is((public.store_payment_display() ->> 'pixDiscountPercent')::numeric, 0::numeric, 'sem configuração: 0%');
select is(jsonb_array_length(public.store_payment_display() -> 'methods'), 2, 'mostra as formas ativas');
select ok(not (public.store_payment_display()::text ilike '%instructions%'), 'nunca mostra instruções (chave Pix)');
select throws_ok($$select public.save_pix_discount(5)$$, '42501', null, 'anônimo não configura');
reset role;

-- só administrador configura; limites
select pg_temp.act_as('9b000000-0000-0000-0000-000000000001');
select throws_ok($$select public.save_pix_discount(5)$$, '42501', null, 'cliente não configura');
select throws_ok($$select public.admin_payment_settings()$$, '42501', null, 'cliente não lê a configuração');
reset role;
select pg_temp.act_as('9b000000-0000-0000-0000-000000000002', 'aal2');
select throws_ok($$select public.save_pix_discount(31)$$, '22023', 'invalid_percent', 'acima de 30% recusado');
select throws_ok($$select public.save_pix_discount(-1)$$, '22023', 'invalid_percent', 'negativo recusado');
select lives_ok($$select public.save_pix_discount(5)$$, 'admin define 5%');
select is((public.admin_payment_settings() ->> 'pixDiscountPercent')::numeric, 5::numeric, 'painel lê 5%');
reset role;
select ok(exists(select 1 from public.audit_logs where action = 'pix_discount_saved'), 'configuração auditada');
set local role anon;
select is((public.store_payment_display() ->> 'pixDiscountPercent')::numeric, 5::numeric, 'loja vê 5%');
reset role;

-- compra
select pg_temp.act_as('9b000000-0000-0000-0000-000000000001');
select public.account_save_profile('Cliente Pix', '11 90000-0000', true);
select public.account_save_address(null, 'Cliente Pix', '01001000', 'Praça da Sé', '1', '', 'Sé', 'São Paulo', 'SP');
reset role;
create temp table ids (k text primary key, v uuid);
grant select on ids to authenticated;
insert into ids select 'addr', id from public.customer_addresses where customer_id = (select id from public.customers where auth_user_id = '9b000000-0000-0000-0000-000000000001');

select pg_temp.act_as('9b000000-0000-0000-0000-000000000001');
insert into r values ('pix', public.store_checkout_create('[{"sku":"PIX-CAM","quantity":2}]', '9b000000-0000-0000-0000-0000000000c1', (select v from ids where k = 'addr'), null, 'pix'));
-- 5% de R$ 319,80 = R$ 15,99 (frete não entra)
select is((select (j ->> 'pixDiscountCents')::int from r where k = 'pix'), 1599, 'Pix: 5% só sobre os produtos');
select is((select (j ->> 'totalCents')::int from r where k = 'pix'), 31980 + 2000 - 1599, 'total no Pix');
select is((select j ->> 'payment' from r where k = 'pix'), 'pix', 'escolha devolvida');
insert into r values ('card', public.store_checkout_create('[{"sku":"PIX-CAM","quantity":1}]', '9b000000-0000-0000-0000-0000000000c1', (select v from ids where k = 'addr'), null, 'card'));
select is((select (j ->> 'totalCents')::int from r where k = 'card'), 15990 + 2000, 'cartão: preço cheio');
select is((select (j ->> 'pixDiscountCents')::int from r where k = 'card'), 0, 'cartão: sem desconto Pix');
select throws_ok(format($$select public.store_checkout_create('[{"sku":"PIX-CAM","quantity":1}]', %L, %L, null, 'boleto')$$, '9b000000-0000-0000-0000-0000000000c1', (select v from ids where k = 'addr')), '22023', 'payment_invalid', 'forma desconhecida recusada');
reset role;

select is((select total_cents::int from public.orders where id = (select (j ->> 'id')::uuid from r where k = 'pix')), 31980 + 2000 - 1599, 'pedido gravado com o total do Pix (o Mercado Pago confere este valor)');
select is((select payment_choice from public.orders where id = (select (j ->> 'id')::uuid from r where k = 'pix')), 'pix', 'escolha gravada');
select is((select pix_discount_cents::int from public.orders where id = (select (j ->> 'id')::uuid from r where k = 'pix')), 1599, 'parte do Pix gravada');
select is((select payment_method from public.orders where id = (select (j ->> 'id')::uuid from r where k = 'card')), 'Mercado Pago · Cartão', 'forma no pedido');
update public.orders set status = 'cancelled' where customer_id = (select id from public.customers where auth_user_id = '9b000000-0000-0000-0000-000000000001');

-- Pix desligado: sem desconto e escolha "pix" recusada
update public.payment_methods set active = false where kind = 'pix';
set local role anon;
select is((public.store_payment_display() ->> 'pixDiscountPercent')::numeric, 0::numeric, 'Pix desligado: loja não mostra desconto');
reset role;
select pg_temp.act_as('9b000000-0000-0000-0000-000000000001');
select throws_ok(format($$select public.store_checkout_create('[{"sku":"PIX-CAM","quantity":1}]', %L, %L, null, 'pix')$$, '9b000000-0000-0000-0000-0000000000c1', (select v from ids where k = 'addr')), '22023', 'payment_invalid', 'Pix desligado: recusado');
reset role;

select * from finish();
rollback;
