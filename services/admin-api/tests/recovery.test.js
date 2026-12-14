import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { GOOD_CODE, createClock, fakeJwt, startApp, startMockUpstream } from './helpers.js';

const open = [];
const NEW_PASS = 'outra-senha-forte-9';

async function setup() {
  const clock = createClock();
  const up = await startMockUpstream(clock);
  const app = await startApp({ upstream: up, clock });
  open.push(up, app);
  const token = (u) => fakeJwt({ sub: u.id, aal: 'aal1', exp: Math.floor(clock.now() / 1000) + 900 });
  const reset = (body) => app.call('POST', '/api/auth/reset', { body });
  return { up, app, token, reset };
}

afterEach(async () => {
  while (open.length) await open.pop().close();
});

test('recover responde igual exista ou não a conta, e limita tentativas', async () => {
  const { app } = await setup();
  const ask = () => app.call('POST', '/api/auth/recover', { body: { email: 'ninguem@teste.invalid' } });
  const r = await ask();
  assert.deepEqual([r.status, r.json], [200, { ok: true }]);
  for (let i = 0; i < 4; i++) await ask();
  assert.equal((await ask()).status, 429);
  assert.equal((await app.call('POST', '/api/auth/recover', { body: { email: 'x' } })).status, 400);
  assert.equal((await app.call('POST', '/api/auth/recover', { body: { email: 'a@b.co' }, origin: 'https://outro.invalid' })).status, 403);
});

test('reset sem segundo fator (convite) define a senha', async () => {
  const { up, token, reset } = await setup();
  const u = up.addUser('novo@teste.invalid');
  const r = await reset({ token: token(u), password: NEW_PASS });
  assert.equal(r.status, 200);
  assert.equal(u.password, NEW_PASS);
});

test('reset com MFA exige o código certo', async () => {
  const { up, token, reset } = await setup();
  const u = up.addUser('editor@teste.invalid', { withFactor: true });
  const t = token(u);
  assert.equal((await reset({ token: t, password: NEW_PASS })).json.error, 'mfa_code_required');
  assert.equal((await reset({ token: t, password: NEW_PASS, code: '000000' })).json.error, 'invalid_code');
  assert.notEqual(u.password, NEW_PASS);
  assert.equal((await reset({ token: t, password: NEW_PASS, code: GOOD_CODE })).status, 200);
  assert.equal(u.password, NEW_PASS);
});

test('reset recusa senha curta, link inválido e conta que não é da equipe', async () => {
  const { up, token, reset } = await setup();
  const staff = up.addUser('editor@teste.invalid');
  const customer = up.addUser('cliente@teste.invalid', { noProfile: true });
  const blocked = up.addUser('bloqueado@teste.invalid', { active: false });
  assert.equal((await reset({ token: token(staff), password: 'curta' })).json.error, 'weak_password');
  assert.equal((await reset({ token: 'a.b.c', password: NEW_PASS })).json.error, 'invalid_link');
  for (const u of [customer, blocked]) {
    assert.equal((await reset({ token: token(u), password: NEW_PASS })).json.error, 'invalid_link');
    assert.notEqual(u.password, NEW_PASS);
  }
});
