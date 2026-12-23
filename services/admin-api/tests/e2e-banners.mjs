// Ponta a ponta dos banners contra o Supabase LOCAL (Docker). Não roda no `npm test`.
// Mesmo uso do e2e-media.mjs (E2E_SECRET_KEY / E2E_PUBLISHABLE_KEY / DOCKER_BIN no ambiente).

import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import sharp from 'sharp';
import { startApp } from './helpers.js';
import { totp } from './totp.js';
import { loadBanners } from '../../../apps/storefront/src/data/BannerService.js';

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
async function adminApi(path, method = 'GET', body) {
  const r = await fetch(`${URL_}${path}`, { method, headers: { apikey: SECRET, Authorization: `Bearer ${SECRET}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => null) };
}

const tag = randomBytes(4).toString('hex');
const users = {};
async function mkUser(label, role) {
  const email = `${label}-${tag}@e2e.invalid`;
  const password = `Pw-${randomBytes(12).toString('base64url')}`;
  const r = await adminApi('/auth/v1/admin/users', 'POST', { email, password, email_confirm: true });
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
    cookie, csrf,
    call: (method, path, body) => app.call(method, path, { body, cookie, csrf }),
    upload: (query, buf, type = 'image/jpeg') => app.call('POST', `/api/admin/products/PID/images?${query}`.replace('PID', globalThis.__pid), { raw: buf, json: false, headers: { 'Content-Type': type }, cookie, csrf }),
    get: (path) => app.call('GET', path, { cookie }),
  };
}
const rawStorage = (token, method, path, { body, type, upsert } = {}) => fetch(`${URL_}/storage/v1/${path}`, {
  method, body,
  headers: { apikey: token === SECRET ? SECRET : PUBLISHABLE, Authorization: `Bearer ${token ?? PUBLISHABLE}`, ...(type ? { 'Content-Type': type } : {}), ...(upsert ? { 'x-upsert': 'true' } : {}) },
});


let app;
const touched = new Set();
try {
  await mkUser('editor', 'editor');
  await mkUser('admin', 'admin');
  app = await startApp({
    upstream: { url: URL_ }, clock: { now: Date.now },
    env: { SUPABASE_PUBLISHABLE_KEY: PUBLISHABLE, ADMIN_RL_LOGIN_ACCOUNT: '50', ADMIN_RL_MFA_SESSION: '50', ADMIN_RL_MFA_USER: '50' },
  });
  const ed = await bffSession(app, 'editor');
  const ad = await bffSession(app, 'admin');
  const up = (s, q, buf, type) => app.call('POST', `/api/admin/banners?${q}`, { raw: buf, json: false, headers: { 'Content-Type': type }, cookie: s.cookie, csrf: s.csrf });
  sql("delete from public.site_banners where alt like 'E2E %'");

  const png = await sharp({ create: { width: 2400, height: 800, channels: 4, background: { r: 30, g: 30, b: 30, alpha: 1 } } }).png().toBuffer();
  const jpg = await sharp({ create: { width: 1600, height: 600, channels: 3, background: '#b58a3a' } }).jpeg().toBuffer();
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="400"><rect width="1200" height="400" fill="#1d1a16"/><circle cx="600" cy="200" r="150" fill="#b08d57"/></svg>');
  check('editor não envia banner (403)', (await up(ed, 'alt=E2E%20x', png, 'image/png')).status === 403);
  const ids = [];
  for (const [buf, type, name] of [[png, 'image/png', 'PNG'], [jpg, 'image/jpeg', 'JPEG'], [svg, 'image/svg+xml', 'SVG']]) {
    const r = await up(ad, `alt=E2E%20${name}&link=%2F%3Fmode%3D3d`, buf, type);
    check(`admin envia banner ${name} (201)`, r.status === 201, r.text?.slice(0, 200));
    if (r.json?.banner?.id) { ids.push(r.json.banner.id); touched.add(`banners/${r.json.banner.id}`); }
  }
  const bad = await up(ad, 'alt=E2E%20mau', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="900" height="300"><script>alert(1)</script></svg>'), 'image/svg+xml');
  check('SVG com script recusado', bad.status === 422 && bad.json?.error === 'unsafe_svg');
  const rows = JSON.parse(sql("select coalesce(json_agg(json_build_object('t', source_type, 'w', width, 'h', height, 'n', jsonb_array_length(derivatives)) order by sort_order), '[]') from public.site_banners where alt like 'E2E %'"));
  check('banco: 3 banners em ordem, SVG desenhado em 2400x800', rows.length === 3 && rows[2].t === 'svg' && rows[2].w === 2400 && rows[2].h === 800, JSON.stringify(rows));
  check('auditoria registra a criação', Number(sql("select count(*) from public.audit_logs where action = 'banner_created'").trim()) >= 3);

  const pub = await loadBanners({ supabaseUrl: URL_, publishableKey: PUBLISHABLE });
  const mine = pub.filter((b) => b.alt.startsWith('E2E '));
  check('loja (visitante) lê os 3 banners com link', mine.length === 3 && mine.every((b) => b.link === '/?mode=3d'), JSON.stringify(mine).slice(0, 200));
  const img = await fetch(mine[2].fallbackSrc);
  const meta = await sharp(Buffer.from(await img.arrayBuffer())).metadata();
  check('imagem do SVG servida como JPEG, sem SVG no bucket público', img.status === 200 && meta.format === 'jpeg', `${img.status} ${meta.format}`);
  const ls = await rawStorage(SECRET, 'POST', 'object/list/media-public', { body: JSON.stringify({ prefix: `banners/${ids[2]}` }), type: 'application/json' });
  const names = (await ls.json()).map((o) => o.name);
  check('arquivos do SVG são só WebP/JPEG', names.length >= 4 && names.every((n) => /\.(webp|jpg)$/.test(n)), names.join());
  const prev = await app.call('GET', `/api/admin/banners/${ids[0]}/file`, { cookie: ad.cookie });
  check('prévia do painel servida pelo servidor', prev.status === 200 && prev.headers['content-type'] === 'image/webp');

  const hide = await ad.call('PUT', `/api/admin/banners/${ids[1]}`, { alt: 'E2E JPEG', link: '', sortOrder: 5, active: false });
  check('admin esconde um banner', hide.status === 200);
  check('loja deixa de ver o banner escondido', (await loadBanners({ supabaseUrl: URL_, publishableKey: PUBLISHABLE })).filter((b) => b.alt.startsWith('E2E ')).length === 2);
  check('editor não edita banner', (await ed.call('PUT', `/api/admin/banners/${ids[0]}`, { alt: 'E2E PNG', link: '', sortOrder: 0, active: true })).status === 403);

  const del = await ad.call('DELETE', `/api/admin/banners/${ids[0]}`);
  check('admin exclui banner', del.status === 200);
  const gone = await fetch(`${URL_}/storage/v1/object/public/media-public/banners/${ids[0]}/w2400.webp`);
  check('arquivos do banner excluído saem do bucket', gone.status >= 400, String(gone.status));
} catch (e) {
  check('execução sem exceção', false, String(e?.stack ?? e).slice(0, 400));
} finally {
  await app?.close();
  for (const prefix of touched) {
    try {
      const ls = await rawStorage(SECRET, 'POST', 'object/list/media-public', { body: JSON.stringify({ prefix }), type: 'application/json' });
      const files = (await ls.json()).map((o) => `${prefix}/${o.name}`);
      if (files.length) await rawStorage(SECRET, 'DELETE', 'object/media-public', { body: JSON.stringify({ prefixes: files }), type: 'application/json' });
    } catch { /* best effort */ }
  }
  try { sql("delete from public.site_banners where alt like 'E2E %'"); } catch { /* best effort */ }
  for (const u of Object.values(users)) await adminApi(`/auth/v1/admin/users/${u.id}`, 'DELETE').catch(() => {});
  console.log('dados de teste removidos');
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} verificações passaram`);
process.exit(failed.length ? 1 : 0);
