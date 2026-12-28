import assert from 'node:assert/strict';
import { test } from 'node:test';
import { paymentText } from '../../src/ui/PaymentInfo.js';
import { requestQuote, shippingApiUrl } from '../../src/ui/ShippingQuote.js';

test('frete só liga com endereço http(s) válido', () => {
  assert.equal(shippingApiUrl('https://api.invalid/'), 'https://api.invalid');
  for (const v of [undefined, '', 'javascript:alert(1)', 'https://api.invalid/caminho']) assert.equal(shippingApiUrl(v), null);
});

test('cotação envia só CEP, SKU e quantidade', async () => {
  let sent;
  await requestQuote('https://api.invalid', '01001-000', [{ sku: 'A-1', quantity: 2, name: 'x', priceCents: 1 }],
    async (url, opt) => { sent = { url, body: JSON.parse(opt.body) }; return { ok: true, json: async () => ({ options: [] }) }; });
  assert.deepEqual(sent, { url: 'https://api.invalid/api/shipping/quote', body: { cep: '01001-000', items: [{ sku: 'A-1', quantity: 2 }] } });
  await assert.rejects(requestQuote('https://api.invalid', '01001000', [], async () => ({ ok: false, status: 429 })));
});

test('formas de pagamento: mostra só o que veio do servidor', () => {
  assert.equal(paymentText(undefined), '');
  assert.equal(paymentText([]), '');
  assert.equal(paymentText([{ name: 'Pix', maxInstallments: 1 }, { name: 'Cartão', maxInstallments: 3 }]),
    'Formas de pagamento no atendimento: Pix, Cartão (até 3x).');
});

test('aviso de frete grátis', async () => {
  const { freeShippingNote } = await import('../../src/ui/ShippingQuote.js');
  assert.equal(freeShippingNote(null), null);
  assert.equal(freeShippingNote({ inRegion: true, applies: true }), 'Frete grátis para o seu CEP!');
  assert.match(freeShippingNote({ inRegion: true, applies: false, missingCents: 5000 }), /^Faltam R\$\s?50,00 para ganhar frete grátis\.$/);
  assert.equal(freeShippingNote({ inRegion: true, applies: false, missingCents: 0 }), null);
});
