import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { GOOD_CODE, createClock, startApp, startMockUpstream } from './helpers.js';

const PASS = 'senha-de-teste-123';
const PID = '11111111-1111-4111-8111-111111111111';
const UID = '55555555-5555-4555-8555-555555555555';
const open = [];

async function setup() {
  const clock = createClock();
  const up = await startMockUpstream(clock);
  const app = await startApp({ upstream: up, clock });
  open.push(up, app);
  up.addUser('editor@teste.invalid', { role: 'editor', withFactor: true });
  up.addUser('admin@teste.invalid', { role: 'admin', withFactor: true });
  up.calls = [];
  up.next = null;
  up.restReply = (e) => {
    up.calls.push(e.path);
    if (up.next) { const n = up.next; up.next = null; return n; }
    if (e.path.startsWith('product_variants')) return { status: 200, data: [{ id: 'v' }] };
    if (e.path.startsWith('gallery_exhibitions')) return { status: 200, data: [{ station: 1, product_id: PID, color_id: 'preto', active: true, updated_at: 'x', products: { slug: 'camisa' } }] };
    if (e.path.startsWith('public_gallery')) return { status: 200, data: [{ station: 1 }] };
    if (e.path === 'rpc/list_staff') return { status: 200, data: [{ user_id: UID, email: 'a@b.c', role: 'editor', active: true, last_sign_in_at: null }] };
    if (e.path.startsWith('audit_logs')) return { status: 200, data: [{ id: 9, at: 't', actor: UID, action: 'publish_revision', target_type: 'products', target_id: 'x', result: 'success', changes: { secret: 1 } }] };
    return { status: 204 };
  };
  return { up, app };
}
afterEach(async () => { while (open.length) await open.pop().close(); });
async function session(app, email) {
  const l = await app.call('POST', '/api/auth/login', { body: { email, password: PASS } });
  const v = await app.call('POST', '/api/auth/mfa/verify', { body: { code: GOOD_CODE }, cookie: app.cookieOf(l), csrf: l.json.csrfToken });
  const cookie = app.cookieOf(v); const csrf = v.json.csrfToken;
  return { call: (m, p, body) => app.call(m, p, { body, cookie, csrf }) };
}

test('editor lê estações, mas não configura estações, usuários nem auditoria', async () => {
  const { app, up } = await setup();
  const s = await session(app, 'editor@teste.invalid');
  const r = await s.call('GET', '/api/admin/stations');
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.stations[0], { station: 1, productId: PID, productSlug: 'camisa', colorId: 'preto', active: true, visible: true, updatedAt: 'x' });
  assert.deepEqual(r.json.stations.map((x) => x.station), [1, 2, 3, 4, 5]);
  assert.equal(r.json.stations[4].productId, null);
  const data = () => up.calls.filter((c) => !c.includes('/user_roles')).length;
  const n = data();
  assert.equal((await s.call('PUT', '/api/admin/stations/1', { productId: PID, colorId: 'preto', active: true })).status, 403);
  assert.equal((await s.call('GET', '/api/admin/users')).status, 403);
  assert.equal((await s.call('PUT', `/api/admin/users/${UID}/role`, { role: 'admin', active: true })).status, 403);
  assert.equal((await s.call('GET', '/api/admin/audit')).status, 403);
  assert.equal(data(), n, 'nenhuma chamada ao banco pelas rotas de administrador');
});

test('administrador configura estação com validação', async () => {
  const { app, up } = await setup();
  const s = await session(app, 'admin@teste.invalid');
  const ok = await s.call('PUT', '/api/admin/stations/2', { productId: PID, colorId: 'preto', active: true });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.visible, true);
  assert.ok(up.calls.includes('rpc/set_exhibition'));
  for (const [path, body] of [
    ['/api/admin/stations/2', { productId: null, colorId: null, active: true }],
    ['/api/admin/stations/2', { productId: PID, colorId: 'Preto!', active: false }],
    ['/api/admin/stations/2', { productId: PID, colorId: 'preto', active: true, extra: 1 }],
    ['/api/admin/stations/2', { productId: 'x', colorId: 'preto', active: true }],
  ]) assert.equal((await s.call('PUT', path, body)).status, 422, JSON.stringify(body));
  assert.equal((await s.call('PUT', '/api/admin/stations/6', { productId: null, colorId: null, active: false })).status, 400);
  up.next = { status: 200, data: [] }; // cor sem variante ativa
  assert.equal((await s.call('PUT', '/api/admin/stations/3', { productId: PID, colorId: 'verde', active: true })).status, 422);
  assert.equal(up.calls.filter((c) => c === 'rpc/set_exhibition').length, 1, 'inválidos não chegam à RPC');
});

test('usuários: lista, altera perfil, e não rebaixa a si mesmo', async () => {
  const { app, up } = await setup();
  const s = await session(app, 'admin@teste.invalid');
  const l = await s.call('GET', '/api/admin/users');
  assert.deepEqual(l.json.users, [{ id: UID, email: 'a@b.c', role: 'editor', active: true, lastSignInAt: null }]);
  assert.equal((await s.call('PUT', `/api/admin/users/${UID}/role`, { role: 'admin', active: true })).status, 200);
  assert.equal((await s.call('PUT', `/api/admin/users/${UID}/role`, { role: 'dono', active: true })).status, 422);
  assert.equal((await s.call('PUT', '/api/admin/users/nao-uuid/role', { role: 'admin', active: true })).status, 400);
  up.next = { status: 403, data: { code: '42501', message: 'cannot_change_own_role' } };
  const self = await s.call('PUT', `/api/admin/users/${UID}/role`, { role: 'editor', active: true });
  assert.equal(self.status, 409);
  assert.equal(self.json.error, 'cannot_change_own_role');
});

test('auditoria: cursor, filtros validados e sem campo "changes"', async () => {
  const { app, up } = await setup();
  const s = await session(app, 'admin@teste.invalid');
  const r = await s.call('GET', '/api/admin/audit?limit=1&before=50&action=publish_revision');
  assert.equal(r.status, 200);
  assert.equal(r.json.nextBefore, 9);
  assert.doesNotMatch(r.text, /secret|changes/);
  const q = up.calls.find((c) => c.startsWith('audit_logs'));
  assert.match(q, /limit=1&id=lt\.50&action=eq\.publish_revision$/);
  for (const bad of ['limit=0', 'limit=101', 'limit=abc', 'before=-1', 'action=x%3Dy', 'action=A;drop']) {
    assert.equal((await s.call('GET', `/api/admin/audit?${bad}`)).status, 422, bad);
  }
});
