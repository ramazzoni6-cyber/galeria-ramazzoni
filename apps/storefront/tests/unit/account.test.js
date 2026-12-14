import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AccountService, accountConfig, parseAuthHash } from '../../src/data/AccountService.js';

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
