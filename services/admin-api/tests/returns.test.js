import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { afterEach, test } from 'node:test';
import { GOOD_CODE, createClock, startApp, startMockUpstream } from './helpers.js';

const PASS = 'senha-de-teste-123';
const ID = '11111111-1111-4111-8111-111111111111';
const KEY = 'k'.repeat(40);
const open = [];
afterEach(async () => { while (open.length) await open.pop().close(); });

async function setup({ role = 'admin', mp = true, payment = {}, refund = [201, { id: 1, status: 'approved' }], rpcs = {} } = {}) {
  const gw = [];
  const server = createServer((req, res) => {
    gw.push({ method: req.method, url: req.url, key: req.headers['x-idempotency-key'] });
    req.resume().on('end', () => {
      const [status, data] = req.method === 'POST' ? refund : [200, { id: 55, status: 'approved', external_reference: ID, transaction_amount: 172.35, ...payment }];
      res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(data));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const clock = createClock();
  const up = await startMockUpstream(clock);
  const env = mp ? { STORE_ORIGIN: 'https://loja.example.invalid', MP_ACCESS_TOKEN: 'APP_USR-x', MP_WEBHOOK_SECRET: 's', PAYMENT_DB_KEY: KEY, MP_API_URL: `http://127.0.0.1:${server.address().port}` } : {};
  const app = await startApp({ env, upstream: up, clock });
  open.push({ close: () => new Promise((r) => server.close(r)) }, up, app);
  up.addUser('u@teste.invalid', { role, withFactor: true });
  const replies = { order_refund_begin: { status: 200, data: { number: 6, ref: '55', totalCents: 17235 } }, gateway_mark_refunded: { status: 200, data: 'refunded' }, set_order_return: { status: 204, data: null }, ...rpcs };
  up.restReply = (e) => replies[e.path.replace('rpc/', '').split('?')[0]] ?? { status: 200, data: [] };
  const l = await app.call('POST', '/api/auth/login', { body: { email: 'u@teste.invalid', password: PASS } });
  const v = await app.call('POST', '/api/auth/mfa/verify', { body: { code: GOOD_CODE }, cookie: app.cookieOf(l), csrf: l.json.csrfToken });
  const call = (m, p, body) => app.call(m, p, { body, cookie: app.cookieOf(v), csrf: v.json.csrfToken });
  const rpc = (name) => up.rest.filter((r) => r.path === `rpc/${name}`);
  return { call, rpc, gw, paths: () => up.rest.map((r) => decodeURIComponent(r.path)), refund: (body = {}) => call('POST', `/api/admin/orders/${ID}/refund`, body), posts: () => gw.filter((c) => c.method === 'POST') };
}

test('reembolso: confere no banco, estorna no Mercado Pago e só então marca o pedido', async () => {
  const s = await setup();
  const r = await s.refund({ restock: true });
  assert.deepEqual([r.status, r.json.result], [200, 'refunded']);
  assert.deepEqual(s.rpc('order_refund_begin')[0].body, { p_order_id: ID, p_restock: true });
  assert.equal(s.posts().length, 1);
  assert.equal(s.posts()[0].url, '/v1/payments/55/refunds');
  assert.match(s.posts()[0].key, new RegExp(`^refund-${ID}-\\d+$`));
  assert.deepEqual(s.rpc('gateway_mark_refunded')[0].body, { p_key: KEY, p_order_id: ID, p_ref: '55' });
});

test('reembolso: pagamento já devolvido não é estornado de novo, só registrado', async () => {
  const s = await setup({ payment: { status: 'refunded' } });
  assert.equal((await s.refund()).status, 200);
  assert.equal(s.posts().length, 0);
  assert.equal(s.rpc('gateway_mark_refunded').length, 1);
});

test('reembolso: recusa, análise, valor diferente e queda do gateway não fecham o pedido', async () => {
  for (const [opts, status, error] of [
    [{ refund: [400, { message: 'saldo' }] }, 409, 'refund_rejected'],
    [{ refund: [201, { status: 'rejected' }] }, 409, 'refund_rejected'],
    [{ refund: [201, { status: 'in_process' }] }, 202, undefined],
    [{ refund: [503, {}] }, 502, 'gateway_unavailable'],
    [{ payment: { transaction_amount: 1 } }, 409, 'refund_mismatch'],
    [{ payment: { external_reference: 'outro' } }, 409, 'refund_mismatch'],
    [{ payment: { status: 'charged_back' } }, 409, 'refund_not_allowed'],
  ]) {
    const s = await setup(opts);
    const r = await s.refund();
    assert.deepEqual([r.status, r.json.error], [status, error], JSON.stringify(opts));
    assert.equal(s.rpc('gateway_mark_refunded').length, 0);
  }
});

test('reembolso: o banco barra antes de chamar o Mercado Pago', async () => {
  const s = await setup({ rpcs: { order_refund_begin: { status: 400, data: { code: '22023', message: 'return_not_received' } } } });
  const r = await s.refund();
  assert.deepEqual([r.status, r.json.error], [409, 'return_not_received']);
  assert.equal(s.gw.length, 0);
  const off = await setup({ mp: false });
  assert.equal((await off.refund()).json.error, 'refund_not_configured');
  const editor = await setup({ role: 'editor' });
  assert.equal((await editor.refund()).status, 403);
  assert.equal((await editor.call('PUT', `/api/admin/orders/${ID}/return`, { action: 'received' })).status, 403);
  assert.equal(editor.gw.length, 0);
});

test('devolução: ações válidas, recado obrigatório na recusa e lista de abertas', async () => {
  const s = await setup();
  const put = (b) => s.call('PUT', `/api/admin/orders/${ID}/return`, b);
  assert.equal((await put({ action: 'received' })).status, 200);
  assert.deepEqual(s.rpc('set_order_return')[0].body, { p_order_id: ID, p_action: 'received', p_message: '' });
  assert.equal((await put({ action: 'refunded' })).status, 422);
  assert.equal((await put({ action: 'received', restock: true })).status, 422);
  const bad = await setup({ rpcs: { set_order_return: { status: 400, data: { code: '22023', message: 'message_required' } } } });
  assert.equal((await bad.call('PUT', `/api/admin/orders/${ID}/return`, { action: 'rejected' })).json.error, 'message_required');
  const row = { id: ID, number: 6, status: 'paid', order_returns: { kind: 'cancel', status: 'requested', reason: null, message: null, requested_at: 'x' } };
  const one = await setup({ rpcs: { orders: { status: 200, data: [row] } } });
  assert.deepEqual((await one.call('GET', '/api/admin/orders?returns=open')).json.orders.map((o) => o.return?.status), ['requested']);
  assert.ok(one.rpc('orders').length === 0 && JSON.stringify(one.paths()).includes('order_returns!inner'), 'filtra no banco');
});
