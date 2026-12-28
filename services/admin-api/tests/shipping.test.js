import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { createCorreios } from '../src/correios.js';
import { applyFreeShipping, buildPackage, quote, ufOfCep } from '../src/shipping.js';
import { createClock, startApp, startMockUpstream } from './helpers.js';

const open = [];
afterEach(async () => { while (open.length) await open.pop().close(); });

const item = (over) => ({ quantity: 1, weightG: 500, lengthCm: 30, widthCm: 25, heightCm: 5, ...over });
const methods = [
  { id: '1', kind: 'correios', name: 'PAC', serviceCode: '03298', priceCents: 0, extraDays: 2 },
  { id: '2', kind: 'fixed', name: 'Motoboy', serviceCode: null, priceCents: 1500, extraDays: 1 },
  { id: '3', kind: 'pickup', name: 'Retirar', serviceCode: null, priceCents: 0, extraDays: 0 },
];
const input = { originCep: '01001000', complete: true, items: [item({ quantity: 2 })], methods };
const reply = (status, data) => ({ ok: status < 300, status, json: async () => data });

test('pacote: soma peso e altura, respeita mínimos e limites', () => {
  assert.deepEqual(buildPackage([item({ quantity: 2 }), item({ lengthCm: 10, widthCm: 5, heightCm: 1, weightG: 100 })]),
    { weightG: 1100, lengthCm: 30, widthCm: 25, heightCm: 11 });
  assert.deepEqual(buildPackage([item({ lengthCm: 5, widthCm: 5, heightCm: 1 })]), { weightG: 500, lengthCm: 16, widthCm: 11, heightCm: 2 });
  assert.equal(buildPackage([item({ quantity: 61 })]), null);
  assert.equal(buildPackage([item({ quantity: 30 })]), null);
});

test('correios: autentica uma vez, converte preço e soma dias extras', async () => {
  const calls = [];
  const carrier = createCorreios({ url: 'https://api.invalid', user: 'u', accessCode: 'c', postCard: '123' }, {
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      if (url.includes('/token/')) return reply(201, { token: 'TK' });
      return reply(200, url.includes('/preco/') ? { pcFinal: '1.023,45' } : { prazoEntrega: 5 });
    },
  });
  const r = await quote(input, '20040002', carrier, () => {});
  assert.deepEqual(r.options.map((o) => [o.name, o.priceCents, o.days]), [['PAC', 102345, 7], ['Motoboy', 1500, 1], ['Retirar', 0, null]]);
  assert.equal(r.partial, false);
  assert.equal(calls[0].init.headers.Authorization, `Basic ${Buffer.from('u:c').toString('base64')}`);
  assert.match(calls[1].url, /\/preco\/v1\/nacional\/03298\?cepOrigem=01001000&cepDestino=20040002&psObjeto=1000&tpObjeto=2&/);
  await quote(input, '20040002', carrier, () => {});
  assert.equal(calls.filter((c) => c.url.includes('/token/')).length, 1);
});

test('sem credencial, com erro ou sem medidas: ficam os outros métodos', async () => {
  const broken = createCorreios({ url: 'https://api.invalid', user: 'u', accessCode: 'c', postCard: '1' }, { fetchImpl: async () => reply(500, null) });
  for (const [data, carrier] of [[input, null], [input, broken], [{ ...input, complete: false }, broken]]) {
    const r = await quote(data, '20040002', carrier, () => {});
    assert.deepEqual(r.options.map((o) => o.name), ['Motoboy', 'Retirar']);
    assert.equal(r.partial, true);
  }
});

test('log separa recusa do login (token) da recusa do preço', async () => {
  const reasons = [];
  const log = (_e, d) => reasons.push(d.reason);
  const denyToken = createCorreios({ url: 'https://api.invalid', user: 'u', accessCode: 'c', postCard: '1' }, { fetchImpl: async () => reply(401, null) });
  await quote(input, '20040002', denyToken, log);
  const denyPrice = createCorreios({ url: 'https://api.invalid', user: 'u', accessCode: 'c', postCard: '1' }, {
    fetchImpl: async (url) => (url.includes('/token/') ? reply(201, { token: 't' }) : reply(403, null)),
  });
  await quote(input, '20040002', denyPrice, log);
  assert.ok(reasons.includes('correios_token_401'));
  assert.ok(reasons.includes('correios_403'));
});

test('cotação pública: só das origens da loja, com CORS e validação', async () => {
  const clock = createClock();
  const up = await startMockUpstream(clock);
  up.restReply = () => ({ status: 200, data: { ...input, methods: methods.slice(1) } });
  const STORE = 'https://loja.invalid';
  const app = await startApp({ env: { STORE_ORIGIN: STORE }, upstream: up, clock });
  open.push(up, app);
  const body = { cep: '20040-002', items: [{ sku: 'ABC-1', quantity: 1 }] };
  const r = await app.call('POST', '/api/shipping/quote', { body, origin: STORE });
  assert.equal(r.status, 200);
  assert.equal(r.headers['access-control-allow-origin'], STORE);
  assert.equal(r.json.options.length, 2);
  const pre = await app.call('OPTIONS', '/api/shipping/quote', { origin: STORE, headers: { 'Access-Control-Request-Method': 'POST' } });
  assert.equal(pre.status, 204);
  const other = await app.call('POST', '/api/shipping/quote', { body, origin: 'https://outro.invalid' });
  assert.equal(other.status, 403);
  assert.equal(other.headers['access-control-allow-origin'], undefined);
  assert.equal((await app.call('POST', '/api/shipping/quote', { body: { cep: '1', items: [] }, origin: STORE })).status, 422);
  // A origem da loja não abre nenhuma rota do painel.
  assert.equal((await app.call('POST', '/api/auth/login', { body: { email: 'a@b.co', password: 'x' }, origin: STORE })).status, 403);
  assert.equal((await app.call('GET', '/api/admin/shipping', { origin: STORE })).status, 401);
});

test('frete grátis: estado pelo CEP, valor mínimo e só as formas escolhidas', () => {
  assert.equal(ufOfCep('14400-000'), 'SP');
  assert.equal(ufOfCep('69301000'), 'RR');
  assert.equal(ufOfCep('73100000'), 'DF');
  assert.equal(ufOfCep('abc'), null);
  const opts = [{ id: 'a', priceCents: 1500 }, { id: 'b', priceCents: 3000 }];
  const input = (sub, enabled = true) => ({ subtotalCents: sub, free: { enabled, minCents: 20000, ufs: ['SP', 'MG'], methodIds: ['a'] } });
  const yes = applyFreeShipping(input(20000), '14400000', opts);
  assert.deepEqual(yes.options.map((o) => o.priceCents), [0, 3000]);
  assert.equal(yes.freeShipping.applies, true);
  const short = applyFreeShipping(input(15000), '14400000', opts);
  assert.deepEqual(short.options.map((o) => o.priceCents), [1500, 3000]);
  assert.deepEqual(short.freeShipping, { inRegion: true, applies: false, minCents: 20000, missingCents: 5000 });
  assert.equal(applyFreeShipping(input(90000), '90010000', opts).freeShipping, null, 'RS fora');
  assert.equal(applyFreeShipping(input(90000, false), '14400000', opts).freeShipping, null, 'desligado');
  assert.equal(applyFreeShipping({ subtotalCents: 1 }, '14400000', opts).options, opts, 'sem regra no banco antigo');
});
