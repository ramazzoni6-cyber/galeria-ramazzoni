import assert from 'node:assert/strict';
import { test } from 'node:test';
import { effectiveFeatured, photoText, summarize } from '../../../apps/admin/src/variations.js';

test('painel: resumo de cada variação de cor', () => {
  const variants = [
    { colorId: 'preto', size: 'P', priceCents: 19990, stockQuantity: 2 },
    { colorId: 'preto', size: 'M', priceCents: 21990, stockQuantity: 0 },
    { colorId: 'cinza', size: 'P', priceCents: null, stockQuantity: 0 },
  ];
  const images = [{ colorId: 'preto', role: 'exposicao', published: true }, { colorId: 'preto', role: 'costas', published: false }];
  const s = summarize('preto', variants, images);
  assert.deepEqual(s.sizes, ['P', 'M']);
  assert.equal(s.stock, 2);
  assert.match(s.price, /^R\$\s?199,90 a R\$\s?219,90$/);
  assert.equal(photoText(s), '2 fotos · 1 a aprovar');
  const c = summarize('cinza', variants, images);
  assert.deepEqual([c.price, photoText(c), c.hasMain], ['Sem preço', 'Sem fotos', false]);
  assert.equal(photoText(summarize('cinza', variants)), 'Fotos: carregando…');
});

test('cor principal: a marcada ou, sem marcação, a primeira em ordem alfabética', () => {
  assert.deepEqual(effectiveFeatured(['preto', 'bege'], 'preto'), { id: 'preto', auto: false });
  assert.deepEqual(effectiveFeatured(['preto', 'bege'], null), { id: 'bege', auto: true });
  assert.deepEqual(effectiveFeatured(['preto', 'bege'], 'azul'), { id: 'bege', auto: true }, 'cor apagada: automático');
  assert.equal(effectiveFeatured([], null), null);
});
