import assert from 'node:assert/strict';
import { test } from 'node:test';
import { couponLabel, fromLocalInput, randomCode, statusOf, toLocalInput } from '../../../apps/admin/src/promotions.js';

test('painel: textos e situação das promoções', () => {
  assert.equal(couponLabel({ kind: 'percent', value: 10 }), '10% nos produtos');
  assert.match(couponLabel({ kind: 'fixed', value: 2000 }), /^R\$\s?20,00 nos produtos$/);
  assert.equal(couponLabel({ kind: 'free_shipping', value: 0 }), 'Frete grátis');
  assert.equal(couponLabel({ kind: 'shipping_percent', value: 50 }), '50% do frete');
  const now = Date.parse('2026-12-28T12:00:00Z');
  assert.equal(statusOf({ active: false }, now), 'off');
  assert.equal(statusOf({ active: true, startsAt: '2026-12-29T00:00:00Z' }, now), 'scheduled');
  assert.equal(statusOf({ active: true, endsAt: '2026-12-28T11:00:00Z' }, now), 'ended');
  assert.equal(statusOf({ active: true, startsAt: null, endsAt: null }, now), 'live');
  const iso = '2026-12-28T15:30:00.000Z';
  assert.equal(fromLocalInput(toLocalInput(iso)), iso);
  assert.equal(fromLocalInput(''), null);
  assert.match(randomCode(), /^RAMA[A-Z2-9]{6}$/);
});
