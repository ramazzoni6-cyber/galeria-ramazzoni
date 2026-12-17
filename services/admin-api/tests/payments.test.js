import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { createClock, startApp, startMockUpstream } from './helpers.js';
import { gatewayStatus } from '../src/payments.js';

const open = [];
afterEach(async () => { while (open.length) await open.pop().close(); });

test('formas de pagamento: lista pública com CORS; painel exige sessão', async () => {
  const clock = createClock();
  const up = await startMockUpstream(clock);
  up.restReply = () => ({ status: 200, data: [{ name: 'Pix', kind: 'pix', maxInstallments: 1 }] });
  const STORE = 'https://loja.invalid';
  const app = await startApp({ env: { STORE_ORIGIN: STORE }, upstream: up, clock });
  open.push(up, app);
  const r = await app.call('GET', '/api/payment/methods', { origin: STORE });
  assert.equal(r.status, 200);
  assert.equal(r.headers['access-control-allow-origin'], STORE);
  assert.equal(r.json.methods[0].name, 'Pix');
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
