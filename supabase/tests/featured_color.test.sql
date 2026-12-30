-- Migração 25: cor principal do anúncio. Dados fictícios.
begin;
select * from no_plan();
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at) values
  ('9d000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'cor-cliente@test.example.invalid', now()),
  ('9d000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'cor-editor@test.example.invalid', now());
insert into public.user_roles (user_id, role, active) values ('9d000000-0000-0000-0000-000000000002', 'editor', true);
insert into public.products (id, slug) values ('9d000000-0000-0000-0000-0000000000a1', 'cor-moletom');
insert into public.product_revisions (id, product_id, revision_no, state, name) values
  ('9d000000-0000-0000-0000-0000000000d1', '9d000000-0000-0000-0000-0000000000a1', 1, 'approved', 'Moletom Cor');
insert into public.product_variants (product_id, sku, color_id, color_name, size, price_cents) values
  ('9d000000-0000-0000-0000-0000000000a1', 'COR-BEG-P', 'bege', 'Bege', 'P', 15990),
  ('9d000000-0000-0000-0000-0000000000a1', 'COR-PRE-P', 'preto', 'Preto', 'P', 15990),
  ('9d000000-0000-0000-0000-0000000000a1', 'COR-PRE-M', 'preto', 'Preto', 'M', 15990);
update public.products set status = 'published', published_revision_id = '9d000000-0000-0000-0000-0000000000d1' where id = '9d000000-0000-0000-0000-0000000000a1';
insert into public.public_catalog (product_id, slug, payload, published_at)
values ('9d000000-0000-0000-0000-0000000000a1', 'cor-moletom', private.build_catalog_payload('9d000000-0000-0000-0000-0000000000a1', '9d000000-0000-0000-0000-0000000000d1'), now());

create function pg_temp.act_as(p_uid uuid, p_aal text default 'aal1') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', p_aal)::text, true);
  perform set_config('request.jwt.claim.sub', p_uid::text, true);
  execute 'set local role authenticated';
end $$;

select is((select payload -> 'variants' -> 0 ->> 'colorId' from public.public_catalog where slug = 'cor-moletom'), 'bege', 'sem escolha: ordem alfabética');
select is((select payload ->> 'featuredColorId' from public.public_catalog where slug = 'cor-moletom'), null, 'sem escolha: sem cor principal');

set local role anon;
select throws_ok($$select public.set_featured_color('9d000000-0000-0000-0000-0000000000a1', 'preto')$$, '42501', null, 'visitante não escolhe');
reset role;
select pg_temp.act_as('9d000000-0000-0000-0000-000000000001');
select throws_ok($$select public.set_featured_color('9d000000-0000-0000-0000-0000000000a1', 'preto')$$, '42501', null, 'cliente não escolhe');
reset role;

select pg_temp.act_as('9d000000-0000-0000-0000-000000000002', 'aal2');
select throws_ok($$select public.set_featured_color('9d000000-0000-0000-0000-0000000000a1', 'azul')$$, '22023', 'color_not_found', 'cor que não existe');
select lives_ok($$select public.set_featured_color('9d000000-0000-0000-0000-0000000000a1', 'preto')$$, 'editor escolhe preto');
reset role;
select is((select featured_color_id from public.products where id = '9d000000-0000-0000-0000-0000000000a1'), 'preto', 'gravado');
select is((select payload ->> 'featuredColorId' from public.public_catalog where slug = 'cor-moletom'), 'preto', 'loja recebe a cor principal na hora');
select is((select payload -> 'variants' -> 0 ->> 'colorId' from public.public_catalog where slug = 'cor-moletom'), 'preto', 'variações com a principal primeiro');
select ok(exists(select 1 from public.audit_logs where action = 'featured_color_set'), 'auditado');

-- cor principal desativada: volta ao automático sem quebrar
update public.product_variants set active = false where color_id = 'preto' and product_id = '9d000000-0000-0000-0000-0000000000a1';
select is(private.build_catalog_payload('9d000000-0000-0000-0000-0000000000a1', '9d000000-0000-0000-0000-0000000000d1') ->> 'featuredColorId', null, 'cor desativada: automático');

select pg_temp.act_as('9d000000-0000-0000-0000-000000000002', 'aal2');
select lives_ok($$select public.set_featured_color('9d000000-0000-0000-0000-0000000000a1', null)$$, 'volta ao automático');
reset role;
select * from finish();
rollback;
