-- Migração 24: rodapé da loja. Dados fictícios (CNPJ de exemplo válido, telefone inventado).
begin;
select * from no_plan();
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at) values
  ('9c000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'rodape-cliente@test.example.invalid', now()),
  ('9c000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'rodape-admin@test.example.invalid', now());
insert into public.user_roles (user_id, role, active) values ('9c000000-0000-0000-0000-000000000002', 'admin', true);
create function pg_temp.act_as(p_uid uuid, p_aal text default 'aal1') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', p_aal)::text, true);
  perform set_config('request.jwt.claim.sub', p_uid::text, true);
  execute 'set local role authenticated';
end $$;

select ok(private.cnpj_valid('11222333000181'), 'CNPJ válido');
select ok(not private.cnpj_valid('11222333000180'), 'dígito errado');
select ok(not private.cnpj_valid('11111111111111'), 'repetido');

set local role anon;
select throws_ok($$select public.save_site_footer('{"brandName":"X"}')$$, '42501', null, 'visitante não grava');
reset role;
select pg_temp.act_as('9c000000-0000-0000-0000-000000000001');
select throws_ok($$select public.save_site_footer('{"brandName":"X"}')$$, '42501', null, 'cliente não grava');
reset role;

select pg_temp.act_as('9c000000-0000-0000-0000-000000000002', 'aal2');
select throws_ok($$select public.save_site_footer('{"cnpj":"11.222.333/0001-80"}')$$, '22023', 'invalid_cnpj', 'CNPJ inválido recusado');
select throws_ok($$select public.save_site_footer('{"phone":"123"}')$$, '22023', 'invalid_phone', 'telefone inválido');
select throws_ok($$select public.save_site_footer('{"brandName":"<script>alert(1)</script>"}')$$, '22023', 'invalid_footer', 'sem HTML');
select throws_ok($$select public.save_site_footer('{"googleBusinessUrl":"https://golpe.example/maps"}')$$, '22023', 'invalid_footer', 'link do Google só de domínio Google');
select throws_ok($$select public.save_site_footer('{"googleBusinessUrl":"javascript:alert(1)"}')$$, '22023', 'invalid_footer', 'sem javascript:');
select throws_ok($$select public.save_site_footer('{"seals":[{"text":"A","url":"http://x.example"}]}')$$, '22023', 'invalid_footer', 'selo só com https');
select throws_ok($$select public.save_site_footer(jsonb_build_object('seals', (select jsonb_agg(jsonb_build_object('text','S')) from generate_series(1,9))))$$, '22023', 'invalid_footer', 'no máximo 8 selos');
select is(public.save_site_footer('{
  "brandName":" Ramazzoni ", "legalName":"Ramazzoni Teste Ltda", "cnpj":"11.222.333/0001-81", "phone":"(16) 99999-0000", "whatsapp":true,
  "email":"Contato@Exemplo.com.br", "hours":"Seg a sex, 9h às 18h", "googleBusinessUrl":"https://maps.app.goo.gl/abc123",
  "address":{"street":"Rua Exemplo","number":"10","city":"Franca","state":"sp","cep":"14400-000","complement":""},
  "seals":[{"text":"Compra segura"},{"text":"Pagamento Mercado Pago","url":"https://www.mercadopago.com.br"}], "extra":"ignorado"}'),
  '{"brandName":"Ramazzoni","legalName":"Ramazzoni Teste Ltda","cnpj":"11222333000181","phone":"16999990000","whatsapp":true,
    "email":"contato@exemplo.com.br","hours":"Seg a sex, 9h às 18h","googleBusinessUrl":"https://maps.app.goo.gl/abc123",
    "address":{"street":"Rua Exemplo","number":"10","city":"Franca","state":"SP","cep":"14400000"},
    "seals":[{"text":"Compra segura"},{"text":"Pagamento Mercado Pago","url":"https://www.mercadopago.com.br"}]}'::jsonb,
  'grava limpo: só dígitos, sem campos vazios nem desconhecidos');
reset role;
select ok(exists(select 1 from public.audit_logs where action = 'site_footer_saved'), 'auditado');

set local role anon;
select is((select value ->> 'cnpj' from public.site_settings where key = 'footer'), '11222333000181', 'loja lê o rodapé sem login');
select throws_ok($$update public.site_settings set value = '{}' where key = 'footer'$$, '42501', null, 'visitante não altera direto');
reset role;
select * from finish();
rollback;
