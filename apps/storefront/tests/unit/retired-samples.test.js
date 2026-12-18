import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PRODUCTS, STATIONS, removeRetiredSamples } from '../../src/data/products.js';

test('peça de exemplo aposentada sai da loja e as estações são renumeradas', () => {
  const p = [...PRODUCTS];
  const s = [...STATIONS];
  assert.equal(removeRetiredSamples(p, s), 1);
  assert.ok(!p.some((x) => x.name === 'Moletom Canguru'));
  assert.deepEqual(p.map((x) => x.stationIndex), [1, 2, 3, 4]);
  assert.deepEqual(s.map((x) => x.code), ['00', '01', '02', '03', '04', '05']);
  assert.equal(s.at(-1).kind, 'outro');
  assert.equal(removeRetiredSamples(p, s), 0, 'repetir não muda nada');
});

test('estação 5 com peça do painel continua na loja', () => {
  const p = [...PRODUCTS];
  const s = [...STATIONS];
  const { retired, ...rest } = p[4];
  p[4] = { ...rest, id: 'peca-do-painel', name: 'Peça do painel' };
  assert.equal(removeRetiredSamples(p, s), 0);
  assert.deepEqual([p.length, s.length], [5, 7]);
});
