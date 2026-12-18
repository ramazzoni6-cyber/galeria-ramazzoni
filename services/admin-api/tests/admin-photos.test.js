import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_BATCH, sortFiles } from '../../../apps/admin/src/photos.js';

const f = (name, type = 'image/jpeg', size = 1000) => ({ name, type, size });

test('várias fotos: aceita as boas e explica as recusadas', () => {
  const { good, bad } = sortFiles([f('a.jpg'), f('b.gif', 'image/gif'), f('c.png', 'image/png', 16 * 1024 * 1024), f('d.webp', 'image/webp')]);
  assert.deepEqual(good.map((x) => x.name), ['a.jpg', 'd.webp']);
  assert.equal(bad.length, 2);
  assert.match(bad[0], /b\.gif: formato/);
  assert.match(bad[1], /c\.png: acima de 15 MB/);
});

test('várias fotos: respeita o limite por vez, contando as já escolhidas', () => {
  const { good, bad } = sortFiles(Array.from({ length: 5 }, (_, i) => f(`${i}.jpg`)), MAX_BATCH - 2);
  assert.deepEqual([good.length, bad.length], [2, 3]);
});
