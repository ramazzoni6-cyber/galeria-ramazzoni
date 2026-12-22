import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AccountService, accountConfig, deleteOptions, parseAuthHash, parseOAuthReturn } from '../../src/data/AccountService.js';

const env = { VITE_SUPABASE_URL: 'https://x.supabase.co/', VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_x', VITE_PRIVACY_URL: '/privacidade.html' };
const reply = (status, data) => ({ ok: status < 300, status, json: async () => data });
const memory = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k), m }; };

test('conta só liga com Supabase e política de privacidade', () => {
  assert.equal(accountConfig(env).url, 'https://x.supabase.co');
  for (const over of [{ VITE_PRIVACY_URL: '' }, { VITE_PRIVACY_URL: 'javascript:alert(1)' }, { VITE_PRIVACY_URL: '//outro.site' }, { VITE_SUPABASE_URL: '' }, { VITE_SUPABASE_PUBLISHABLE_KEY: '' }]) {
    assert.equal(accountConfig({ ...env, ...over }), null, JSON.stringify(over));
  }
});

test('links de e-mail: só cadastro e recuperação', () => {
  assert.deepEqual(parseAuthHash('#access_token=a&type=recovery&refresh_token=r'), { type: 'recovery', accessToken: 'a' });
  assert.equal(parseAuthHash('#access_token=a&type=magiclink'), null);
  assert.equal(parseAuthHash('#estacao-2'), null);
  assert.deepEqual(parseAuthHash('#error=access_denied&error_code=otp_expired'), { type: 'error' });
});

test('guarda só o refresh token; renova e encerra sessão inválida', async () => {
  const calls = [];
  let next = reply(200, { access_token: 'AT', refresh_token: 'RT1', expires_in: 3600 });
  const storage = memory();
  const service = new AccountService(accountConfig(env), { storage, fetchImpl: async (url, opt) => { calls.push({ url, opt }); return next; } });
  await service.signIn('a@b.co', 'senha');
  assert.deepEqual([...storage.m.values()], ['RT1']);
  next = reply(200, { profile: null });
  await service.load();
  assert.equal(calls.at(-1).url, 'https://x.supabase.co/rest/v1/rpc/account_get');
  assert.equal(calls.at(-1).opt.headers.Authorization, 'Bearer AT');
  service.expiresAt = 0;
  next = reply(400, { error_code: 'refresh_token_not_found' });
  await assert.rejects(service.load(), { code: 'signed_out' });
  assert.equal(service.hasSession(), false);
});

test('recuperação de senha não abre sessão', async () => {
  const calls = [];
  const storage = memory();
  const service = new AccountService(accountConfig(env), { storage, fetchImpl: async (url, opt) => { calls.push({ url, opt }); return reply(200, {}); } });
  await service.setPasswordFromRecovery('REC', 'senha-nova-123456');
  assert.equal(calls[0].opt.method, 'PUT');
  assert.equal(calls[0].opt.headers.Authorization, 'Bearer REC');
  assert.equal(storage.m.size, 0);
});

test('Google: botão só com o Google ligado no Supabase', async () => {
  const mk = (data) => new AccountService(accountConfig(env), { storage: memory(), session: memory(), fetchImpl: async () => reply(200, data) });
  assert.equal(await mk({ external: { google: true } }).googleEnabled(), true);
  assert.equal(await mk({ external: { google: false } }).googleEnabled(), false);
});

test('Google: PKCE — o segredo fica na aba e só o resumo vai ao Supabase', async () => {
  const calls = [];
  const storage = memory();
  const session = memory();
  const service = new AccountService(accountConfig(env), { storage, session, redirectTo: 'https://loja.test/', fetchImpl: async (url, opt) => { calls.push({ url, opt }); return reply(200, { access_token: 'AT', refresh_token: 'RT', expires_in: 3600 }); } });
  let went = '';
  await service.startGoogle((u) => { went = u; });
  const u = new URL(went);
  assert.equal(u.origin + u.pathname, 'https://x.supabase.co/auth/v1/authorize');
  assert.equal(u.searchParams.get('provider'), 'google');
  assert.equal(u.searchParams.get('redirect_to'), 'https://loja.test/');
  assert.equal(u.searchParams.get('code_challenge_method'), 's256');
  const { verifier } = JSON.parse(session.getItem('rmz_oauth'));
  assert.ok(!went.includes(verifier), 'o segredo não sai da aba');
  const digest = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))).toString('base64url');
  assert.equal(u.searchParams.get('code_challenge'), digest);

  assert.equal(service.hasPendingGoogle(), true);
  await service.finishGoogle('codigo-123');
  assert.equal(calls[0].url, 'https://x.supabase.co/auth/v1/token?grant_type=pkce');
  assert.deepEqual(JSON.parse(calls[0].opt.body), { auth_code: 'codigo-123', code_verifier: verifier });
  assert.deepEqual([...storage.m.values()], ['RT']);
  assert.equal(service.hasPendingGoogle(), false, 'o código vale uma vez');
  await assert.rejects(service.finishGoogle('codigo-123'), { code: 'oauth_expired' });
});

test('Google: login antigo expira e retorno sem início neste navegador é ignorado', async () => {
  const session = memory();
  const service = new AccountService(accountConfig(env), { storage: memory(), session, fetchImpl: async () => reply(200, {}) });
  session.setItem('rmz_oauth', JSON.stringify({ verifier: 'v', at: Date.now() - 16 * 60_000 }));
  await assert.rejects(service.finishGoogle('codigo-123'), { code: 'oauth_expired' });
  assert.equal(parseOAuthReturn('?code=codigo-123', '', false), null, 'link de terceiros não conecta ninguém');
  assert.deepEqual(parseOAuthReturn('?code=codigo-123&pedido=1', '', true), { code: 'codigo-123' });
  assert.deepEqual(parseOAuthReturn('?error=access_denied', '', true), { error: true });
  assert.deepEqual(parseOAuthReturn('', '#error=server_error', true), { error: true });
  assert.equal(parseOAuthReturn('?code=<script>', '', true), null);
});

test('excluir conta: senha para conta com e-mail; Google pede login recente', () => {
  const now = Date.parse('2026-12-22T12:00:00Z');
  const at = (min) => new Date(now - min * 60_000).toISOString();
  assert.deepEqual(deleteOptions({ app_metadata: { providers: ['email'] }, last_sign_in_at: at(1) }, now), { password: true, google: false, googleFresh: false });
  assert.deepEqual(deleteOptions({ app_metadata: { providers: ['google'] }, last_sign_in_at: at(60) }, now), { password: false, google: true, googleFresh: false });
  assert.deepEqual(deleteOptions({ app_metadata: { providers: ['google'] }, last_sign_in_at: at(2) }, now), { password: false, google: true, googleFresh: true });
  assert.equal(deleteOptions({ app_metadata: { providers: ['email', 'google'] }, last_sign_in_at: at(2) }, now).password, true);
  assert.equal(deleteOptions({ app_metadata: { providers: ['google'] }, last_sign_in_at: new Date(now + 60_000).toISOString() }, now).googleFresh, false, 'data no futuro não vale');
  assert.equal(deleteOptions(null, now).password, true);
});

test('Google: a volta lembra se era para continuar a exclusão', async () => {
  const session = memory();
  const service = new AccountService(accountConfig(env), { storage: memory(), session, fetchImpl: async () => reply(200, { access_token: 'A', refresh_token: 'R', expires_in: 60 }) });
  await service.startGoogle(() => {}, 'delete');
  assert.equal(await service.finishGoogle('codigo-123'), 'delete');
  await service.startGoogle(() => {}, 'outra-coisa');
  assert.equal(await service.finishGoogle('codigo-123'), '');
});
