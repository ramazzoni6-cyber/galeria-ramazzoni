import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PRODUCTS, STATIONS, removeRetiredSamples } from '../../src/data/products.js';

const panel = ({ retired, ...p }, name) => ({ ...p, id: name, name });

test('peças de exemplo aposentadas saem da loja, junto com as estações delas', () => {
  const p = [...PRODUCTS];
  const s = [...STATIONS];
  assert.equal(removeRetiredSamples(p, s), 4);
  assert.deepEqual(p.map((x) => x.name), ['Moletom Gola']);
  assert.deepEqual(s.map((x) => [x.code, x.kind]), [['00', 'intro'], ['01', 'exhibition'], ['02', 'outro']]);
  assert.equal(removeRetiredSamples(p, s), 0, 'repetir não muda nada');
});

test('estação com peça do painel continua na loja e é renumerada', () => {
  const p = [...PRODUCTS];
  const s = [...STATIONS];
  p[4] = panel(p[4], 'peca-do-painel');
  assert.equal(removeRetiredSamples(p, s), 3);
  assert.deepEqual(p.map((x) => [x.stationIndex, x.stationCode]), [[1, '01'], [2, '02']]);
  assert.equal(p[1].id, 'peca-do-painel');
  assert.equal(s.length, 4);
});
