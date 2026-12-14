import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMeusCorreios } from '../src/meuscorreios.js';

const input = {
  recipient: { name: 'Fulana', street: 'Rua A', number: '10', city: 'São Paulo', state: 'SP', cep: '01001000', phone: '11999990000' },
  pack: { weightG: 600, lengthCm: 30, widthCm: 25, heightCm: 5 }, service: 'PAC', declaration: true, orderNumber: 7,
  items: [{ quantity: 2, unitCents: 19990, weightG: 300, description: 'Moletom' }],
};
const client = (reply, calls = []) => createMeusCorreios({ url: 'https://mc.invalid/rest', token: 'TK', card: 123, sender: 1 }, {
  fetchImpl: async (url, init) => { calls.push({ url, body: JSON.parse(init.body) }); return { ok: true, status: 200, json: async () => reply }; },
});

test('etiqueta: monta o pedido do swagger e lê o retorno', async () => {
  const calls = [];
  const r = await client({ parmOut: { prepos: [{ dstxetq: 'AA123456789BR', codectcod: '03298', etqPDF: 'JVBE', etqSRO: 'https://mc.invalid/r' }] } }, calls).createLabel(input);
  assert.deepEqual(r, { trackingCode: 'AA123456789BR', service: '03298', link: 'https://mc.invalid/r', pdf: 'JVBE' });
  const p = calls[0].body.parmIn;
  assert.equal(calls[0].url, 'https://mc.invalid/rest/APIMCCriPrePos');
  assert.deepEqual([p.Token, p.dstxcar, p.dstxrmtcod, p.dstxcep, p.dstxnfi, p.impetq, p.isentoDCE], ['TK', 123, 1, 1001000, '7', 'PDFDCE', false]);
  assert.deepEqual(p.objetos, [{ dstxItem: 1, dstxpes: 600, dstxvo1: 5, dstxvo2: 25, dstxvo3: 30 }]);
  assert.equal(p.ctu[0].ctuVal, 199.9);
});

test('etiqueta: recusa é definitiva; resposta estranha é incerta', async () => {
  await assert.rejects(client({ parmOut: { erro: 'Token Invalido' } }).createLabel(input), (e) => e.definite === true && e.message === 'Token Invalido');
  await assert.rejects(client({ parmOut: { prepos: [{ erroItem: 'Serviço não atendido' }] } }).createLabel(input), (e) => e.definite === true);
  await assert.rejects(client({}).createLabel(input), (e) => !e.definite);
});
