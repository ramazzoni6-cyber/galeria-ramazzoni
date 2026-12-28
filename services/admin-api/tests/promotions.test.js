import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { checkCouponValue } from '../src/promotions.js';
import { createMercadoPago } from '../src/mercadopago.js';
import { GOOD_CODE, createClock, startApp, startMockUpstream } from './helpers.js';

const PASS = 'senha-de-teste-123';
const P1 = '11111111-1111-4111-8111-111111111111';
const open = [];
afterEach(async () => { while (open.length) await open.pop().close(); });

async function setup() {
  const clock = createClock();
  const up = await startMockUpstream(clock);
  const app = await startApp({ upstream: up, clock });
  open.push(up, app);
  up.addUser('editor@teste.invalid', { role: 'editor', withFactor: true });
  up.addUser('admin@teste.invalid', { role: 'admin', withFactor: true });
  up.restReply = (e) => {
    const [path] = e.path.split('?');
    if (path === 'coupons') return { status: 200, data: [{ id: 'c1', code: 'BEMVINDO10', kind: 'percent', value: 10, min_subtotal_cents: 0, product_ids: [], starts_at: null, ends_at: null, max_uses: null, max_uses_per_customer: 1, active: true, note: null }] };
    if (path === 'flash_sales') return { status: 200, data: [{ id: 'f1', product_id: P1, percent: 20, starts_at: '2026-12-28T10:00:00Z', ends_at: '2026-12-29T10:00:00Z', active: true }] };
    if (path === 'orders') return { status: 200, data: [{ coupon_id: 'c1' }, { coupon_id: 'c1' }] };
    if (path === 'rpc/save_coupon') return e.body.p_code === 'REPETIDO' ? { status: 409, data: { code: '23505', message: 'coupon_code_taken' } } : { status: 200, data: 'c2' };
    if (path === 'rpc/save_flash_sale') return { status: 400, data: { code: '23514', message: 'flash_sale_overlap' } };
    return { status: 204 };
  };
  return { up, app };
}
async function session(app, email) {
  const l = await app.call('POST', '/api/auth/login', { body: { email, password: PASS } });
  const v = await app.call('POST', '/api/auth/mfa/verify', { body: { code: GOOD_CODE }, cookie: app.cookieOf(l), csrf: l.json.csrfToken });
  const cookie = app.cookieOf(v);
  return (method, path, body) => app.call(method, path, { body, cookie, csrf: v.json.csrfToken });
}
const COUPON = { code: 'natal15', kind: 'percent', value: 15, minSubtotalCents: 0, productIds: [], startsAt: '2026-12-20T00:00:00-03:00', endsAt: null, maxUses: 100, maxUsesPerCustomer: 1, active: true, note: '' };

test('promoções: só administrador; lista com usos; cupom em maiúsculas; erros claros', async () => {
  const { up, app } = await setup();
  const ed = await session(app, 'editor@teste.invalid');
  assert.equal((await ed('GET', '/api/admin/promotions')).status, 403);
  const ad = await session(app, 'admin@teste.invalid');
  const list = await ad('GET', '/api/admin/promotions');
  assert.equal(list.json.coupons[0].uses, 2);
  assert.equal(list.json.flashSales[0].percent, 20);
  const r = await ad('POST', '/api/admin/coupons', COUPON);
  assert.equal(r.status, 201);
  const sent = up.rest.find((x) => x.path === 'rpc/save_coupon').body;
  assert.equal(sent.p_code, 'NATAL15');
  assert.equal(sent.p_starts_at, '2026-12-20T03:00:00.000Z');
  assert.equal((await ad('POST', '/api/admin/coupons', { ...COUPON, value: 99 })).status, 422, 'mais de 95%');
  assert.equal((await ad('POST', '/api/admin/coupons', { ...COUPON, code: 'a b' })).status, 422);
  assert.equal((await ad('POST', '/api/admin/coupons', { ...COUPON, code: 'REPETIDO' })).json.error, 'coupon_code_taken');
  await ad('POST', '/api/admin/coupons', { ...COUPON, kind: 'free_shipping', value: 50, productIds: [P1] });
  const fs = up.rest.filter((x) => x.path === 'rpc/save_coupon').at(-1).body;
  assert.deepEqual([fs.p_value, fs.p_product_ids], [0, []], 'frete grátis: sem valor e sem produtos');
  const sale = await ad('POST', '/api/admin/flash-sales', { productId: P1, percent: 20, startsAt: '2026-12-28T10:00:00Z', endsAt: '2026-12-29T10:00:00Z', active: true });
  assert.equal(sale.json.error, 'flash_sale_overlap');
  assert.equal((await ad('POST', '/api/admin/flash-sales', { productId: P1, percent: 20, startsAt: '2026-12-28T10:00:00Z', endsAt: '2027-02-28T10:00:00Z', active: true })).status, 422, 'mais de 31 dias');
});

test('valor do cupom por tipo', () => {
  assert.equal(checkCouponValue('free_shipping', 123), 0);
  assert.equal(checkCouponValue('shipping_percent', 100), 100);
  assert.throws(() => checkCouponValue('percent', 0));
  assert.throws(() => checkCouponValue('fixed', 0));
});

test('Mercado Pago com cupom: um item só com o total descontado', async () => {
  let body;
  const mp = createMercadoPago({ accessToken: 'APP_USR-x', webhookSecret: 'w' }, {
    fetchImpl: async (url, o) => { body = JSON.parse(o.body); return { ok: true, status: 200, json: async () => ({ init_point: 'https://mp.example/pay' }) }; },
  });
  await mp.createPreference({ order: { id: 'o', number: 9 }, lines: [{ title: 'A', quantity: 2, unitPriceCents: 8000 }], shippingCents: 2000, discountCents: 1600, urls: { back: 'https://x.invalid', notification: 'https://y.invalid' } });
  assert.equal(body.items.length, 1);
  assert.equal(body.items[0].unit_price, 164);
  await mp.createPreference({ order: { id: 'o', number: 9 }, lines: [{ title: 'A', quantity: 2, unitPriceCents: 8000 }], shippingCents: 2000, urls: { back: 'https://x.invalid', notification: 'https://y.invalid' } });
  assert.equal(body.items.length, 2, 'sem cupom: itens e frete separados');
});
