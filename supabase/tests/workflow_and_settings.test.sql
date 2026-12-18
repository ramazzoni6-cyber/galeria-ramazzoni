-- RAMAZZONI — THE GALLERY — testes pgTAP complementares (Fase 2): fluxo de revisão, publicação/republicação,
-- galeria, usuários, configurações, Storage, auditoria e estoque. Dados fictícios; revertido ao final.

begin;
select * from no_plan();

-- ---------------------------------------------------------------------------
-- Preparação (como dono do banco)
-- ---------------------------------------------------------------------------
insert into auth.users (id, instance_id, aud, role, email) values
  ('a1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'wf-admin@test.example.invalid'),
  ('a1000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'wf-editor@test.example.invalid'),
  ('a1000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'wf-novo@test.example.invalid');

insert into public.user_roles (user_id, role, active) values
  ('a1000000-0000-0000-0000-000000000001', 'admin', true),
  ('a1000000-0000-0000-0000-000000000002', 'editor', true);

insert into public.products (id, slug) values ('b1000000-0000-0000-0000-000000000001', 'wf-produto');
insert into public.product_revisions (id, product_id, name)
  values ('c1000000-0000-0000-0000-000000000001', 'b1000000-0000-0000-0000-000000000001', 'Nome v1');
insert into public.product_variants (id, product_id, sku, color_id, color_name, size) values
  ('d1000000-0000-0000-0000-000000000001', 'b1000000-0000-0000-0000-000000000001', 'WF-0001', 'preto', 'Preto', 'M'),
  ('d1000000-0000-0000-0000-000000000002', 'b1000000-0000-0000-0000-000000000001', 'WF-0002', 'preto', 'Preto', 'G');
insert into public.product_images (id, product_id, color_id, role, object_key, public_path, alt, width, height, sort_order, approved)
  values ('e1000000-0000-0000-0000-000000000001', 'b1000000-0000-0000-0000-000000000001', 'preto', 'exposicao',
          'products/wf/preto/1.webp', 'products/wf/preto/1.webp', 'Peça de teste, frente', 768, 1024, 1, true);
insert into public.site_settings (key, value, is_public) values
  ('wf.publica', '{"v":1}', true), ('wf.privada', '{"v":2}', false);
insert into public.payment_settings (id, verified) values (1, false) on conflict (id) do nothing;
insert into storage.objects (bucket_id, name) values ('media-public', 'wf/pub.webp');

create function pg_temp.act_as(p_uid uuid, p_aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', p_aal)::text, true);
  perform set_config('request.jwt.claim.sub', p_uid::text, true);
  execute 'set local role authenticated';
end $$;

-- Conta linhas afetadas por um UPDATE/DELETE (CTE de escrita só é permitida no nível superior).
create function pg_temp.affected(p_sql text) returns bigint language plpgsql as $$
declare n bigint;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return n;
end $$;

-- ---------------------------------------------------------------------------
-- A. Fluxo de revisão e numeração
-- ---------------------------------------------------------------------------
select pg_temp.act_as('a1000000-0000-0000-0000-000000000002', 'aal2');
select lives_ok($$select public.submit_revision_for_review('c1000000-0000-0000-0000-000000000001')$$, 'editor envia a revisão para análise');
select is((select state::text from public.product_revisions where id = 'c1000000-0000-0000-0000-000000000001'), 'in_review', 'revisão ficou em análise');
select is(pg_temp.affected($q$update public.product_revisions set name = 'Editado em análise' where id = 'c1000000-0000-0000-0000-000000000001'$q$),
          0::bigint, 'editor não edita revisão que está em análise');
select throws_ok($$select public.submit_revision_for_review('c1000000-0000-0000-0000-000000000001')$$, '22023', null, 'não reenvia revisão que já está em análise');
select throws_ok($$select public.return_revision_to_draft('c1000000-0000-0000-0000-000000000001')$$, '42501', null, 'editor não devolve revisão a rascunho');
reset role;

select pg_temp.act_as('a1000000-0000-0000-0000-000000000001', 'aal2');
select lives_ok($$select public.return_revision_to_draft('c1000000-0000-0000-0000-000000000001')$$, 'admin devolve a revisão a rascunho');
select throws_ok($$select public.return_revision_to_draft('c1000000-0000-0000-0000-000000000001')$$, '22023', null, 'não devolve revisão que já é rascunho');
reset role;

select pg_temp.act_as('a1000000-0000-0000-0000-000000000002', 'aal2');
select is(pg_temp.affected($q$update public.product_revisions set name = 'Nome v1' where id = 'c1000000-0000-0000-0000-000000000001'$q$),
          1::bigint, 'editor volta a editar o rascunho');
select lives_ok($$insert into public.product_revisions (product_id, name) values ('b1000000-0000-0000-0000-000000000001', 'Nome v2')$$,
                'editor cria segunda revisão');
select is((select max(revision_no) from public.product_revisions where product_id = 'b1000000-0000-0000-0000-000000000001'),
          2, 'numeração da revisão é sequencial');

-- Variante: identificadores são imutáveis; desativar é permitido.
select throws_ok($$update public.product_variants set sku = 'WF-9999' where id = 'd1000000-0000-0000-0000-000000000001'$$, '42501', null, 'editor não altera o SKU');
select throws_ok($$update public.product_variants set color_id = 'azul' where id = 'd1000000-0000-0000-0000-000000000001'$$, '42501', null, 'editor não altera a cor-id');

-- Editar o texto alternativo derruba a aprovação da foto.
select lives_ok($$update public.product_images set alt = 'Texto alternativo novo' where id = 'e1000000-0000-0000-0000-000000000001'$$, 'editor edita o texto alternativo');
select is((select approved from public.product_images where id = 'e1000000-0000-0000-0000-000000000001'), false, 'alterar o alt invalida a aprovação');
reset role;

-- ---------------------------------------------------------------------------
-- B. Validações das RPCs administrativas
-- ---------------------------------------------------------------------------
select pg_temp.act_as('a1000000-0000-0000-0000-000000000001', 'aal2');
select throws_ok($$select public.set_variant_price('d1000000-0000-0000-0000-000000000001', -1, null)$$, '22023', null, 'preço negativo é recusado');
select throws_ok($$select public.set_variant_price('d1000000-0000-0000-0000-000000000001', 1000, 900)$$, '22023', null, 'preço "de" menor que o preço atual é recusado');
select throws_ok($$select public.set_variant_price('d1000000-0000-0000-0000-00000000dead', 1000, null)$$, 'P0002', null, 'variante inexistente é recusada');
select throws_ok($$select public.publish_revision('c1000000-0000-0000-0000-00000000dead')$$, 'P0002', null, 'revisão inexistente é recusada');
select throws_ok($$select public.adjust_stock('d1000000-0000-0000-0000-000000000001', 0, 'sem variação')$$, '22023', null, 'ajuste de estoque zero é recusado');
select throws_ok($$select public.adjust_stock('d1000000-0000-0000-0000-000000000001', 3, 'x')$$, '22023', null, 'motivo curto demais é recusado');
select lives_ok($$select public.adjust_stock('d1000000-0000-0000-0000-000000000001', 7, 'entrada inicial de teste')$$, 'ajuste válido de estoque');
select is((select count(*) from public.inventory_movements where variant_id = 'd1000000-0000-0000-0000-000000000001'), 1::bigint, 'movimento de estoque registrado');
select throws_ok($$select public.set_exhibition(6::smallint, 'b1000000-0000-0000-0000-000000000001', 'preto', true)$$, '22023', null, 'estação fora de 1–5 é recusada');
select throws_ok($$select public.set_exhibition(2::smallint, null, null, true)$$, '22023', null, 'estação ativa exige produto e cor');
select throws_ok($$select public.set_user_role('a1000000-0000-0000-0000-00000000dead', 'editor', true)$$, 'P0002', null, 'usuário inexistente é recusado');
reset role;

-- ---------------------------------------------------------------------------
-- C. Publicação, snapshot e republicação
-- ---------------------------------------------------------------------------
select pg_temp.act_as('a1000000-0000-0000-0000-000000000001', 'aal2');
select lives_ok($$select public.set_variant_price('d1000000-0000-0000-0000-000000000001', 19900, null)$$, 'admin define preço da variante M');
select lives_ok($$select public.set_variant_price('d1000000-0000-0000-0000-000000000002', 19900, 24900)$$, 'admin define preço com "de/por" na variante G');
select throws_ok($$select public.publish_revision('c1000000-0000-0000-0000-000000000001')$$, '23514', 'publish_validation_failed',
                 'publicação é bloqueada enquanto a foto não está reaprovada');
select lives_ok($$select public.set_image_approval('e1000000-0000-0000-0000-000000000001', true)$$, 'admin reaprova a foto');
select lives_ok($$select public.publish_revision('c1000000-0000-0000-0000-000000000001')$$, 'admin publica a revisão 1');
reset role;

set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select ok((select jsonb_path_exists(payload, '$.variants[*] ? (@.sku == "WF-0001" && @.priceCents == 19900)')
             from public.public_catalog where slug = 'wf-produto'), 'loja mostra o preço publicado');
select ok((select jsonb_path_exists(payload, '$.variants[*] ? (@.sku == "WF-0002" && @.compareAtPriceCents == 24900)')
             from public.public_catalog where slug = 'wf-produto'), 'loja mostra o preço "de" publicado');
reset role;

select pg_temp.act_as('a1000000-0000-0000-0000-000000000001', 'aal2');
select lives_ok($$select public.set_variant_price('d1000000-0000-0000-0000-000000000001', 24900, null)$$, 'admin muda o preço depois de publicar');
select lives_ok($$select public.set_variant_availability('d1000000-0000-0000-0000-000000000001', 'in_stock')$$, 'admin muda a disponibilidade');
reset role;

set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select ok((select jsonb_path_exists(payload, '$.variants[*] ? (@.sku == "WF-0001" && @.priceCents == 19900)')
             from public.public_catalog where slug = 'wf-produto'), 'mudança de preço NÃO chega à loja antes de republicar');
reset role;

select pg_temp.act_as('a1000000-0000-0000-0000-000000000001', 'aal2');
select lives_ok($$select public.publish_revision('c1000000-0000-0000-0000-000000000001')$$, 'republicar a revisão vigente é permitido (idempotente)');
reset role;

set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select ok((select jsonb_path_exists(payload, '$.variants[*] ? (@.sku == "WF-0001" && @.priceCents == 24900 && @.availability == "in_stock")')
             from public.public_catalog where slug = 'wf-produto'), 'republicar leva preço e disponibilidade novos à loja');
select is((select count(*) from public.public_catalog where slug = 'wf-produto'), 1::bigint, 'republicar não duplica a linha da projeção');
select is((select payload ->> 'name' from public.public_catalog where slug = 'wf-produto'), 'Nome v1', 'rascunho "Nome v2" não vaza para a loja');
reset role;

-- ---------------------------------------------------------------------------
-- D. Galeria 3D
-- ---------------------------------------------------------------------------
select pg_temp.act_as('a1000000-0000-0000-0000-000000000001', 'aal2');
select lives_ok($$select public.set_exhibition(2::smallint, 'b1000000-0000-0000-0000-000000000001', 'preto', true)$$, 'admin ativa a estação 2');
reset role;

set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select is((select payload -> 'cover' ->> 'role' from public.public_gallery where station = 2), 'exposicao', 'estação usa a foto de exposição como capa');
reset role;

select pg_temp.act_as('a1000000-0000-0000-0000-000000000001', 'aal2');
select lives_ok($$select public.set_exhibition(2::smallint, 'b1000000-0000-0000-0000-000000000001', 'azul', true)$$, 'admin aponta a estação para uma cor inexistente');
reset role;

set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select is((select count(*) from public.public_gallery where station = 2), 0::bigint, 'cor inexistente tira a estação da galeria pública');
reset role;

-- ---------------------------------------------------------------------------
-- E. Substituição de revisão
-- ---------------------------------------------------------------------------
select pg_temp.act_as('a1000000-0000-0000-0000-000000000002', 'aal2');
select lives_ok($$select public.submit_revision_for_review((select id from public.product_revisions
                    where product_id = 'b1000000-0000-0000-0000-000000000001' and revision_no = 2))$$, 'editor envia a revisão 2');
reset role;

select pg_temp.act_as('a1000000-0000-0000-0000-000000000001', 'aal2');
select lives_ok($$select public.publish_revision((select id from public.product_revisions
                    where product_id = 'b1000000-0000-0000-0000-000000000001' and revision_no = 2))$$, 'admin publica a revisão 2');
select is((select state::text from public.product_revisions where id = 'c1000000-0000-0000-0000-000000000001'), 'superseded', 'revisão 1 vira "superseded"');
select throws_ok($$select public.publish_revision('c1000000-0000-0000-0000-000000000001')$$, '22023', null, 'revisão substituída não pode ser publicada de novo');
reset role;

set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select is((select payload ->> 'name' from public.public_catalog where slug = 'wf-produto'), 'Nome v2', 'loja passa a exibir a revisão 2');
reset role;

-- ---------------------------------------------------------------------------
-- F. Usuários: convite, revogação imediata e visibilidade de perfis
-- ---------------------------------------------------------------------------
select pg_temp.act_as('a1000000-0000-0000-0000-000000000003', 'aal2');
select is((select count(*) from public.products), 0::bigint, 'usuário sem perfil não vê produtos');
reset role;

select pg_temp.act_as('a1000000-0000-0000-0000-000000000001', 'aal2');
select lives_ok($$select public.set_user_role('a1000000-0000-0000-0000-000000000003', 'editor', true)$$, 'admin concede perfil de editor');
reset role;

select pg_temp.act_as('a1000000-0000-0000-0000-000000000003', 'aal2');
select ok((select count(*) from public.products) >= 1, 'novo editor passa a ver produtos');
reset role;

select pg_temp.act_as('a1000000-0000-0000-0000-000000000001', 'aal2');
select lives_ok($$select public.set_user_role('a1000000-0000-0000-0000-000000000003', 'editor', false)$$, 'admin bloqueia o usuário');
reset role;

select pg_temp.act_as('a1000000-0000-0000-0000-000000000003', 'aal2');
select is((select count(*) from public.products), 0::bigint, 'bloqueio tem efeito imediato (mesmo com JWT válido e aal2)');
reset role;

select pg_temp.act_as('a1000000-0000-0000-0000-000000000002', 'aal2');
select is((select count(*) from public.user_roles), 1::bigint, 'editor só enxerga o próprio perfil');
reset role;

select pg_temp.act_as('a1000000-0000-0000-0000-000000000001', 'aal2');
select ok((select count(*) from public.user_roles) >= 3, 'admin enxerga todos os perfis');
reset role;

-- ---------------------------------------------------------------------------
-- G. Configurações do site e condições de pagamento
-- ---------------------------------------------------------------------------
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select is((select count(*) from public.site_settings where key like 'wf.%'), 1::bigint, 'anon lê apenas configurações públicas');
select throws_ok($$select * from public.payment_settings$$, '42501', null, 'anon não lê condições de pagamento');
reset role;

select pg_temp.act_as('a1000000-0000-0000-0000-000000000002', 'aal2');
select is((select count(*) from public.site_settings where key like 'wf.%'), 1::bigint, 'editor também só lê configurações públicas');
select throws_ok($$insert into public.site_settings (key, value) values ('wf.editor', '{}')$$, '42501', null, 'editor não cria configurações');
select is(pg_temp.affected($q$update public.payment_settings set max_installments = 12$q$),
          0::bigint, 'editor não altera condições de pagamento');
reset role;

select pg_temp.act_as('a1000000-0000-0000-0000-000000000001', 'aal2');
select is((select count(*) from public.site_settings where key like 'wf.%'), 2::bigint, 'admin lê todas as configurações');
select lives_ok($$insert into public.site_settings (key, value, is_public) values ('wf.admin', '{"ok":true}', false)$$, 'admin cria configuração');
select throws_ok($$insert into public.site_settings (key, value) values ('CHAVE INVALIDA', '{}')$$, '23514', null, 'chave fora do padrão é recusada');
select is(pg_temp.affected($q$update public.payment_settings set max_installments = 3 where id = 1$q$),
          1::bigint, 'admin altera condições de pagamento');
select throws_ok($$update public.payment_settings set pix_discount_percent = 150 where id = 1$$, '23514', null, 'desconto PIX acima de 100% é recusado');
reset role;

-- ---------------------------------------------------------------------------
-- H. Storage
-- ---------------------------------------------------------------------------
select pg_temp.act_as('a1000000-0000-0000-0000-000000000002', 'aal2');
select lives_ok($$insert into storage.objects (bucket_id, name) values ('media-private', 'products/wf/preto/novo.webp')$$, 'editor envia ao bucket privado em products/');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('media-private', 'outro/novo.webp')$$, '42501', null, 'editor não envia fora do prefixo products/');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('media-public', 'wf/editor.webp')$$, '42501', null, 'editor não escreve no bucket público');
-- O Storage bloqueia DELETE direto por gatilho próprio; aqui garantimos que NÃO criamos política de
-- UPDATE/DELETE/ALL nos nossos buckets (arquivos não são sobrescritos nem apagados por clientes).
select is((select count(*) from pg_policies
            where schemaname = 'storage' and tablename = 'objects'
              and policyname like 'media\_%' and cmd in ('UPDATE', 'ALL')),
          0::bigint, 'nenhuma política de UPDATE nos buckets de mídia (arquivos nunca são sobrescritos)');
-- Exceções: o administrador remove derivados públicos ao despublicar e arquivos privados de fotos já excluídas.
select is((select string_agg(policyname, ',' order by policyname) from pg_policies
            where schemaname = 'storage' and tablename = 'objects'
              and policyname like 'media\_%' and cmd = 'DELETE'),
          'media_private_admin_delete_orphans,media_public_admin_delete', 'exclusões permitidas: só administrador (privado: apenas fotos já excluídas)');
select ok((select count(*) from storage.objects where bucket_id = 'media-private') >= 1, 'editor lê o bucket privado');
reset role;

select pg_temp.act_as('a1000000-0000-0000-0000-000000000002', 'aal1');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('media-private', 'products/wf/aal1.webp')$$, '42501', null, 'editor em aal1 não envia arquivos');
reset role;

set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select is((select count(*) from storage.objects where bucket_id = 'media-private'), 0::bigint, 'anon não lê o bucket privado');
select is((select count(*) from storage.objects where bucket_id = 'media-public' and name = 'wf/pub.webp'), 1::bigint, 'anon lê o bucket público');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('media-public', 'wf/anon.webp')$$, '42501', null, 'anon não escreve no bucket público');
reset role;

-- ---------------------------------------------------------------------------
-- I. Auditoria
-- ---------------------------------------------------------------------------
select pg_temp.act_as('a1000000-0000-0000-0000-000000000001', 'aal2');
select is((select actor from public.audit_logs where action = 'publish_revision' order by id desc limit 1),
          'a1000000-0000-0000-0000-000000000001'::uuid, 'auditoria grava o ator vindo do JWT');
select ok(exists (select 1 from public.audit_logs where action = 'set_variant_price' and changes ? 'price_cents'), 'auditoria registra a alteração de preço');
select ok(exists (select 1 from public.audit_logs where action = 'update_product_images' and actor = 'a1000000-0000-0000-0000-000000000002'),
          'auditoria registra edições do editor');
select ok(not exists (select 1 from public.audit_logs where changes::text ~* 'senha|password|token|secret'), 'auditoria não contém segredos');
reset role;

-- ---------------------------------------------------------------------------
-- J. Arquivamento
-- ---------------------------------------------------------------------------
select pg_temp.act_as('a1000000-0000-0000-0000-000000000001', 'aal2');
select lives_ok($$select public.archive_product('b1000000-0000-0000-0000-000000000001')$$, 'admin arquiva o produto');
select throws_ok($$select public.publish_revision((select id from public.product_revisions
                    where product_id = 'b1000000-0000-0000-0000-000000000001' and revision_no = 2))$$, '22023', 'product_archived',
                 'produto arquivado não pode ser republicado');
reset role;

select * from finish();
rollback;
