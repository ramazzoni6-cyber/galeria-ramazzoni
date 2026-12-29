import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { GOOD_CODE, createClock, startApp, startMockUpstream } from './helpers.js';

const open = [];
afterEach(async () => { while (open.length) await open.pop().close(); });
const SECRET = 'segredo-de-teste-com-mais-de-32-caracteres';

async function setup(env = { ADMIN_SESSION_SECRET: SECRET }) {
  const clock = createClock();
  const up = await startMockUpstream(clock);
  const user = up.addUser('admin@teste.invalid', { withFactor: true, role: 'admin' });
  const start = async (over = env) => { const app = await startApp({ env: over, upstream: up, clock }); open.push(app); return app; };
  open.push(up);
  const app = await start();
  const l = await app.call('POST', '/api/auth/login', { body: { email: 'admin@teste.invalid', password: user.password } });
  const v = await app.call('POST', '/api/auth/mfa/verify', { body: { code: GOOD_CODE }, cookie: app.cookieOf(l), csrf: l.json.csrfToken });
  assert.equal(v.status, 200);
  return { clock, start, app, cookie: app.cookieOf(v), csrf: v.json.csrfToken };
}

test('sessão sobrevive ao reinício, com cookie cifrado e o mesmo CSRF', async () => {
  const { start, cookie, csrf } = await setup();
  assert.ok(cookie.includes('.'));
  assert.ok(!cookie.includes('rt-'), 'o refresh token não aparece no cookie');
  const again = await start();
  const me = await again.call('GET', '/api/admin/me', { cookie });
  assert.equal(me.status, 200);
  assert.ok(again.cookieOf(me), 'devolve o cookie com o refresh token novo');
  assert.equal((await again.call('POST', '/api/auth/logout', { cookie: again.cookieOf(me), csrf })).status, 204);
});

test('cookie alterado, chave diferente, sem chave, prazo vencido ou depois de sair: não entra', async () => {
  const { clock, start, app, cookie, csrf } = await setup();
  const status = async (server, c) => (await server.call('GET', '/api/admin/me', { cookie: c })).status;
  // Troca a 6ª letra do fim por OUTRA (escolher pela letra trocada, não pela última: senão 1 vez em 64
  // a troca não muda nada e o teste falha à toa).
  const swap = cookie.at(-6) === 'A' ? 'B' : 'A';
  const tampered = `${cookie.slice(0, -6)}${swap}${cookie.slice(-5)}`;
  assert.notEqual(tampered, cookie);
  assert.equal(await status(await start(), tampered), 401);
  assert.equal(await status(await start({ ADMIN_SESSION_SECRET: `${SECRET}-outra` }), cookie), 401);
  assert.equal(await status(await start({}), cookie), 401);
  await app.call('POST', '/api/auth/logout', { cookie, csrf });
  assert.equal(await status(app, cookie), 401, 'sair vale no mesmo servidor');
  assert.equal(await status(await start(), cookie), 401, 'e o refresh token foi revogado');
  const other = await setup();
  other.clock.advance(31 * 60_000);
  assert.equal(await status(await other.start(), other.cookie), 401);
  assert.ok(clock);
});
