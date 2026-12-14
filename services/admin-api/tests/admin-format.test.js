import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseMoney, toCsv } from '../../../apps/admin/src/format.js';

test('parseMoney entende o formato brasileiro e recusa o resto', () => {
  assert.equal(parseMoney('R$ 1.234,56'), 123456);
  assert.equal(parseMoney('199,90'), 19990);
  assert.equal(parseMoney('199.90'), 19990);
  assert.equal(parseMoney('1.234'), 123400);
  assert.equal(parseMoney(''), null);
  for (const bad of ['abc', '-5', '1,234,5', '12,345']) assert.ok(Number.isNaN(parseMoney(bad)), bad);
});

test('toCsv neutraliza fórmulas e escapa aspas', () => {
  const csv = toCsv([['=1+1', '@x', 'a"b', 10]]);
  assert.equal(csv, '\uFEFF"\'=1+1";"\'@x";"a""b";"10"\r\n');
});
