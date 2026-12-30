import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addressLines, hasFooter, normalizeFooter } from '../../src/data/SiteFooter.js';

test('rodapé: só dados limpos e links seguros', () => {
  const f = normalizeFooter({
    brandName: 'Ramazzoni', cnpj: '11222333000181', phone: '16999990000', whatsapp: true, email: 'contato@exemplo.com.br',
    googleBusinessUrl: 'https://maps.app.goo.gl/abc', instagramUrl: 'https://www.instagram.com/ramazzoni',
    address: { street: 'Rua Exemplo', number: '10', city: 'Franca', state: 'SP', cep: '14400000' },
    seals: [{ text: 'Compra segura' }, { text: 'Pix', url: 'javascript:alert(1)' }, { text: '<b>x</b>' }],
  });
  assert.equal(f.whatsapp, true);
  assert.equal(f.seals.length, 2, 'selo com HTML some');
  assert.equal(f.seals[1].url, null, 'link perigoso some');
  assert.deepEqual(addressLines(f.address), ['Rua Exemplo, 10', 'Franca/SP · CEP\u00a014400\u2011000']);
  assert.equal(normalizeFooter({ googleBusinessUrl: 'https://golpe.example/google.com' }).googleBusinessUrl, null, 'Google só de domínio Google');
  assert.equal(normalizeFooter({ cnpj: '123' }).cnpj, null);
  assert.equal(normalizeFooter({ phone: '16999990000', whatsapp: 'true' }).whatsapp, false);
  assert.equal(hasFooter(normalizeFooter(null)), false, 'sem dados, sem rodapé');
  assert.equal(hasFooter(normalizeFooter({ brandName: 'R' })), true);
});
