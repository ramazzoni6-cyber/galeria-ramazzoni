import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatCep, lookupCep } from '../../src/data/CepService.js';

const reply = (status, data) => ({ ok: status < 300, status, json: async () => data });

test('CEP: busca só com 8 números e devolve o endereço limpo', async () => {
  let url = '';
  const r = await lookupCep('01001-000', async (u) => { url = u; return reply(200, { logradouro: 'Praça da Sé ', bairro: 'Sé', localidade: 'São Paulo', uf: 'sp' }); });
  assert.equal(url, 'https://viacep.com.br/ws/01001000/json/');
  assert.deepEqual(r, { street: 'Praça da Sé', district: 'Sé', city: 'São Paulo', state: 'SP' });
  assert.equal(await lookupCep('0100', async () => { throw new Error('não deveria chamar'); }), null);
});

test('CEP: inexistente ou resposta estranha vira null; sem rede vira erro', async () => {
  assert.equal(await lookupCep('99999999', async () => reply(200, { erro: 'true' })), null);
  assert.equal(await lookupCep('99999999', async () => reply(400, null)), null);
  assert.equal(await lookupCep('12345678', async () => reply(200, { localidade: 'X', uf: '<b>' })), null);
  await assert.rejects(lookupCep('12345678', async () => { throw new Error('offline'); }), { code: 'network' });
  await assert.rejects(lookupCep('12345678', async () => reply(500, null)), { code: 'network' });
});

test('CEP: cidade de CEP único vem sem rua', async () => {
  assert.deepEqual(await lookupCep('39400000', async () => reply(200, { logradouro: '', bairro: '', localidade: 'Montes Claros', uf: 'MG' })),
    { street: '', district: '', city: 'Montes Claros', state: 'MG' });
});

test('CEP: máscara 00000-000', () => {
  assert.equal(formatCep('01001000'), '01001-000');
  assert.equal(formatCep('0100'), '0100');
  assert.equal(formatCep('01001-0009'), '01001-000');
});
