import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { GOOD_CODE, createClock, startApp, startMockUpstream } from './helpers.js';

const PASS = 'senha-de-teste-123';
const open = [];
afterEach(async () => { while (open.length) await open.pop().close(); });

async function setup() {
  const clock = createClock();
  const up = await startMockUpstream(clock);
  const logs = [];
  const app = await startApp({ upstream: up, clock, logLines: logs });
  open.push(up, app);
  const user = up.addUser('editor@teste.invalid', { withFactor: true });
  const l = await app.call('POST', '/api/auth/login', { body: { email: 'editor@teste.invalid', password: PASS } });
  const v = await app.call('POST', '/api/auth/mfa/verify', { body: { code: GOOD_CODE }, cookie: app.cookieOf(l), csrf: l.json.csrfToken });
  return { up, app, user, logs, cookie: app.cookieOf(v), csrf: v.json.csrfToken };
}

test('lista só autenticadores confirmados e marca o desta sessão', async () => {
  const { app, cookie, user } = await setup();
  user.factors.push({ id: 'f-pendente', factor_type: 'totp', status: 'unverified' });
  const r = await app.call('GET', '/api/auth/mfa/factors', { cookie });
  assert.equal(r.status, 200);
  assert.equal(r.json.factors.length, 1);
  assert.equal(r.json.factors[0].current, true);
  assert.equal(r.json.factors[0].label, 'Autenticador 1');
  assert.equal(r.json.max, 3);
});

test('sem login completo (só senha) não mexe em autenticador', async () => {
  const { app, up } = await setup();
  const l = await app.call('POST', '/api/auth/login', { body: { email: 'editor@teste.invalid', password: PASS } });
  const half = app.cookieOf(l);
  assert.equal((await app.call('GET', '/api/auth/mfa/factors', { cookie: half })).status, 403);
  assert.equal((await app.call('POST', '/api/auth/mfa/factors', { body: {}, cookie: half, csrf: l.json.csrfToken })).status, 403);
  assert.ok(!up.calls.includes('POST /auth/v1/factors'));
});

test('adicionar: QR, confirma com código do novo aparelho e passa a valer', async () => {
  const { app, cookie, csrf, user, logs } = await setup();
  const add = await app.call('POST', '/api/auth/mfa/factors', { body: {}, cookie, csrf });
  assert.equal(add.status, 200);
  assert.ok(add.json.qrCode.startsWith('data:image/svg+xml'));
  assert.equal((await app.call('POST', '/api/auth/mfa/factors/confirm', { body: { code: '000000' }, cookie, csrf })).status, 401);
  const ok = await app.call('POST', '/api/auth/mfa/factors/confirm', { body: { code: GOOD_CODE }, cookie, csrf });
  assert.equal(ok.status, 200);
  assert.equal(user.factors.filter((f) => f.status === 'verified').length, 2);
  const list = await app.call('GET', '/api/auth/mfa/factors', { cookie });
  assert.equal(list.json.factors.length, 2);
  assert.equal(list.json.factors.find((f) => f.current).id, user.factors[1].id);
  assert.ok(logs.some((l) => JSON.stringify(l).includes('mfa_factor_added')));
});

test('adicionar exige CSRF; limite de 3; cadastro pela metade é descartado', async () => {
  const { app, cookie, csrf, user, up } = await setup();
  assert.equal((await app.call('POST', '/api/auth/mfa/factors', { body: {}, cookie })).status, 403);
  await app.call('POST', '/api/auth/mfa/factors', { body: {}, cookie, csrf });
  const pending = user.factors.at(-1).id;
  await app.call('POST', '/api/auth/mfa/factors', { body: {}, cookie, csrf });
  assert.ok(up.calls.includes(`DELETE /auth/v1/factors/${pending}`));
  await app.call('POST', '/api/auth/mfa/factors/confirm', { body: { code: GOOD_CODE }, cookie, csrf });
  await app.call('POST', '/api/auth/mfa/factors', { body: {}, cookie, csrf });
  await app.call('POST', '/api/auth/mfa/factors/confirm', { body: { code: GOOD_CODE }, cookie, csrf });
  const fourth = await app.call('POST', '/api/auth/mfa/factors', { body: {}, cookie, csrf });
  assert.equal(fourth.status, 409);
  assert.equal(fourth.json.error, 'too_many_factors');
});

test('nunca remove o último autenticador', async () => {
  const { app, cookie, csrf, user } = await setup();
  const r = await app.call('POST', `/api/auth/mfa/factors/${user.factors[0].id}/remove`, { body: { code: GOOD_CODE }, cookie, csrf });
  assert.equal(r.status, 409);
  assert.equal(r.json.error, 'last_factor');
  assert.equal(user.factors.length, 1);
});

test('trocar de aparelho: remove o antigo com código do novo e encerra todas as sessões', async () => {
  const { app, cookie, csrf, user, up, logs } = await setup();
  await app.call('POST', '/api/auth/mfa/factors', { body: {}, cookie, csrf });
  await app.call('POST', '/api/auth/mfa/factors/confirm', { body: { code: GOOD_CODE }, cookie, csrf });
  const [old, novo] = user.factors.map((f) => f.id);

  assert.equal((await app.call('POST', `/api/auth/mfa/factors/${old}/remove`, { body: { code: '000000' }, cookie, csrf })).status, 401);
  assert.equal(user.factors.length, 2, 'código errado não remove nada');
  assert.equal((await app.call('POST', `/api/auth/mfa/factors/${old}/remove`, { body: { code: GOOD_CODE }, cookie })).status, 403, 'sem CSRF');

  up.calls.length = 0;
  const r = await app.call('POST', `/api/auth/mfa/factors/${old}/remove`, { body: { code: GOOD_CODE }, cookie, csrf });
  assert.equal(r.status, 200);
  assert.equal(r.json.loggedOut, true);
  assert.ok(up.calls.includes(`POST /auth/v1/factors/${novo}/challenge`), 'o código conferido é do autenticador que fica');
  assert.ok(up.calls.includes(`DELETE /auth/v1/factors/${old}`));
  assert.ok(up.calls.includes('POST /auth/v1/logout'));
  assert.deepEqual(user.factors.map((f) => f.id), [novo]);
  assert.equal((await app.call('GET', '/api/admin/me', { cookie })).status, 401, 'sessão encerrada');
  assert.ok(logs.some((l) => JSON.stringify(l).includes('mfa_factor_removed')));
});

test('remover: autenticador de outra conta ou inexistente dá 404; muitas tentativas bloqueiam', async () => {
  const { app, cookie, csrf, up } = await setup();
  const other = up.addUser('outro@teste.invalid', { withFactor: true });
  assert.equal((await app.call('POST', `/api/auth/mfa/factors/${other.factors[0].id}/remove`, { body: { code: GOOD_CODE }, cookie, csrf })).status, 404);
  await app.call('POST', '/api/auth/mfa/factors', { body: {}, cookie, csrf });
  await app.call('POST', '/api/auth/mfa/factors/confirm', { body: { code: GOOD_CODE }, cookie, csrf });
  const list = (await app.call('GET', '/api/auth/mfa/factors', { cookie })).json.factors;
  let last;
  for (let i = 0; i < 12; i += 1) last = await app.call('POST', `/api/auth/mfa/factors/${list[0].id}/remove`, { body: { code: '000000' }, cookie, csrf });
  assert.equal(last.status, 429);
});

test('com dois autenticadores, entrar aceita o código de qualquer um (ex.: celular novo)', async () => {
  const clock = createClock();
  const up = await startMockUpstream(clock);
  const app = await startApp({ upstream: up, clock, logLines: [] });
  open.push(up, app);
  const user = up.addUser('dois@teste.invalid', { withFactor: true });
  user.factors.push({ id: 'f-novo', factor_type: 'totp', status: 'verified', code: '654321' });
  const login = async () => {
    const l = await app.call('POST', '/api/auth/login', { body: { email: 'dois@teste.invalid', password: PASS } });
    return { cookie: app.cookieOf(l), csrf: l.json.csrfToken };
  };
  let s = await login();
  assert.equal((await app.call('POST', '/api/auth/mfa/verify', { body: { code: '111111' }, cookie: s.cookie, csrf: s.csrf })).status, 401);
  s = await login();
  const v = await app.call('POST', '/api/auth/mfa/verify', { body: { code: '654321' }, cookie: s.cookie, csrf: s.csrf });
  assert.equal(v.status, 200, 'código do segundo autenticador entra');
  const list = await app.call('GET', '/api/auth/mfa/factors', { cookie: app.cookieOf(v) });
  assert.equal(list.json.factors.find((f) => f.current).id, 'f-novo');
  s = await login();
  assert.equal((await app.call('POST', '/api/auth/mfa/verify', { body: { code: GOOD_CODE }, cookie: s.cookie, csrf: s.csrf })).status, 200, 'o antigo também, até ser removido');
});
