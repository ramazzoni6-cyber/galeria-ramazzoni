import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { afterEach, test } from 'node:test';
import { createClock, startApp, startMockUpstream } from './helpers.js';
import { createMercadoPago } from '../src/mercadopago.js';

const open = [];
afterEach(async () => { while (open.length) await open.pop().close(); });
const STORE = 'https://loja.example.invalid';
const KEY = 'k'.repeat(40);
const WH = 'segredo-webhook';
const ORDER = { id: '11111111-1111-4111-8111-111111111111', number: 7, subtotalCents: 20000, shippingCents: 1500, totalCents: 21500, items: [{ title: 'Camiseta · Preto · P', quantity: 2, unitPriceCents: 10000 }] };

const PAC = '44444444-4444-4444-8444-444444444444';
const QUOTE_INPUT = {
  originCep: '14400000', complete: true, items: [{ quantity: 2, weightG: 500, lengthCm: 30, widthCm: 25, heightCm: 5 }],
  methods: [
    { id: '22222222-2222-4222-8222-222222222222', kind: 'fixed', name: 'Fixo', serviceCode: null, priceCents: 1500, extraDays: 0 },
    { id: PAC, kind: 'correios', name: 'PAC', serviceCode: '03298', priceCents: 0, extraDays: 0 },
  ],
};

function listen(handler) {
  return new Promise((resolve) => {
    const server = createServer(handler);
    server.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) }));
  });
}

async function setup({ mp = true, payment = { id: 55, status: 'approved', external_reference: ORDER.id, transaction_amount: 215 }, rpcs = {}, freight = '18,39' } = {}) {
  const calls = [];
  const gateway = await listen((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c)).on('end', () => {
      calls.push({ method: req.method, url: req.url, auth: req.headers.authorization, body: chunks.length ? JSON.parse(Buffer.concat(chunks)) : null });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (req.url.startsWith('/token/')) return res.end('{"token":"tk"}');
      if (req.url.startsWith('/preco/')) return res.end(JSON.stringify({ pcFinal: freight }));
      if (req.url.startsWith('/prazo/')) return res.end('{"prazoEntrega":5}');
      res.end(JSON.stringify(req.url.startsWith('/checkout') ? { init_point: 'https://www.mercadopago.com.br/checkout/v1/redirect?pref=abc', sandbox_init_point: 'https://sandbox.mercadopago.com.br/x' } : payment));
    });
  });
  const clock = createClock();
  const up = await startMockUpstream(clock);
  const replies = {
    store_checkout_create: { status: 200, data: ORDER },
    store_checkout_create_quoted: { status: 200, data: ORDER },
    shipping_quote_input: { status: 200, data: QUOTE_INPUT },
    account_get: { status: 200, data: { addresses: [{ id: BODY.addressId, cep: '01310100' }] } },
    store_checkout_cancel: { status: 204, data: null },
    gateway_expire_pending: { status: 200, data: 0 },
    gateway_confirm_payment: { status: 200, data: 'paid' },
    ...rpcs,
  };
  up.restReply = (e) => replies[e.path.replace('rpc/', '')] ?? { status: 404, data: null };
  const env = { STORE_ORIGIN: STORE, ...(mp ? { MP_ACCESS_TOKEN: 'APP_USR-teste', MP_WEBHOOK_SECRET: WH, PAYMENT_DB_KEY: KEY, MP_API_URL: gateway.url, CORREIOS_USER: 'u', CORREIOS_ACCESS_CODE: 'c', CORREIOS_POSTCARD: '1', CORREIOS_API_URL: gateway.url } : {}) };
  const app = await startApp({ env, upstream: up, clock });
  open.push(gateway, up, app);
  const rpc = (name) => up.rest.filter((r) => r.path === `rpc/${name}`);
  return { app, up, calls, rpc };
}
const AUTH = { Authorization: `Bearer ${'t'.repeat(40)}` };
const BODY = { items: [{ sku: 'CAM-P', quantity: 2 }], methodId: '22222222-2222-4222-8222-222222222222', addressId: '33333333-3333-4333-8333-333333333333' };
const sign = (id, rid = 'r1', ts = '100') => `ts=${ts},v1=${createHmac('sha256', WH).update(`id:${id};request-id:${rid};ts:${ts};`).digest('hex')}`;
const hook = (app, id, headers = {}) => app.call('POST', `/api/checkout/webhook?data.id=${id}&type=payment`, { origin: null, body: { type: 'payment', data: { id } }, headers: { 'x-request-id': 'r1', 'x-signature': sign(id), ...headers } });

test('sem credenciais do Mercado Pago a compra fica desligada', async () => {
  const { app } = await setup({ mp: false });
  const cfg = await app.call('GET', '/api/checkout/config', { origin: STORE });
  assert.deepEqual(cfg.json, { enabled: false });
  const start = await app.call('POST', '/api/checkout/start', { origin: STORE, body: {}, headers: { Authorization: 'Bearer x'.repeat(10) } });
  assert.equal(start.status, 404);
});

test('cliente do Mercado Pago: preferência, consulta e assinatura', async () => {
  const calls = [];
  const fetchImpl = async (url, o) => {
    calls.push({ url, o });
    return { ok: true, status: 200, json: async () => (url.includes('/checkout/') ? { init_point: 'https://mp.example/pay', sandbox_init_point: 'https://mp.example/sandbox' } : { id: 9, status: 'approved', external_reference: 'x', transaction_amount: 10.1 }) };
  };
  const mp = createMercadoPago({ accessToken: 'APP_USR-x', webhookSecret: WH }, { fetchImpl, now: () => 0 });
  const pref = await mp.createPreference({ order: ORDER, lines: ORDER.items, shippingCents: 1500, urls: { back: STORE, notification: 'https://api.example/hook' } });
  assert.equal(pref.url, 'https://mp.example/pay');
  const body = JSON.parse(calls[0].o.body);
  assert.equal(body.external_reference, ORDER.id);
  assert.deepEqual(body.items.map((i) => i.unit_price), [100, 15]);
  assert.equal(body.back_urls.success, `${STORE}/?pedido=7&pagamento=ok`);
  assert.equal(calls[0].o.headers.Authorization, 'Bearer APP_USR-x');
  assert.equal((await mp.getPayment(9)).amountCents, 1010);
  assert.equal(mp.verifySignature({ signature: sign('55', 'r1', '100'), requestId: 'r1', dataId: '55' }), true);
  assert.equal(mp.verifySignature({ signature: sign('55', 'r1', '100'), requestId: 'r1', dataId: '56' }), false);
  assert.equal(mp.verifySignature({ signature: 'ts=1,v1=zz', requestId: 'r1', dataId: '55' }), false);
  const test = createMercadoPago({ accessToken: 'TEST-x', webhookSecret: WH }, { fetchImpl });
  assert.equal((await test.createPreference({ order: ORDER, lines: ORDER.items, shippingCents: 0, urls: { back: STORE, notification: 'n' } })).url, 'https://mp.example/sandbox');
});

test('iniciar a compra: cria o pedido com o token do cliente e devolve o link do gateway', async () => {
  const { app, calls, rpc } = await setup();
  assert.deepEqual((await app.call('GET', '/api/checkout/config', { origin: STORE })).json, { enabled: true });
  const r = await app.call('POST', '/api/checkout/start', { origin: STORE, body: BODY, headers: AUTH });
  assert.equal(r.status, 201);
  assert.deepEqual([r.json.number, r.json.totalCents, r.json.url.startsWith('https://www.mercadopago')], [7, 21500, true]);
  assert.equal(rpc('store_checkout_create')[0].body.p_items[0].sku, 'CAM-P');
  assert.equal(r.headers['access-control-allow-origin'], STORE);
  const pref = calls.find((c) => c.url.startsWith('/checkout'));
  assert.equal(pref.body.external_reference, ORDER.id);
  assert.equal(pref.auth, 'Bearer APP_USR-teste');
});

test('iniciar: exige login, origem da loja, corpo válido e preço nunca vem do cliente', async () => {
  const { app } = await setup();
  assert.equal((await app.call('POST', '/api/checkout/start', { origin: STORE, body: BODY })).json.error, 'unauthenticated');
  assert.equal((await app.call('POST', '/api/checkout/start', { origin: 'https://outro.invalid', body: BODY, headers: AUTH })).status, 403);
  assert.equal((await app.call('POST', '/api/checkout/start', { origin: STORE, body: { ...BODY, items: [{ sku: 'CAM-P', quantity: 1, unitPriceCents: 1 }] }, headers: AUTH })).status, 422);
  assert.equal((await app.call('POST', '/api/checkout/start', { origin: STORE, body: { ...BODY, methodId: 'x' }, headers: AUTH })).status, 422);
});

test('iniciar com Correios: o servidor calcula o frete de novo e cria o pedido com a chave', async () => {
  const { app, rpc, calls } = await setup();
  const r = await app.call('POST', '/api/checkout/start', { origin: STORE, body: { ...BODY, methodId: PAC, shippingCents: 1839 }, headers: AUTH });
  assert.equal(r.status, 201);
  assert.ok(calls.some((c) => c.url.startsWith('/preco/v1/nacional/03298') && c.url.includes('cepDestino=01310100')));
  assert.equal(rpc('store_checkout_create').length, 0);
  assert.deepEqual(rpc('store_checkout_create_quoted')[0].body, {
    p_items: BODY.items, p_method_id: PAC, p_address_id: BODY.addressId, p_payment: 'card', p_key: KEY, p_shipping_cents: 1839, p_cep: '01310100',
  });
});

test('iniciar: frete diferente do mostrado, sem resposta dos Correios ou endereço alheio não cria pedido', async () => {
  const run = async (opts, body) => {
    const { app, rpc } = await setup(opts);
    const r = await app.call('POST', '/api/checkout/start', { origin: STORE, body: { ...BODY, methodId: PAC, ...body }, headers: AUTH });
    assert.equal(rpc('store_checkout_create').length + rpc('store_checkout_create_quoted').length, 0);
    return [r.status, r.json.error];
  };
  assert.deepEqual(await run({}, { shippingCents: 1 }), [409, 'shipping_changed']);
  assert.deepEqual(await run({}, { methodId: BODY.methodId, shippingCents: 1 }), [409, 'shipping_changed']);
  assert.deepEqual(await run({ freight: '' }, {}), [502, 'shipping_unavailable']);
  assert.deepEqual(await run({ rpcs: { shipping_quote_input: { status: 200, data: { ...QUOTE_INPUT, complete: false } } } }, {}), [502, 'shipping_unavailable']);
  assert.deepEqual(await run({}, { addressId: '55555555-5555-4555-8555-555555555555' }), [422, 'address_required']);
});

test('iniciar: erros do banco viram respostas claras', async () => {
  for (const [code, msg, status, error] of [['23514', 'insufficient_stock', 409, 'insufficient_stock'], ['P0002', 'variant_not_found', 404, 'item_unavailable'], ['22023', 'profile_required', 422, 'profile_required']]) {
    const { app } = await setup({ rpcs: { store_checkout_create: { status: 400, data: { code, message: msg } } } });
    const r = await app.call('POST', '/api/checkout/start', { origin: STORE, body: BODY, headers: AUTH });
    assert.deepEqual([r.status, r.json.error], [status, error]);
  }
});

test('iniciar: se o gateway falha, o pedido é cancelado e o estoque volta', async () => {
  const { app, rpc } = await setup();
  await new Promise((r) => open.shift().close().then(r)); // derruba o gateway simulado
  const r = await app.call('POST', '/api/checkout/start', { origin: STORE, body: BODY, headers: AUTH });
  assert.deepEqual([r.status, r.json.error], [502, 'gateway_unavailable']);
  assert.equal(rpc('store_checkout_cancel')[0].body.p_order_id, ORDER.id);
});

test('aviso do Mercado Pago aprovado confirma o pagamento com a chave e o valor da API', async () => {
  const { app, rpc } = await setup();
  const r = await hook(app, '55');
  assert.deepEqual([r.status, r.json.result], [200, 'paid']);
  assert.deepEqual(rpc('gateway_confirm_payment')[0].body, { p_key: KEY, p_order_id: ORDER.id, p_ref: '55', p_amount_cents: 21500 });
});

test('aviso de estorno marca o pedido como reembolsado, sem confirmar pagamento', async () => {
  const { app, rpc } = await setup({ payment: { id: 55, status: 'refunded', external_reference: ORDER.id, transaction_amount: 215 }, rpcs: { gateway_mark_refunded: { status: 200, data: 'refunded' } } });
  const r = await hook(app, '55');
  assert.deepEqual([r.status, r.json.result], [200, 'refunded']);
  assert.deepEqual(rpc('gateway_mark_refunded')[0].body, { p_key: KEY, p_order_id: ORDER.id, p_ref: '55' });
  assert.equal(rpc('gateway_confirm_payment').length, 0);
});

test('aviso: assinatura errada, tipo diferente, não aprovado e valor divergente', async () => {
  const { app, rpc } = await setup();
  assert.equal((await hook(app, '55', { 'x-signature': 'ts=1,v1=' + '0'.repeat(64) })).status, 401);
  assert.equal((await hook(app, '55', { 'x-signature': '' })).status, 401);
  assert.equal(rpc('gateway_confirm_payment').length, 0);
  assert.equal((await app.call('POST', '/api/checkout/webhook?type=merchant_order&data.id=5', { origin: null, body: {} })).json.ignored, true);
  const pending = await setup({ payment: { id: 55, status: 'pending', external_reference: ORDER.id, transaction_amount: 215 } });
  assert.equal((await hook(pending.app, '55')).json.status, 'pending');
  assert.equal(pending.rpc('gateway_confirm_payment').length, 0);
  const bad = await setup({ rpcs: { gateway_confirm_payment: { status: 400, data: { code: '22023', message: 'amount_mismatch' } } } });
  assert.deepEqual([(await hook(bad.app, '55')).status, (await hook(bad.app, '55')).json.ignored], [200, true]);
  const down = await setup({ rpcs: { gateway_confirm_payment: { status: 503, data: null } } });
  assert.equal((await hook(down.app, '55')).status, 502, 'falha do banco: o Mercado Pago tenta de novo');
});

test('frete grátis: confere o valor que o cliente viu e manda o valor real ao banco', async () => {
  const free = { enabled: true, minCents: 10000, ufs: ['SP'], methodIds: ['22222222-2222-4222-8222-222222222222', PAC] };
  const rpcs = { shipping_quote_input: { status: 200, data: { ...QUOTE_INPUT, subtotalCents: 20000, free } } };
  let s = await setup({ rpcs });
  let r = await s.app.call('POST', '/api/checkout/start', { origin: STORE, headers: AUTH, body: { ...BODY, shippingCents: 0 } });
  assert.equal(r.status, 201, 'fixo grátis em SP');
  r = await s.app.call('POST', '/api/checkout/start', { origin: STORE, headers: AUTH, body: { ...BODY, shippingCents: 1500 } });
  assert.equal(r.json.error, 'shipping_changed', 'cliente viu preço sem desconto');
  r = await s.app.call('POST', '/api/checkout/start', { origin: STORE, headers: AUTH, body: { ...BODY, methodId: PAC, shippingCents: 0 } });
  assert.equal(r.status, 201, 'PAC grátis');
  assert.equal(s.rpc('store_checkout_create_quoted').at(-1).body.p_shipping_cents, 1839, 'o banco recebe o valor real e zera sozinho');
});

test('cupom: prévia com o token do cliente e código vai para o pedido', async () => {
  const s = await setup({ rpcs: { coupon_preview: { status: 200, data: { code: 'BEMVINDO10', kind: 'percent', value: 10, discountCents: 2000, subtotalCents: 20000 } } } });
  let r = await s.app.call('POST', '/api/checkout/coupon', { origin: STORE, headers: AUTH, body: { code: 'bemvindo10', items: BODY.items, shippingCents: 1500 } });
  assert.equal(r.json.discountCents, 2000);
  assert.equal(s.rpc('coupon_preview')[0].body.p_code, 'BEMVINDO10');
  r = await s.app.call('POST', '/api/checkout/coupon', { origin: STORE, body: { code: 'X10', items: BODY.items, shippingCents: 0 } });
  assert.equal(r.status, 401, 'sem login não consulta');
  r = await s.app.call('POST', '/api/checkout/start', { origin: STORE, headers: AUTH, body: { ...BODY, couponCode: 'bemvindo10' } });
  assert.equal(r.status, 201);
  assert.equal(s.rpc('store_checkout_create').at(-1).body.p_coupon, 'BEMVINDO10');
});

test('cupom recusado pelo banco vira mensagem conhecida', async () => {
  const s = await setup({ rpcs: { store_checkout_create: { status: 400, data: { code: '22023', message: 'coupon_expired' } } } });
  const r = await s.app.call('POST', '/api/checkout/start', { origin: STORE, headers: AUTH, body: { ...BODY, couponCode: 'VENCIDO' } });
  assert.deepEqual([r.status, r.json.error], [422, 'coupon_expired']);
});

test('Pix: escolha vai ao banco e a página do Mercado Pago mostra só o Pix', async () => {
  const pixOrder = { ...ORDER, discountCents: 1000, pixDiscountCents: 1000, payment: 'pix', totalCents: 20500 };
  const { app, rpc, calls } = await setup({ rpcs: { store_checkout_create: { status: 200, data: pixOrder } } });
  const r = await app.call('POST', '/api/checkout/start', { origin: STORE, body: { ...BODY, shippingCents: 1500, payment: 'pix' }, headers: AUTH });
  assert.equal(r.status, 201);
  assert.equal(rpc('store_checkout_create')[0].body.p_payment, 'pix');
  const pref = calls.find((c) => c.url === '/checkout/preferences').body;
  assert.deepEqual(pref.payment_methods.excluded_payment_types.map((x) => x.id).sort(), ['atm', 'credit_card', 'debit_card', 'prepaid_card', 'ticket']);
  assert.equal(pref.metadata.payment, 'pix');
  assert.equal(pref.items.length, 1, 'com desconto: um item com o total');
  assert.equal(pref.items[0].unit_price, 205);
  assert.equal((await app.call('POST', '/api/checkout/start', { origin: STORE, body: { ...BODY, payment: 'boleto' }, headers: AUTH })).status, 422);
});

test('Cartão: esconde Pix e boleto; sem escolha vale cartão', async () => {
  const { app, rpc, calls } = await setup();
  await app.call('POST', '/api/checkout/start', { origin: STORE, body: { ...BODY, shippingCents: 1500 }, headers: AUTH });
  assert.equal(rpc('store_checkout_create')[0].body.p_payment, 'card');
  const pref = calls.find((c) => c.url === '/checkout/preferences').body;
  assert.deepEqual(pref.payment_methods.excluded_payment_types.map((x) => x.id).sort(), ['bank_transfer', 'ticket']);
});

test('aviso: pedido do Pix pago de outro jeito não é confirmado', async () => {
  const card = { id: 56, status: 'approved', external_reference: ORDER.id, transaction_amount: 205, payment_type_id: 'credit_card', metadata: { payment: 'pix' } };
  let s = await setup({ payment: card });
  assert.equal((await hook(s.app, '56')).json.ignored, true);
  assert.equal(s.rpc('gateway_confirm_payment').length, 0);
  s = await setup({ payment: { ...card, payment_type_id: 'bank_transfer' } });
  assert.equal((await hook(s.app, '56')).status, 200);
  assert.equal(s.rpc('gateway_confirm_payment').length, 1, 'Pix pago por Pix: confirma');
});
