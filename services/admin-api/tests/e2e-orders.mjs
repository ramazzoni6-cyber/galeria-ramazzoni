// Ponta a ponta da Fase 10 (clientes, pedidos, relatórios) contra o Supabase LOCAL. Manual; mesmas variáveis do e2e-media.mjs.

import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { startApp } from './helpers.js';
import { totp } from './totp.js';

const URL_ = process.env.E2E_SUPABASE_URL ?? 'http://127.0.0.1:54321';
const SECRET = process.env.E2E_SECRET_KEY;
const PUBLISHABLE = process.env.E2E_PUBLISHABLE_KEY;
const DOCKER = process.env.DOCKER_BIN ?? 'docker';
const DB_CONTAINER = process.env.E2E_DB_CONTAINER ?? 'supabase_db_ramazzoni-the-gallery';
if (!SECRET || !PUBLISHABLE) throw new Error('Defina E2E_SECRET_KEY e E2E_PUBLISHABLE_KEY (chaves do stack local).');
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(URL_)) throw new Error('Este teste só roda contra o Supabase LOCAL.');

const results = [];
function check(name, cond, extra = '') {
  results.push({ name, ok: !!cond });
  console.log(`${cond ? 'OK  ' : 'FALHA'} ${name}${cond ? '' : `  ${extra}`}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sql = (q) => execFileSync(DOCKER, ['exec', '-i', DB_CONTAINER, 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-t', '-A', '-c', q], { encoding: 'utf8', env: { ...process.env, MSYS_NO_PATHCONV: '1' } });
async function authAdmin(path, method = 'GET', body) {
  const r = await fetch(`${URL_}${path}`, { method, headers: { apikey: SECRET, Authorization: `Bearer ${SECRET}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => null) };
}
const anon = (path) => fetch(`${URL_}/rest/v1/${path}`, { headers: { apikey: PUBLISHABLE, Authorization: `Bearer ${PUBLISHABLE}` } });

const tag = randomBytes(4).toString('hex');
const users = {};
async function mkUser(label, role) {
  const email = `${label}-${tag}@e2e.invalid`;
  const password = `Pw-${randomBytes(12).toString('base64url')}`;
  const r = await authAdmin('/auth/v1/admin/users', 'POST', { email, password, email_confirm: true });
  if (r.status >= 300) throw new Error(`falha ao criar usuário de teste (${r.status})`);
  users[label] = { id: r.json.id, email, password };
  sql(`insert into public.user_roles (user_id, role) values ('${r.json.id}', '${role}')`);
}
async function bffSession(app, label) {
  const u = users[label];
  const l = await app.call('POST', '/api/auth/login', { body: { email: u.email, password: u.password } });
  let cookie = app.cookieOf(l);
  let csrf = l.json.csrfToken;
  const enr = await app.call('POST', '/api/auth/mfa/enroll', { body: {}, cookie, csrf });
  let v = await app.call('POST', '/api/auth/mfa/verify', { body: { code: totp(enr.json.secret) }, cookie, csrf });
  if (v.status !== 200) { await sleep(2000); v = await app.call('POST', '/api/auth/mfa/verify', { body: { code: totp(enr.json.secret) }, cookie, csrf }); }
  if (v.status !== 200) throw new Error(`MFA de ${label} falhou`);
  cookie = app.cookieOf(v);
  csrf = v.json.csrfToken;
  return {
    call: (method, path, body) => app.call(method, path, { body, cookie, csrf }),
    upload: (pid, query, buf) => app.call('POST', `/api/admin/products/${pid}/images?${query}`, { raw: buf, json: false, headers: { 'Content-Type': 'image/jpeg' }, cookie, csrf }),
  };
}

let app;
try {
  await mkUser('editor', 'editor');
  await mkUser('admin', 'admin');
  app = await startApp({
    upstream: { url: URL_ }, clock: { now: Date.now },
    env: { SUPABASE_PUBLISHABLE_KEY: PUBLISHABLE, ADMIN_RL_LOGIN_ACCOUNT: '50', ADMIN_RL_MFA_SESSION: '50', ADMIN_RL_MFA_USER: '50' },
  });
  const ed = await bffSession(app, 'editor');
  const ad = await bffSession(app, 'admin');
  const pid = (await ed.call('POST', '/api/admin/products', { slug: `e2e-${tag}`, name: 'Peça de pedido' })).json?.product?.id;
  await ed.call('POST', `/api/admin/products/${pid}/variants`, { sku: `E2E-${tag}-P`.toUpperCase(), colorId: 'preto', colorName: 'Preto', size: 'M' });
  const vid = (await ad.call('GET', `/api/admin/products/${pid}`)).json.variants[0].id;
  await ad.call('PUT', `/api/admin/variants/${vid}/price`, { priceCents: 19990 });
  await ad.call('POST', `/api/admin/variants/${vid}/stock`, { delta: 3, reason: 'entrada de teste' });
  const stock = async () => (await ad.call('GET', `/api/admin/products/${pid}`)).json.variants[0].stockQuantity;

  check('editor não lista clientes nem pedidos (403)', (await ed.call('GET', '/api/admin/customers')).status === 403 && (await ed.call('GET', '/api/admin/orders')).status === 403);
  const c = await ad.call('POST', '/api/admin/customers', { name: `Cliente ${tag}`, email: `c-${tag}@e2e.invalid`, phone: '11 90000-0000' });
  check('administrador cadastra cliente', c.status === 201, JSON.stringify(c.json));
  const found = await ad.call('GET', `/api/admin/customers?q=${tag}`);
  check('busca acha o cliente', found.status === 200 && found.json.customers.some((x) => x.id === c.json.id), JSON.stringify(found.json));
  check('edição do cliente', (await ad.call('PUT', `/api/admin/customers/${c.json.id}`, { name: `Cliente ${tag}`, phone: '11 91111-1111' })).status === 200);
  const item = (quantity) => ({ customerId: c.json.id, channel: 'whatsapp', items: [{ variantId: vid, quantity }], shippingCents: 2000, shippingAddress: 'Rua de Teste, 1' });
  check('pedido acima do estoque é recusado (409)', (await ad.call('POST', '/api/admin/orders', item(4))).status === 409);
  const o = await ad.call('POST', '/api/admin/orders', item(2));
  check('pedido criado', o.status === 201 && Number.isInteger(o.json.number), JSON.stringify(o.json));
  check('estoque baixou para 1', (await stock()) === 1);
  const d = await ad.call('GET', `/api/admin/orders/${o.json.id}`);
  check('detalhe traz item, cliente, total e histórico', d.status === 200 && d.json.order.totalCents === 41980 && d.json.items[0].quantity === 2 && d.json.customer.name.includes(tag) && d.json.history.length === 1, JSON.stringify(d.json));
  const list = await ad.call('GET', '/api/admin/orders?status=new');
  check('lista filtrada por situação', list.status === 200 && list.json.orders.some((x) => x.id === o.json.id && x.customerName.includes(tag)));
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
  check('lista filtrada por data de hoje', (await ad.call('GET', `/api/admin/orders?from=${day}&to=${day}`)).json.orders.some((x) => x.id === o.json.id));
  check('rastreio salvo', (await ad.call('PUT', `/api/admin/orders/${o.json.id}/tracking`, { trackingCode: 'aa123456789br' })).status === 200
    && (await ad.call('GET', `/api/admin/orders/${o.json.id}`)).json.order.trackingCode === 'AA123456789BR');
  check('não pula etapas (409)', (await ad.call('PUT', `/api/admin/orders/${o.json.id}/status`, { status: 'delivered' })).status === 409);
  const rep = await ad.call('GET', `/api/admin/reports/orders?from=${day}&to=${day}`);
  check('relatório soma o pedido', rep.status === 200 && rep.json.totalCents >= 41980 && rep.json.topItems.length >= 1, JSON.stringify(rep.json));
  check('cancelar devolve estoque', (await ad.call('PUT', `/api/admin/orders/${o.json.id}/status`, { status: 'cancelled' })).status === 200 && (await stock()) === 3);
  const au = (await ad.call('GET', '/api/admin/audit?limit=100')).json.entries.map((e) => e.action);
  check('auditoria registra o pedido', au.includes('create_order') && au.includes('set_order_status') && au.includes('save_customer'), au.join());
  check('anônimo não lê clientes nem pedidos direto', (await anon('customers?select=id')).status >= 400 && (await anon('orders?select=id')).status >= 400);
} catch (e) {
  check('execução sem exceção', false, String(e?.stack ?? e).slice(0, 500));
} finally {
  await app?.close();
  try { sql(`delete from public.orders where customer_id in (select id from public.customers where name like '%${tag}'); delete from public.customers where name like '%${tag}'; delete from public.products where slug = 'e2e-${tag}'`); } catch { /* best effort */ }
  for (const u of Object.values(users)) await authAdmin(`/auth/v1/admin/users/${u.id}`, 'DELETE').catch(() => {});
  console.log('dados de teste removidos');
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} verificações passaram`);
process.exit(failed.length ? 1 : 0);
