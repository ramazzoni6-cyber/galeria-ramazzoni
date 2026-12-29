import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyFlashSales, countdown, parseFlashSales, salePrice } from '../../src/data/FlashSales.js';
import { totals } from '../../src/ui/Checkout.js';

test('oferta relâmpago: filtra, aplica e conta o tempo', () => {
  const now = Date.parse('2026-12-28T12:00:00Z');
  const sales = parseFlashSales([
    { slug: 'camiseta', percent: 20, endsAt: '2026-12-29T13:01:05Z' },
    { slug: 'acabou', percent: 20, endsAt: '2026-12-28T11:00:00Z' },
    { slug: '<x>', percent: 20, endsAt: '2026-12-29T00:00:00Z' },
    { slug: 'demais', percent: 95, endsAt: '2026-12-29T00:00:00Z' },
  ], now);
  assert.deepEqual(sales.map((s) => s.slug), ['camiseta']);
  assert.equal(salePrice(12990, 15), 11042, 'arredonda igual ao banco');
  const list = [Object.freeze({ slug: 'camiseta', priceCents: 10000, variants: [{ priceCents: 10000 }, { priceCents: 12000 }] }), { slug: 'outra', variants: [] }];
  assert.equal(applyFlashSales(list, sales), 1, 'funciona com peça congelada');
  const p = list[0];
  assert.deepEqual([p.priceCents, p.compareAtPriceCents, p.variants[1].priceCents, p.variants[1].compareAtPriceCents], [8000, 10000, 9600, 12000]);
  applyFlashSales(list, sales);
  assert.equal(list[0].priceCents, 8000, 'não aplica duas vezes');
  assert.equal(countdown('2026-12-29T13:01:05Z', now), '1d 01:01:05');
  assert.equal(countdown('2026-12-28T12:00:09Z', now), '00:00:09');
  assert.equal(countdown('2026-12-28T11:00:00Z', now), null);
});

test('resumo do pagamento com cupom', () => {
  assert.deepEqual(totals(20000, 1500, null), { subtotal: 20000, discount: 0, pix: 0, total: 21500 });
  assert.deepEqual(totals(20000, 1500, { discountCents: 1500, subtotalCents: 20000 }), { subtotal: 20000, discount: 1500, pix: 0, total: 20000 });
  assert.deepEqual(totals(20000, 0, { discountCents: 2000, subtotalCents: 16000 }), { subtotal: 16000, discount: 2000, pix: 0, total: 14000 }, 'usa o subtotal do servidor (oferta)');
});

test('Pix: desconto sobre os produtos (com cupom de produto), nunca sobre o frete', async () => {
  const { totals, paymentChoices } = await import('../../src/ui/Checkout.js');
  assert.deepEqual(totals(31980, 2000, null, 5), { subtotal: 31980, discount: 0, pix: 1599, total: 32381 });
  assert.equal(totals(20000, 1500, { kind: 'percent', discountCents: 2000, subtotalCents: 20000 }, 10).pix, 1800, 'depois do cupom de produto');
  assert.equal(totals(20000, 1500, { kind: 'free_shipping', discountCents: 1500, subtotalCents: 20000 }, 10).pix, 2000, 'cupom de frete não reduz a base');
  assert.equal(totals(20000, 1500, null, 0).pix, 0);
  assert.deepEqual(paymentChoices(null), []);
  assert.deepEqual(paymentChoices({ methods: [{ kind: 'pix' }, { kind: 'credit_card', maxInstallments: 3 }], pixDiscountPercent: 5 }).map((c) => c.value), ['pix', 'card']);
});

test('página do produto: preço no Pix em destaque só com desconto configurado', async () => {
  const { normalizePayment, pixPriceCents, methodsText, paymentText } = await import('../../src/ui/PaymentInfo.js');
  assert.equal(pixPriceCents(15990, 5), 15191);
  assert.equal(pixPriceCents(15990, 0), 15990);
  assert.equal(normalizePayment({ methods: [{ kind: 'credit_card', name: 'Cartão' }], pixDiscountPercent: 5 }).pixDiscountPercent, 0, 'sem Pix ativo: sem desconto');
  assert.equal(normalizePayment({ methods: [{ kind: 'pix', name: 'Pix' }], pixDiscountPercent: 99 }).pixDiscountPercent, 0, 'valor fora do limite é ignorado');
  assert.equal(normalizePayment({ methods: [{ kind: 'pix', name: 'Pix' }], pixDiscountPercent: 5 }).pixDiscountPercent, 5);
  assert.equal(methodsText([{ name: 'Pix', maxInstallments: 1 }, { name: 'Cartão de crédito', maxInstallments: 3 }]), 'Pix · Cartão de crédito em até 3x');
  assert.equal(paymentText([{ name: 'Pix', kind: 'pix' }], 5), 'Formas de pagamento: Pix (5% de desconto).');
});
