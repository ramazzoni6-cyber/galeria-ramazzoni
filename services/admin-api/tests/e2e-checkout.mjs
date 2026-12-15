// Ponta a ponta das Fases 13/14 (compra na loja + Mercado Pago simulado) contra o Supabase LOCAL. Manual;
// mesmas variáveis do e2e-orders.mjs. O Mercado Pago é um servidor local que responde como a API.

import { execFileSync } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { startApp } from './helpers.js';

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
const sql = (q) => execFileSync(DOCKER, ['exec', '-i', DB_CONTAINER, 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-t', '-A', '-c', q], { encoding: 'utf8', env: { ...process.env, MSYS_NO_PATHCONV: '1' } }).trim();
async function authAdmin(path, method = 'GET', body) {
  const r = await fetch(`${URL_}${path}`, { method, headers: { apikey: SECRET, Authorization: `Bearer ${SECRET}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function rpc(token, name, args) {
  const r = await fetch(`${URL_}/rest/v1/rpc/${name}`, { method: 'POST', headers: { apikey: PUBLISHABLE, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
  return { status: r.status, json: await r.json().catch(() => null) };
}

const tag = randomBytes(4).toString('hex');
const STORE = 'https://loja.example.invalid';
const KEY = randomBytes(24).toString('hex');
const WH = randomBytes(12).toString('hex');
const sku = `E2E-${tag}-P`.toUpperCase();
const users = [];
async function mkCustomer(label) {
  const email = `${label}-${tag}@e2e.invalid`;
  const password = `Pw-${randomBytes(12).toString('base64url')}`;
  const r = await authAdmin('/auth/v1/admin/users', 'POST', { email, password, email_confirm: true });
  users.push(r.json.id);
  const t = await fetch(`${URL_}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: PUBLISHABLE, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) }).then((x) => x.json());
  return t.access_token;
}

// Mercado Pago simulado: guarda o valor da preferência e responde ao pagamento conforme o pedido.
const paid = new Map();
const mp = createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c)).on('end', () => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    if (req.url.startsWith('/checkout/preferences')) {
      const b = JSON.parse(Buffer.concat(chunks));
      paid.set('55', { id: 55, status: 'approved', external_reference: b.external_reference, transaction_amount: b.items.reduce((s, i) => s + i.unit_price * i.quantity, 0) });
      res.end(JSON.stringify({ init_point: 'https://www.mercadopago.com.br/checkout/v1/redirect?pref=e2e' }));
    } else res.end(JSON.stringify(paid.get(req.url.split('/').pop())));
  });
});
await new Promise((r) => mp.listen(0, '127.0.0.1', r));
const MP_URL = `http://127.0.0.1:${mp.address().port}`;

let app;
let app2;
try {
  const pid = sql(`insert into public.products (slug) values ('e2e-${tag}') returning id`).split('\n')[0];
  const rev = sql(`insert into public.product_revisions (product_id, revision_no, state, name) values ('${pid}', 1, 'approved', 'Peça ${tag}') returning id`).split('\n')[0];
  sql(`update public.products set status = 'published', published_revision_id = '${rev}' where id = '${pid}'`);
  const vid = sql(`insert into public.product_variants (product_id, sku, color_id, color_name, size, price_cents) values ('${pid}', '${sku}', 'preto', 'Preto', 'M', 10000) returning id`).split('\n')[0];
  sql(`insert into public.inventory (variant_id, quantity) values ('${vid}', 3) on conflict (variant_id) do update set quantity = 3`);
  const method = sql(`insert into public.shipping_methods (kind, name, price_cents) values ('fixed', 'Frete e2e ${tag}', 1500) returning id`).split('\n')[0];
  sql(`select private.set_gateway_key('${KEY}')`);
  const stock = () => Number(sql(`select quantity from public.inventory where variant_id = '${vid}'`));

  const env = { SUPABASE_PUBLISHABLE_KEY: PUBLISHABLE, STORE_ORIGIN: STORE, MP_ACCESS_TOKEN: 'APP_USR-e2e', MP_WEBHOOK_SECRET: WH, PAYMENT_DB_KEY: KEY, MP_API_URL: MP_URL };
  app = await startApp({ upstream: { url: URL_ }, clock: { now: Date.now }, env });
  const a = await mkCustomer('cli-a');
  const b = await mkCustomer('cli-b');
  check('cadastro do cliente', (await rpc(a, 'account_save_profile', { p_name: `Cliente ${tag}`, p_phone: '11 90000-0000', p_accept_privacy: true })).status < 300);
  await rpc(a, 'account_save_address', { p_id: null, p_recipient: `Cliente ${tag}`, p_cep: '01001000', p_street: 'Praça da Sé', p_number: '1', p_complement: '', p_district: 'Sé', p_city: 'São Paulo', p_state: 'SP' });
  const addr = (await rpc(a, 'account_get', {})).json.addresses[0].id;
  const start = (body, token = a) => app.call('POST', '/api/checkout/start', { origin: STORE, body, headers: { Authorization: `Bearer ${token}` } });
  const good = { items: [{ sku, quantity: 2 }], methodId: method, addressId: addr };

  check('sem login não compra', (await app.call('POST', '/api/checkout/start', { origin: STORE, body: good })).status === 401);
  check('JWT inválido não compra', (await start(good, 'x'.repeat(40))).status === 401);
  check('endereço de outra pessoa é recusado', (await start(good, b)).status === 422);
  check('acima do estoque (409)', (await start({ ...good, items: [{ sku, quantity: 4 }] })).status === 409);
  check('estoque intacto após falhas', stock() === 3);

  const r = await start(good);
  check('compra iniciada com link do Mercado Pago', r.status === 201 && r.json.url.includes('mercadopago') && r.json.totalCents === 21500, JSON.stringify(r.json));
  const oid = sql(`select id from public.orders where number = ${r.json.number}`);
  check('estoque baixou para 1 e pedido aguarda pagamento', stock() === 1 && sql(`select payment_status || '/' || status from public.orders where id = '${oid}'`) === 'pending/new');
  check('cliente vê o pedido aguardando pagamento', (await rpc(a, 'account_get', {})).json.orders[0].paymentStatus === 'pending');
  check('outro cliente não cancela o pedido', (await rpc(b, 'store_checkout_cancel', { p_order_id: oid })).status >= 400);

  const sign = (id) => `ts=100,v1=${createHmac('sha256', WH).update(`id:${id};request-id:r1;ts:100;`).digest('hex')}`;
  const hook = (headers = {}) => app.call('POST', '/api/checkout/webhook?data.id=55&type=payment', { origin: null, body: { type: 'payment', data: { id: '55' } }, headers: { 'x-request-id': 'r1', 'x-signature': sign('55'), ...headers } });
  check('aviso sem assinatura válida é barrado', (await hook({ 'x-signature': 'ts=1,v1=' + '0'.repeat(64) })).status === 401 && sql(`select status from public.orders where id = '${oid}'`) === 'new');
  const h = await hook();
  check('aviso aprovado marca o pedido como pago', h.status === 200 && sql(`select status || '/' || payment_status || '/' || (paid_at is not null) from public.orders where id = '${oid}'`) === 'paid/approved/true', JSON.stringify(h.json));
  check('aviso repetido é inofensivo', (await hook()).json.result === 'already');
  check('histórico registra o pagamento', Number(sql(`select count(*) from public.order_status_history where order_id = '${oid}' and to_status = 'paid'`)) === 1);
  check('chave errada não confirma', (await rpc(PUBLISHABLE, 'gateway_confirm_payment', { p_key: 'errada', p_order_id: oid, p_ref: 'x', p_amount_cents: 21500 })).status >= 400);

  // Gateway fora do ar: o pedido é cancelado e o estoque volta.
  app2 = await startApp({ upstream: { url: URL_ }, clock: { now: Date.now }, env: { ...env, MP_API_URL: 'http://127.0.0.1:9' } });
  const down = await app2.call('POST', '/api/checkout/start', { origin: STORE, body: { ...good, items: [{ sku, quantity: 1 }] }, headers: { Authorization: `Bearer ${a}` } });
  check('gateway fora do ar: erro claro e estoque devolvido', down.status === 502 && stock() === 1 && Number(sql(`select count(*) from public.orders where id <> '${oid}' and customer_id = (select customer_id from public.orders where id = '${oid}') and status = 'cancelled'`)) === 1, JSON.stringify(down.json));
} catch (e) {
  check('execução sem exceção', false, String(e?.stack ?? e).slice(0, 500));
} finally {
  await app?.close();
  await app2?.close();
  mp.close();
  try { sql(`delete from public.orders where customer_id in (select id from public.customers where name like '%${tag}'); delete from public.customers where name like '%${tag}'; delete from public.shipping_methods where name like '%${tag}'; delete from public.products where slug = 'e2e-${tag}'; delete from private.gateway_key`); } catch { /* best effort */ }
  for (const id of users) await authAdmin(`/auth/v1/admin/users/${id}`, 'DELETE').catch(() => {});
  console.log('dados de teste removidos');
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} verificações passaram`);
process.exit(failed.length ? 1 : 0);
