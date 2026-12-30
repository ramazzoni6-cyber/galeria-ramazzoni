import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { GOOD_CODE, createClock, startApp, startMockUpstream } from './helpers.js';
import { parseFooter } from '../src/site.js';

const open = [];
afterEach(async () => { while (open.length) await open.pop().close(); });

test('rodapé: forma do pedido (o banco confere o conteúdo)', () => {
  assert.deepEqual(parseFooter({ brandName: 'R', cnpj: '', whatsapp: false, address: { city: 'Franca', cep: '' }, seals: [{ text: 'Compra segura', url: '' }], x: 1 }),
    { brandName: 'R', address: { city: 'Franca' }, seals: [{ text: 'Compra segura' }] });
  for (const bad of [null, [], { brandName: 5 }, { whatsapp: 'sim' }, { seals: 'x' }, { seals: Array(9).fill({ text: 'a' }) }, { seals: [{}] }, { address: [] }, { phone: 'x'.repeat(301) }]) {
    assert.throws(() => parseFooter(bad), (e) => e.status === 422, JSON.stringify(bad)?.slice(0, 40));
  }
});

test('rodapé: só administrador com login; erro do CNPJ chega ao painel', async () => {
  const clock = createClock();
  const up = await startMockUpstream(clock);
  const saved = [];
  up.restReply = (e) => {
    if (e.path === 'rpc/save_site_footer') {
      if (e.body.p_value.cnpj === '1') return { status: 400, data: { code: '22023', message: 'invalid_cnpj' } };
      saved.push(e.body.p_value); return { status: 200, data: e.body.p_value };
    }
    if (e.path.startsWith('site_settings')) return { status: 200, data: [{ value: { brandName: 'Ramazzoni' } }] };
    return { status: 200, data: [] };
  };
  const app = await startApp({ upstream: up, clock });
  open.push(up, app);
  assert.equal((await app.call('GET', '/api/admin/site/footer')).status, 401);
  up.addUser('adm@teste.invalid', { withFactor: true, role: 'admin' });
  up.addUser('ed@teste.invalid', { withFactor: true, role: 'editor' });
  const enter = async (email) => {
    const l = await app.call('POST', '/api/auth/login', { body: { email, password: 'senha-de-teste-123' } });
    const v = await app.call('POST', '/api/auth/mfa/verify', { body: { code: GOOD_CODE }, cookie: app.cookieOf(l), csrf: l.json.csrfToken });
    return { cookie: app.cookieOf(v), csrf: v.json.csrfToken };
  };
  assert.equal((await app.call('PUT', '/api/admin/site/footer', { body: { brandName: 'X' }, ...(await enter('ed@teste.invalid')) })).status, 403, 'editor não muda');
  const adm = await enter('adm@teste.invalid');
  assert.equal((await app.call('GET', '/api/admin/site/footer', adm)).json.footer.brandName, 'Ramazzoni');
  const r = await app.call('PUT', '/api/admin/site/footer', { body: { brandName: 'Ramazzoni', cnpj: '1' }, ...adm });
  assert.equal(r.status, 422);
  assert.equal(r.json.error, 'invalid_cnpj');
  assert.equal((await app.call('PUT', '/api/admin/site/footer', { body: { brandName: 'Ramazzoni', phone: '16999990000' }, ...adm })).status, 200);
  assert.deepEqual(saved, [{ brandName: 'Ramazzoni', phone: '16999990000' }]);
});

test('cor principal: equipe com login marca; código de cor validado', async () => {
  const clock = createClock();
  const up = await startMockUpstream(clock);
  const calls = [];
  up.restReply = (e) => {
    if (e.path === 'rpc/set_featured_color') { calls.push(e.body); return { status: 204, data: null }; }
    return { status: 200, data: [] };
  };
  const app = await startApp({ upstream: up, clock });
  open.push(up, app);
  const P = '11111111-1111-4111-8111-111111111111';
  assert.equal((await app.call('PUT', `/api/admin/products/${P}/featured-color`, { body: { colorId: 'preto' } })).status, 401);
  up.addUser('ed@teste.invalid', { withFactor: true, role: 'editor' });
  const l = await app.call('POST', '/api/auth/login', { body: { email: 'ed@teste.invalid', password: 'senha-de-teste-123' } });
  const v = await app.call('POST', '/api/auth/mfa/verify', { body: { code: GOOD_CODE }, cookie: app.cookieOf(l), csrf: l.json.csrfToken });
  const ed = { cookie: app.cookieOf(v), csrf: v.json.csrfToken };
  for (const bad of ['Preto', 'a b', '<x>', '', 5]) {
    assert.equal((await app.call('PUT', `/api/admin/products/${P}/featured-color`, { body: { colorId: bad }, ...ed })).status, 422, String(bad));
  }
  assert.equal((await app.call('PUT', `/api/admin/products/${P}/featured-color`, { body: { colorId: 'verde-militar' }, ...ed })).status, 200);
  assert.equal((await app.call('PUT', `/api/admin/products/${P}/featured-color`, { body: { colorId: null }, ...ed })).status, 200);
  assert.deepEqual(calls, [{ p_product_id: P, p_color_id: 'verde-militar' }, { p_product_id: P, p_color_id: null }]);
});
