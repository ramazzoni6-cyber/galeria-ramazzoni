import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { GOOD_CODE, createClock, startApp, startMockUpstream } from './helpers.js';

const PASS = 'senha-de-teste-123';
const ID = '11111111-1111-4111-8111-111111111111';
const open = [];

async function setup() {
  const clock = createClock();
  const up = await startMockUpstream(clock);
  const app = await startApp({ upstream: up, clock });
  open.push(up, app);
  up.addUser('editor@teste.invalid', { role: 'editor', withFactor: true });
  up.addUser('admin@teste.invalid', { role: 'admin', withFactor: true });
  up.calls = [];
  up.next = null;
  up.restReply = (e) => {
    up.calls.push(e.path);
    if (up.next) { const n = up.next; up.next = null; return n; }
    if (e.path === 'rpc/create_order') return { status: 200, data: { id: ID, number: 7 } };
    if (e.path === 'rpc/save_customer') return { status: 200, data: ID };
    if (e.path === 'rpc/order_report') return { status: 200, data: { orders: 1, totalCents: 100 } };
    return { status: 200, data: [] };
  };
  return { up, app };
}
afterEach(async () => { while (open.length) await open.pop().close(); });
async function session(app, email) {
  const l = await app.call('POST', '/api/auth/login', { body: { email, password: PASS } });
  const v = await app.call('POST', '/api/auth/mfa/verify', { body: { code: GOOD_CODE }, cookie: app.cookieOf(l), csrf: l.json.csrfToken });
  const cookie = app.cookieOf(v); const csrf = v.json.csrfToken;
  return { call: (m, p, body) => app.call(m, p, { body, cookie, csrf }) };
}
const data = (up) => up.calls.filter((c) => !c.includes('user_roles'));
const good = { customerId: ID, channel: 'whatsapp', items: [{ variantId: ID, quantity: 2 }] };

test('editor não acessa clientes, pedidos nem relatórios', async () => {
  const { app, up } = await setup();
  const s = await session(app, 'editor@teste.invalid');
  const n = data(up).length;
  for (const [m, p, b] of [
    ['GET', '/api/admin/customers'], ['POST', '/api/admin/customers', { name: 'Ana' }], ['GET', '/api/admin/orders'],
    ['GET', `/api/admin/orders/${ID}`], ['POST', '/api/admin/orders', good], ['PUT', `/api/admin/orders/${ID}/status`, { status: 'paid' }],
    ['GET', '/api/admin/reports/orders?from=2026-12-01&to=2026-12-31'],
  ]) assert.equal((await s.call(m, p, b)).status, 403, `${m} ${p}`);
  assert.equal(data(up).length, n, 'nada chega ao banco');
});

test('administrador cria cliente e pedido; entrada inválida é recusada antes do banco', async () => {
  const { app, up } = await setup();
  const s = await session(app, 'admin@teste.invalid');
  assert.equal((await s.call('POST', '/api/admin/customers', { name: 'Ana', email: 'a@b.co' })).status, 201);
  const r = await s.call('POST', '/api/admin/orders', good);
  assert.equal(r.status, 201);
  assert.equal(r.json.number, 7);
  const n = data(up).length;
  for (const bad of [
    { ...good, items: [] }, { ...good, items: [{ variantId: 'x', quantity: 1 }] }, { ...good, items: [{ variantId: ID, quantity: 0 }] },
    { ...good, items: [{ variantId: ID, quantity: 1, total: 1 }] }, { ...good, channel: 'store' }, { ...good, totalCents: 1 },
  ]) assert.equal((await s.call('POST', '/api/admin/orders', bad)).status, 422, JSON.stringify(bad));
  assert.equal((await s.call('POST', '/api/admin/customers', { name: 'Ana', role: 'admin' })).status, 422);
  assert.equal((await s.call('GET', '/api/admin/customers?q=a)%2Cid.not.is.null')).status, 422);
  assert.equal((await s.call('GET', '/api/admin/orders?status=x')).status, 422);
  assert.equal((await s.call('GET', '/api/admin/reports/orders?from=2026-02-30&to=2026-03-01')).status, 422);
  assert.equal(data(up).length, n);
});

test('erros do banco viram códigos claros', async () => {
  const { app, up } = await setup();
  const s = await session(app, 'admin@teste.invalid');
  for (const [code, message, status, error] of [
    ['23514', 'insufficient_stock', 409, 'insufficient_stock'],
    ['22023', 'price_required', 422, 'price_required'],
    ['P0002', 'variant_not_found', 404, 'not_found'],
  ]) {
    up.next = { status: 400, data: { code, message } };
    const r = await s.call('POST', '/api/admin/orders', good);
    assert.deepEqual([r.status, r.json.error], [status, error]);
  }
});
