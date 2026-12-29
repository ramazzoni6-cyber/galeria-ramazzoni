import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { GOOD_CODE, createClock, startApp, startMockUpstream } from './helpers.js';

// Fase 8 — endurecimento: entradas malformadas/hostis contra o BFF. Nada pode gerar 5xx, vazar pilha ou
// caminho interno, nem alcançar o banco sem sessão.
const PASS = 'senha-de-teste-123';
const open = [];
async function setup() {
  const clock = createClock();
  const up = await startMockUpstream(clock);
  const app = await startApp({ upstream: up, clock });
  open.push(up, app);
  up.addUser('admin@teste.invalid', { role: 'admin', withFactor: true });
  return { up, app };
}
afterEach(async () => { while (open.length) await open.pop().close(); });
async function admin(app) {
  const l = await app.call('POST', '/api/auth/login', { body: { email: 'admin@teste.invalid', password: PASS } });
  const v = await app.call('POST', '/api/auth/mfa/verify', { body: { code: GOOD_CODE }, cookie: app.cookieOf(l), csrf: l.json.csrfToken });
  return { cookie: app.cookieOf(v), csrf: v.json.csrfToken };
}
const clean = (r) => { assert.ok(r.status < 500, `status ${r.status}: ${r.text.slice(0, 120)}`); assert.doesNotMatch(r.text, /\bat \w+.*\(|node_modules|C:\\|stack|TypeError|ReferenceError/); };

test('rotas inexistentes, métodos errados e caminhos estranhos: 4xx limpo', async () => {
  const { app } = await setup();
  const s = await admin(app);
  for (const [m, p] of [
    ['GET', '/'], ['GET', '/api'], ['GET', '/api/admin'], ['DELETE', '/api/admin/products'], ['PUT', '/api/auth/login'],
    ['GET', '/api/admin/../auth/me'], ['GET', '/api/admin/products/%2e%2e%2f%2e%2e'], ['GET', '/api/admin/products/%00'],
    ['GET', `/api/admin/products/${'a'.repeat(5000)}`], ['GET', '/api/admin/products/1;drop table x'], ['OPTIONS', '/api/admin/products'],
    ['TRACE', '/api/admin/products'], ['GET', '/api//admin///products'], ['GET', '/%'],
  ]) {
    const r = await app.call(m, p, { cookie: s.cookie, csrf: s.csrf }).catch((e) => ({ status: 0, text: String(e) }));
    if (r.status === 0) continue; // cliente http recusou o caminho: também é seguro
    clean(r);
    assert.ok(r.status >= 400, `${m} ${p} → ${r.status}`);
  }
});

test('corpo inválido: JSON quebrado, tipo errado, tamanho excessivo, __proto__ e valores exóticos', async () => {
  const { app, up } = await setup();
  const s = await admin(app);
  const post = (raw, headers) => app.call('POST', '/api/admin/products', { raw, json: false, headers: { 'Content-Type': 'application/json', ...headers }, cookie: s.cookie, csrf: s.csrf });
  for (const raw of ['{', '[]', 'null', '"x"', '123', '{"slug":}', '{"__proto__":{"admin":true},"slug":"ok-x"}', '{"constructor":{"prototype":{"x":1}},"slug":"ok-y"}', `{"slug":"${'a'.repeat(100000)}"}`, '\u0000\u0001']) {
    const r = await post(raw);
    assert.ok(r.status >= 400 && r.status < 500, `${raw.slice(0, 30)} → ${r.status} ${r.text.slice(0,80)} → ${r.status}`);
  }
  assert.equal(({}).admin, undefined, 'protótipo global não foi poluído');
  const wrongType = await post('slug=a', { 'Content-Type': 'text/plain' });
  assert.ok([400, 415, 422].includes(wrongType.status), `text/plain → ${wrongType.status}`);
  const huge = await post(JSON.stringify({ slug: 'a', name: 'x'.repeat(2_000_000) }));
  assert.ok([413, 422].includes(huge.status), `2 MB → ${huge.status}`);
  assert.equal(up.rest.filter((e) => e.method === 'POST' && e.path.startsWith('products')).length, 0, 'nada inválido chegou ao banco');
});

test('sessão: cookie adulterado, truncado ou de outro formato é anônimo', async () => {
  const { app } = await setup();
  const s = await admin(app);
  for (const c of ['__Host-rmz_admin=x', `${s.cookie}x`, s.cookie.slice(0, -4), 'rmz_admin=' + 'A'.repeat(4000), s.cookie.replace('=', '=%00'), '']) {
    const r = await app.call('GET', '/api/admin/products', { cookie: c || undefined });
    clean(r);
    assert.equal(r.status, 401, `cookie ${c.slice(0, 20)} → ${r.status}`);
  }
});

test('injeção em parâmetros de consulta e filtros da auditoria/produtos não vira filtro PostgREST', async () => {
  const { app, up } = await setup();
  const s = await admin(app);
  for (const q of ['status=eq.published&select=*', 'status=published%26select%3Dcost', 'limit=1%26or%3D(id.gt.0)', 'q=%27%20or%201%3D1--']) {
    const r = await app.call('GET', `/api/admin/products?${q}`, { cookie: s.cookie });
    clean(r);
  }
  for (const e of up.rest) assert.doesNotMatch(e.path, /select=\*|select=cost|or=\(/, e.path);
});

test('respostas de erro têm cabeçalhos de segurança e nunca são cacheáveis', async () => {
  const { app } = await setup();
  for (const [m, p] of [['GET', '/api/admin/products'], ['GET', '/nada'], ['POST', '/api/auth/login']]) {
    const r = await app.call(m, p, { body: m === 'POST' ? { email: 'a' } : undefined });
    assert.equal(r.headers['cache-control'], 'no-store');
    assert.equal(r.headers['x-content-type-options'], 'nosniff');
    assert.equal(r.headers['x-frame-options'], 'DENY');
    assert.match(r.headers['content-security-policy'], /default-src 'none'/);
    assert.equal(r.headers['access-control-allow-origin'], undefined, 'sem CORS aberto');
    assert.equal(r.headers['x-powered-by'], undefined);
  }
});

test('login: mesma resposta para e-mail inexistente e senha errada (sem enumeração) e cookie com flags', async () => {
  const { app } = await setup();
  const a = await app.call('POST', '/api/auth/login', { body: { email: 'nao-existe@teste.invalid', password: PASS } });
  const b = await app.call('POST', '/api/auth/login', { body: { email: 'admin@teste.invalid', password: 'errada-errada-1' } });
  assert.equal(a.status, b.status);
  assert.equal(a.json.error, b.json.error);
  const ok = await app.call('POST', '/api/auth/login', { body: { email: 'admin@teste.invalid', password: PASS } });
  const sc = ok.headers['set-cookie'][0];
  assert.match(sc, /HttpOnly/i);
  assert.match(sc, /SameSite=Strict/i);
  assert.match(sc, /Path=\//);
  assert.doesNotMatch(ok.text, /access_token|refresh_token|eyJ/, 'tokens nunca vão ao navegador');
});

test('fotos públicas sobem com cache de 1 ano; privadas sem cache', async () => {
  const { createGoTrue } = await import('../src/gotrue.js');
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, headers: init.headers }); return new Response('{}', { status: 200 }); };
  const gt = createGoTrue({ supabaseUrl: 'https://x.supabase.co', publishableKey: 'sb_publishable_x', fetchImpl });
  await gt.storageUpload('tk', 'media-public', 'products/a/b/w240.webp', Buffer.from('x'), 'image/webp');
  await gt.storageUpload('tk', 'media-private', 'products/a/b/original.jpg', Buffer.from('x'), 'image/jpeg');
  assert.equal(calls[0].headers['cache-control'], 'max-age=31536000');
  assert.equal(calls[1].headers['cache-control'], undefined);
});
