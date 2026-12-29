import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { createClock, startApp, startMockUpstream } from './helpers.js';
import { gatewayStatus } from '../src/payments.js';

const open = [];
afterEach(async () => { while (open.length) await open.pop().close(); });

test('formas de pagamento: lista pública com CORS; painel exige sessão', async () => {
  const clock = createClock();
  const up = await startMockUpstream(clock);
  up.restReply = () => ({ status: 200, data: { methods: [{ name: 'Pix', kind: 'pix', maxInstallments: 1 }], pixDiscountPercent: 5 } });
  const STORE = 'https://loja.invalid';
  const app = await startApp({ env: { STORE_ORIGIN: STORE }, upstream: up, clock });
  open.push(up, app);
  const r = await app.call('GET', '/api/payment/methods', { origin: STORE });
  assert.equal(r.status, 200);
  assert.equal(r.headers['access-control-allow-origin'], STORE);
  assert.equal(r.json.methods[0].name, 'Pix');
  assert.equal(r.json.pixDiscountPercent, 5);
  assert.equal((await app.call('GET', '/api/payment/methods', { origin: 'https://outro.invalid' })).headers['access-control-allow-origin'], undefined);
  assert.equal((await app.call('GET', '/api/admin/payments/methods')).status, 401);
  assert.equal((await app.call('GET', '/api/admin/payments/gateway')).status, 401);
  assert.equal((await app.call('POST', '/api/admin/payments/methods', { body: { kind: 'pix', name: 'Pix', active: true } })).status, 401);
});

test('situação do gateway: só liga/desliga e modo de teste, sem credenciais', () => {
  assert.deepEqual(gatewayStatus(null), { mercadoPago: { enabled: false, sandbox: false } });
  assert.deepEqual(gatewayStatus({ accessToken: 'TEST-123' }), { mercadoPago: { enabled: true, sandbox: true } });
  const live = gatewayStatus({ accessToken: 'APP_USR-123', webhookSecret: 's' });
  assert.deepEqual(live, { mercadoPago: { enabled: true, sandbox: false } });
  assert.ok(!JSON.stringify(live).includes('APP_USR'));
});

test('desconto no Pix: só administrador com sessão; valor de 0 a 30', async () => {
  const { GOOD_CODE } = await import('./helpers.js');
  const clock = createClock();
  const up = await startMockUpstream(clock);
  const saved = [];
  up.restReply = (e) => {
    if (e.path === 'rpc/admin_payment_settings') return { status: 200, data: { pixDiscountPercent: 5 } };
    if (e.path === 'rpc/save_pix_discount') { saved.push(e.body); return { status: 204, data: null }; }
    return { status: 200, data: [] };
  };
  const app = await startApp({ upstream: up, clock });
  open.push(up, app);
  assert.equal((await app.call('PUT', '/api/admin/payments/pix-discount', { body: { percent: 5 } })).status, 401);
  up.addUser('adm@teste.invalid', { withFactor: true, role: 'admin' });
  up.addUser('ed@teste.invalid', { withFactor: true, role: 'editor' });
  const enter = async (email) => {
    const l = await app.call('POST', '/api/auth/login', { body: { email, password: 'senha-de-teste-123' } });
    const v = await app.call('POST', '/api/auth/mfa/verify', { body: { code: GOOD_CODE }, cookie: app.cookieOf(l), csrf: l.json.csrfToken });
    return { cookie: app.cookieOf(v), csrf: v.json.csrfToken };
  };
  const ed = await enter('ed@teste.invalid');
  assert.equal((await app.call('PUT', '/api/admin/payments/pix-discount', { body: { percent: 5 }, ...ed })).status, 403, 'editor não muda');
  const adm = await enter('adm@teste.invalid');
  assert.equal((await app.call('GET', '/api/admin/payments/pix-discount', adm)).json.percent, 5);
  for (const bad of [31, -1, '5', 2.555]) assert.equal((await app.call('PUT', '/api/admin/payments/pix-discount', { body: { percent: bad }, ...adm })).status, 422, `recusa ${bad}`);
  assert.equal((await app.call('PUT', '/api/admin/payments/pix-discount', { body: { percent: 7.5 }, ...adm })).status, 200);
  assert.deepEqual(saved, [{ p_percent: 7.5 }]);
});
