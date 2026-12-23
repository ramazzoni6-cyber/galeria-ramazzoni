-- RAMAZZONI — THE GALLERY — testes pgTAP: banners do catálogo. Dados fictícios; revertido ao final.
begin;
select * from no_plan();

insert into auth.users (id, instance_id, aud, role, email) values
  ('ab000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'bn-admin@test.example.invalid'),
  ('ab000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'bn-editor@test.example.invalid');
insert into public.user_roles (user_id, role, active) values
  ('ab000000-0000-0000-0000-000000000001', 'admin', true), ('ab000000-0000-0000-0000-000000000002', 'editor', true);

create function pg_temp.act_as(p_uid uuid, p_aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', p_aal)::text, true);
  perform set_config('request.jwt.claim.sub', p_uid::text, true);
  execute 'set local role authenticated';
end $$;

select pg_temp.act_as('ab000000-0000-0000-0000-000000000002', 'aal2');
select throws_ok($$select public.create_banner('bb000000-0000-0000-0000-000000000009', 'Banner', null, 1600, 500, 'png', '[]')$$, '42501', null, 'editor não cria banner');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('media-public', 'banners/x/w480.webp')$$, '42501', null, 'editor não grava banner no bucket público');
select throws_ok($$insert into public.site_banners (id, alt, width, height, source_type, public_path, derivatives) values ('bb000000-0000-0000-0000-000000000008', 'x', 1, 1, 'png', 'banners/bb000000-0000-0000-0000-000000000008', '[]')$$, '42501', null, 'ninguém grava direto na tabela');
reset role;

select pg_temp.act_as('ab000000-0000-0000-0000-000000000001', 'aal1');
select throws_ok($$select public.create_banner('bb000000-0000-0000-0000-000000000009', 'Banner', null, 1600, 500, 'png', '[]')$$, '42501', null, 'administrador em aal1 não cria banner');
reset role;

select pg_temp.act_as('ab000000-0000-0000-0000-000000000001', 'aal2');
select lives_ok($$select public.create_banner('bb000000-0000-0000-0000-000000000001', 'Coleção de inverno', '/?mode=3d', 1600, 500, 'png', '[{"w":480,"h":150,"format":"webp","path":"banners/bb000000-0000-0000-0000-000000000001/w480.webp"}]')$$, 'administrador cria banner');
select lives_ok($$select public.create_banner('bb000000-0000-0000-0000-000000000002', 'Promoção', 'https://ramazzoni.com.br/privacidade', 2400, 800, 'svg', '[]')$$, 'administrador cria banner com link https');
select throws_ok($$select public.create_banner('bb000000-0000-0000-0000-000000000003', 'Link ruim', 'javascript:alert(1)', 1600, 500, 'png', '[]')$$, '23514', null, 'link javascript: é recusado');
select throws_ok($$select public.create_banner('bb000000-0000-0000-0000-000000000003', 'Link ruim', '//evil.example', 1600, 500, 'png', '[]')$$, '23514', null, 'link // (outro site disfarçado) é recusado');
select throws_ok($$select public.create_banner('bb000000-0000-0000-0000-000000000003', 'Link ruim', 'http://evil.example', 1600, 500, 'png', '[]')$$, '23514', null, 'link sem https é recusado');
select is((select sort_order from public.site_banners where id = 'bb000000-0000-0000-0000-000000000002'), 1, 'novo banner vai para o fim da fila');
select lives_ok($$insert into storage.objects (bucket_id, name) values ('media-public', 'banners/bb000000-0000-0000-0000-000000000001/w768.webp')$$, 'administrador grava em banners/');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('media-public', 'outro/w768.webp')$$, '42501', null, 'administrador não grava fora de banners/ e products/');
select lives_ok($$select public.update_banner('bb000000-0000-0000-0000-000000000002', 'Promoção', '', 0, false)$$, 'administrador desliga banner');
select is((select link from public.site_banners where id = 'bb000000-0000-0000-0000-000000000002'), null, 'link vazio vira sem link');
select is((select count(*) from public.site_banners), 2::bigint, 'administrador vê banners desligados');
select ok(exists(select 1 from public.audit_logs where action = 'banner_updated'), 'alteração auditada');
reset role;

set local role anon;
select is((select string_agg(alt, ',') from public.site_banners), 'Coleção de inverno', 'loja vê só banners ativos');
select throws_ok($$select public.delete_banner('bb000000-0000-0000-0000-000000000001')$$, '42501', null, 'visitante não exclui banner');
reset role;

select pg_temp.act_as('ab000000-0000-0000-0000-000000000001', 'aal2');
select is(jsonb_array_length(public.delete_banner('bb000000-0000-0000-0000-000000000001')), 1, 'exclusão devolve os arquivos para limpar');
select throws_ok($$select public.delete_banner('bb000000-0000-0000-0000-000000000001')$$, 'P0002', null, 'banner já excluído');
select lives_ok($$select public.create_banner(('bb000000-0000-0000-0000-00000000001' || g)::uuid, 'B' || g, null, 1600, 500, 'jpeg', '[]') from generate_series(0, 8) g$$, 'chega a 10 banners');
select throws_ok($$select public.create_banner('bb000000-0000-0000-0000-000000000099', 'Demais', null, 1600, 500, 'png', '[]')$$, '22023', 'too_many_banners', 'limite de 10 banners');
reset role;

select * from finish();
rollback;
