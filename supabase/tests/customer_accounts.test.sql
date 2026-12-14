-- Fase 11: conta do cliente. O ponto principal: com cadastro público, um estranho logado não vê nada.
begin;
select * from no_plan();
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at) values
  ('ca000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'cli-a@test.example.invalid', now()),
  ('ca000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'cli-b@test.example.invalid', now()),
  ('ca000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'cli-nc@test.example.invalid', null),
  ('ca000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'cli-adm@test.example.invalid', now());
insert into public.user_roles (user_id, role, active) values ('ca000000-0000-0000-0000-000000000004', 'admin', true);
insert into public.customers (name, email) values ('Balcão', 'cli-a@test.example.invalid');
insert into public.products (id, slug) values ('cb000000-0000-0000-0000-000000000001', 'conta-produto');
insert into public.product_variants (product_id, sku, color_id, color_name, size) values
  ('cb000000-0000-0000-0000-000000000001', 'CONTA-P', 'preto', 'Preto', 'P');
create function pg_temp.act_as(p_uid uuid, p_aal text default 'aal1') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', p_aal)::text, true);
  perform set_config('request.jwt.claim.sub', p_uid::text, true);
  execute 'set local role authenticated';
end $$;
-- Quantas linhas, no total, o usuário atual enxerga nas tabelas que não são vitrine pública.
create function pg_temp.visible_rows() returns bigint language plpgsql as $$
declare t text; n bigint; total bigint := 0;
begin
  for t in select format('%I.%I', schemaname, tablename) from pg_tables
            where schemaname = 'public' and tablename not in ('public_catalog', 'public_gallery', 'site_settings') loop
    begin
      execute 'select count(*) from ' || t into n;
      total := total + n;
    exception when insufficient_privilege then null;
    end;
  end loop;
  return total;
end $$;

select pg_temp.act_as('ca000000-0000-0000-0000-000000000001', 'aal2');
select is(pg_temp.visible_rows(), 0::bigint, 'cliente não lê nenhuma tabela interna (nem com aal2)');
select throws_ok($$select public.save_customer(null, 'X', null, null, null)$$, '42501', null, 'cliente não usa RPC do painel');
select throws_ok($$select public.list_staff()$$, '42501', null, 'cliente não lista a equipe');
select throws_ok($$select public.set_user_role('ca000000-0000-0000-0000-000000000001', 'admin', true)$$, '42501', null, 'cliente não se promove');
select throws_ok($$insert into public.products (slug) values ('invasor')$$, '42501', null, 'cliente não cria produto');
select throws_ok($$insert into public.user_roles (user_id, role) values ('ca000000-0000-0000-0000-000000000001', 'admin')$$, '42501', null, 'cliente não grava perfil');
select is((select count(*)::int from storage.objects where bucket_id = 'media-private'), 0, 'cliente não vê originais');

select is(public.account_get() -> 'profile', 'null'::jsonb, 'conta nova sem perfil (não herda cadastro do balcão)');
select throws_ok($$select public.account_save_profile('Cliente A', '', false)$$, '22023', 'consent_required', 'exige aceite da privacidade');
select lives_ok($$select public.account_save_profile('Cliente A', '11 90000-0000', true)$$, 'cria perfil');
select lives_ok($$select public.account_save_address(null, 'Cliente A', '01001000', 'Praça da Sé', '1', '', 'Sé', 'São Paulo', 'sp')$$, 'salva endereço');
select is(public.account_get() #>> '{addresses,0,state}', 'SP', 'lê o próprio endereço');
reset role;
create temp table addr as select id from public.customer_addresses;
grant select on addr to authenticated;

select pg_temp.act_as('ca000000-0000-0000-0000-000000000002');
select lives_ok($$select public.account_save_profile('Cliente B', '', true)$$, 'outra conta');
select is(jsonb_array_length(public.account_get() -> 'addresses'), 0, 'não vê endereço alheio');
select throws_ok(format($$select public.account_delete_address(%L)$$, (select id from addr)), 'P0002', 'address_not_found', 'não apaga endereço alheio');
select throws_ok(format($$select public.account_save_address(%L, 'Cliente B', '01001000', 'Rua', '1', '', 'Centro', 'Cidade', 'SP')$$, (select id from addr)), 'P0002', 'address_not_found', 'não altera endereço alheio');
reset role;

select pg_temp.act_as('ca000000-0000-0000-0000-000000000003');
select throws_ok($$select public.account_get()$$, '42501', null, 'e-mail não confirmado não entra');
reset role;
set local role anon;
select throws_ok($$select public.account_get()$$, '42501', null, 'anônimo não entra');
reset role;
select pg_temp.act_as('ca000000-0000-0000-0000-000000000004', 'aal2');
select throws_ok($$select public.account_delete()$$, '22023', 'staff_account', 'conta da equipe não se exclui pela loja');
reset role;

-- Exclusão com pedido: anonimiza e mantém o pedido. Sem pedido: apaga.
insert into public.orders (customer_id, subtotal_cents, status, shipping_address)
  select id, 100, 'paid', 'Praça da Sé, 1' from public.customers where auth_user_id = 'ca000000-0000-0000-0000-000000000001';
select pg_temp.act_as('ca000000-0000-0000-0000-000000000001');
select is(jsonb_array_length(public.account_get() -> 'orders'), 1, 'vê o próprio pedido');
select throws_ok($$select public.account_delete()$$, '22023', 'open_orders', 'não exclui com pedido em andamento');
reset role;
update public.orders set status = 'delivered' where subtotal_cents = 100;
select pg_temp.act_as('ca000000-0000-0000-0000-000000000001');
select lives_ok($$select public.account_delete()$$, 'exclui a conta');
reset role;
select is((select count(*)::int from auth.users where id = 'ca000000-0000-0000-0000-000000000001'), 0, 'login apagado');
select is((select count(*)::int from public.customers where name = 'Cliente removido' and email is null and phone is null), 1, 'cadastro anonimizado');
select is((select count(*)::int from public.orders where shipping_address is null and subtotal_cents = 100), 1, 'pedido mantido sem endereço');
select pg_temp.act_as('ca000000-0000-0000-0000-000000000002');
select lives_ok($$select public.account_delete()$$, 'exclui conta sem pedido');
reset role;
select is((select count(*)::int from public.customers where name = 'Cliente B'), 0, 'sem pedido, cadastro apagado');
select * from finish();
rollback;
