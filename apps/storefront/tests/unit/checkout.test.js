import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isPaymentUrl, loadCheckoutConfig, startCheckout } from '../../src/ui/Checkout.js';

const reply = (status, json) => async () => ({ ok: status < 300, status, json: async () => json });

test('só abre páginas de pagamento https do Mercado Pago', () => {
  assert.equal(isPaymentUrl('https://www.mercadopago.com.br/checkout/v1/redirect?pref=1'), true);
  assert.equal(isPaymentUrl('https://sandbox.mercadopago.com/x'), true);
  for (const v of ['http://www.mercadopago.com.br/x', 'https://mercadopago.com.br.evil.invalid/x', 'https://evil.invalid/mercadopago.com', 'javascript:alert(1)', '', null, undefined]) {
    assert.equal(isPaymentUrl(v), false, String(v));
  }
});

test('configuração: desligado por padrão e em qualquer falha', async () => {
  assert.equal(await loadCheckoutConfig('https://api.invalid', reply(200, { enabled: true })), true);
  assert.equal(await loadCheckoutConfig('https://api.invalid', reply(200, { enabled: false })), false);
  assert.equal(await loadCheckoutConfig('https://api.invalid', reply(500, {})), false);
  assert.equal(await loadCheckoutConfig('https://api.invalid', async () => { throw new Error('rede'); }), false);
});

test('iniciar compra: manda token e itens (sem preço) e devolve o link', async () => {
  let sent;
  const fetchImpl = async (url, o) => { sent = { url, o }; return { ok: true, status: 201, json: async () => ({ url: 'https://www.mercadopago.com.br/pay', number: 3 }) }; };
  const out = await startCheckout('https://api.invalid', 'TOKEN', { items: [{ sku: 'A-1', quantity: 2 }], methodId: 'm', addressId: 'a' }, fetchImpl);
  assert.equal(out.url, 'https://www.mercadopago.com.br/pay');
  assert.equal(sent.url, 'https://api.invalid/api/checkout/start');
  assert.equal(sent.o.headers.Authorization, 'Bearer TOKEN');
  assert.deepEqual(Object.keys(JSON.parse(sent.o.body).items[0]), ['sku', 'quantity']);
});

test('iniciar compra: erro do servidor mantém o código e link estranho é recusado', async () => {
  await assert.rejects(() => startCheckout('https://api.invalid', 't', {}, reply(409, { error: 'insufficient_stock' })), { code: 'insufficient_stock' });
  await assert.rejects(() => startCheckout('https://api.invalid', 't', {}, reply(201, { url: 'https://evil.invalid/pay' })), { code: 'gateway_unavailable' });
});

test('só peças publicadas no painel (id UUID) podem ser compradas pelo site', async () => {
  const { isSellable } = await import('../../src/ui/Checkout.js');
  assert.equal(isSellable({ productId: '8f6b2c1e-1a2b-4c3d-9e8f-0a1b2c3d4e5f' }), true);
  assert.equal(isSellable({ productId: 'rmz-01-moletom-gola' }), false);
  assert.equal(isSellable({}), false);
});

test('frete fixo, retirada e Correios podem ser pagos pelo site', async () => {
  const { isPayableOption } = await import('../../src/ui/Checkout.js');
  for (const kind of ['fixed', 'pickup', 'correios']) assert.equal(isPayableOption({ kind }), true, kind);
  assert.equal(isPayableOption({ kind: 'outro' }), false);
  assert.equal(isPayableOption(undefined), false);
});

test('servidor dormindo: uma consulta por vez e nova tentativa depois da falha', async () => {
  const { Checkout } = await import('../../src/ui/Checkout.js');
  const real = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; if (calls === 1) throw new Error('rede'); return { ok: true, json: async () => ({ enabled: true }) }; };
  try {
    const c = new Checkout({ apiUrl: 'https://api.invalid', account: {} });
    assert.deepEqual(await Promise.all([c.init(), c.init()]), [false, false]);
    assert.equal(calls, 1);
    assert.equal(await c.init(), true);
    assert.equal(c.enabled, true);
  } finally {
    globalThis.fetch = real;
  }
});
