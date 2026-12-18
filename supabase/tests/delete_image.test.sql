-- RAMAZZONI — THE GALLERY — testes pgTAP: excluir foto (delete_image e limpeza do bucket privado).
-- Dados fictícios; revertido ao final.

begin;
select * from no_plan();

insert into auth.users (id, instance_id, aud, role, email) values
  ('a9000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'di-admin@test.example.invalid'),
  ('a9000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'di-editor@test.example.invalid');
insert into public.user_roles (user_id, role, active) values
  ('a9000000-0000-0000-0000-000000000001', 'admin', true), ('a9000000-0000-0000-0000-000000000002', 'editor', true);
insert into public.products (id, slug) values ('b9000000-0000-0000-0000-000000000001', 'di-produto');
insert into public.product_revisions (id, product_id, name) values ('c9000000-0000-0000-0000-000000000001', 'b9000000-0000-0000-0000-000000000001', 'Produto de Teste');
insert into public.product_variants (id, product_id, sku, color_id, color_name, size, price_cents)
  values ('d9000000-0000-0000-0000-000000000001', 'b9000000-0000-0000-0000-000000000001', 'DI-1', 'preto', 'Preto', 'M', 19900);
insert into public.product_images (id, product_id, color_id, role, object_key, alt, width, height) values
  ('e9000000-0000-0000-0000-000000000001', 'b9000000-0000-0000-0000-000000000001', 'preto', 'exposicao', 'products/b9/e1/original.jpg', 'Foto 1', 1500, 2000),
  ('e9000000-0000-0000-0000-000000000002', 'b9000000-0000-0000-0000-000000000001', 'preto', 'costas', 'products/b9/e2/original.jpg', 'Foto 2', 1500, 2000),
  ('e9000000-0000-0000-0000-000000000003', 'b9000000-0000-0000-0000-000000000001', 'preto', 'costas', 'products/b9/e3/original.jpg', 'Foto 2 repetida', 1500, 2000);

create function pg_temp.act_as(p_uid uuid, p_aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', p_aal)::text, true);
  perform set_config('request.jwt.claim.sub', p_uid::text, true);
  execute 'set local role authenticated';
end $$;

select pg_temp.act_as('a9000000-0000-0000-0000-000000000002', 'aal2');
select throws_ok($$select public.delete_image('e9000000-0000-0000-0000-000000000003')$$, '42501', null, 'editor não exclui foto');
reset role;
select pg_temp.act_as('a9000000-0000-0000-0000-000000000001', 'aal1');
select throws_ok($$select public.delete_image('e9000000-0000-0000-0000-000000000003')$$, '42501', null, 'administrador sem MFA não exclui foto');
reset role;

select pg_temp.act_as('a9000000-0000-0000-0000-000000000001', 'aal2');
select lives_ok($$select public.delete_image('e9000000-0000-0000-0000-000000000003')$$, 'administrador exclui foto não publicada');
select is((select count(*)::int from public.product_images where product_id = 'b9000000-0000-0000-0000-000000000001'), 2, 'só a repetida saiu');
select throws_ok($$select public.delete_image('e9000000-0000-0000-0000-000000000003')$$, 'P0002', null, 'foto inexistente');
select throws_ok($$delete from public.product_images where id = 'e9000000-0000-0000-0000-000000000002'$$, '42501', null, 'exclusão direta na tabela continua bloqueada');

select public.publish_image('e9000000-0000-0000-0000-000000000001', 'products/b9/e1/aaa111', '[{"w":768,"h":1024,"format":"webp","path":"products/b9/e1/aaa111/w768.webp"}]'::jsonb);
select public.publish_image('e9000000-0000-0000-0000-000000000002', 'products/b9/e2/bbb222', '[{"w":768,"h":1024,"format":"webp","path":"products/b9/e2/bbb222/w768.webp"}]'::jsonb);
select public.publish_revision('c9000000-0000-0000-0000-000000000001');
select lives_ok($$select public.delete_image('e9000000-0000-0000-0000-000000000002')$$, 'exclui foto publicada quando sobra outra da cor');
select is((select jsonb_array_length(payload -> 'mediaSets' -> 'di-produto-preto') from public.public_catalog where slug = 'di-produto'), 1, 'a foto excluída saiu da vitrine');
select throws_ok($$select public.delete_image('e9000000-0000-0000-0000-000000000001')$$, '22023', 'color_would_lose_photo', 'não exclui a última foto de cor ativa publicada');
select is((select approved from public.product_images where id = 'e9000000-0000-0000-0000-000000000001'), true, 'a última foto continua publicada');
reset role;
select ok((select count(*) from public.audit_logs where target_id = 'e9000000-0000-0000-0000-000000000003') >= 1, 'exclusão fica na auditoria');
select ok(not has_function_privilege('anon', 'public.delete_image(uuid)', 'execute'), 'anônimo não executa delete_image');

select * from finish();
rollback;
