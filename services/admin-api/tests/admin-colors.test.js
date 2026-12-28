import assert from 'node:assert/strict';
import { test } from 'node:test';
import { colorIdOf, colorProblems, planVariants, suggestSwatch } from '../../../apps/admin/src/colors.js';

test('cores: cada cor recebe todos os tamanhos, com código que não se repete', () => {
  const plan = planVariants('moletom-gola', [{ name: 'Preto', swatch: '#111111' }, { name: 'Off-white', swatch: '#f3efe6' }], ['P', 'M']);
  assert.deepEqual(plan.map((p) => p.sku), ['MOLETOM-GOLA-PRETO-P', 'MOLETOM-GOLA-PRETO-M', 'MOLETOM-GOLA-OFF-WHITE-P', 'MOLETOM-GOLA-OFF-WHITE-M']);
  assert.deepEqual(plan.map((p) => p.colorId), ['preto', 'preto', 'off-white', 'off-white']);
  assert.equal(plan[2].swatch, '#f3efe6');
  assert.equal(plan[2].colorName, 'Off-white');
});

test('cores: código já usado ganha um número no fim', () => {
  const plan = planVariants('moletom', [{ name: 'Azul-marinho-escuro-profundo-A' }, { name: 'Azul-marinho-escuro-profundo-B' }], ['G'], ['MOLETOM-AZUL-MARINHO-E-G']);
  assert.equal(new Set(plan.map((p) => p.sku)).size, 2);
  assert.ok(plan.every((p) => p.sku !== 'MOLETOM-AZUL-MARINHO-E-G' && /^[A-Z0-9][A-Z0-9._-]{1,63}$/.test(p.sku)), plan.map((p) => p.sku).join());
});

test('cores: problemas de nome e sugestão de amostra', () => {
  assert.deepEqual(colorProblems([{ name: 'Preto' }, { name: 'Branco' }]), []);
  assert.match(colorProblems([{ name: 'Preto' }, { name: 'preto ' }]).join(), /repetida/);
  assert.match(colorProblems([{ name: '' }]).join(), /nome de cada cor/);
  assert.match(colorProblems([]).join(), /pelo menos uma cor/);
  assert.equal(colorIdOf('Café com Leite'), 'cafe-com-leite');
  assert.equal(suggestSwatch('Preto Ônix'), '#111111');
  assert.equal(suggestSwatch('Azul Marinho'), '#1f2a44');
  assert.equal(suggestSwatch('Xadrez'), null);
});

test('fotos: filtro por cor e mover dentro da cor sem bagunçar as outras', async () => {
  const { filterImages, reorder } = await import('../../../apps/admin/src/media.js');
  const imgs = [{ id: 'a', colorId: 'preto' }, { id: 'b', colorId: 'cinza' }, { id: 'c', colorId: 'preto' }, { id: 'd', colorId: 'cinza' }];
  assert.deepEqual(filterImages(imgs, 'cinza').map((x) => x.id), ['b', 'd']);
  assert.equal(filterImages(imgs, '').length, 4);
  assert.deepEqual(reorder(imgs, 'cinza', 'd', -1), ['a', 'd', 'c', 'b']);
  assert.deepEqual(reorder(imgs, '', 'b', 1), ['a', 'c', 'b', 'd']);
  assert.equal(reorder(imgs, 'cinza', 'b', -1), null);
});
