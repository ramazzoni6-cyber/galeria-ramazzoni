import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ALL_UFS, describeFree } from '../../../apps/admin/src/freeshipping.js';

test('painel: resumo da regra de frete grátis', () => {
  assert.equal(ALL_UFS.length, 27);
  assert.match(describeFree({ enabled: false, minCents: 0, ufs: [] }), /^Desligado/);
  assert.match(describeFree({ enabled: true, minCents: 29900, ufs: ['SP', 'RJ', 'MG', 'ES', 'PR'] }, ['PAC']), /^Frete grátis \(PAC\) para Sudeste, PR, em compras a partir de R\$\s?299,00\.$/);
  assert.equal(describeFree({ enabled: true, minCents: 0, ufs: ALL_UFS }), 'Frete grátis para todo o Brasil, em qualquer compra.');
});
