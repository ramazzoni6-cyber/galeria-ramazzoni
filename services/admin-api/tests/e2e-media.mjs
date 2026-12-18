// Ponta a ponta da Fase 5 (mídias) contra o Supabase LOCAL (Docker). Não roda no `npm test`.
// Mesmo uso do e2e-catalog.mjs (E2E_SECRET_KEY / E2E_PUBLISHABLE_KEY / DOCKER_BIN no ambiente).
// A chave secreta local só é usada para criar/remover usuários e LIMPAR objetos de teste do Storage.

import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import sharp from 'sharp';
import { createGoTrue, UpstreamError } from '../src/gotrue.js';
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
    call: (method, path, body) => app.call(method, path, { body, cookie, csrf }),
    upload: (query, buf, type = 'image/jpeg') => app.call('POST', `/api/admin/products/PID/images?${query}`.replace('PID', globalThis.__pid), { raw: buf, json: false, headers: { 'Content-Type': type }, cookie, csrf }),
    get: (path) => app.call('GET', path, { cookie }),
  };
}
async function directTokens(gt, label) {
  const u = users[label];
  const aal1 = await gt.signInWithPassword(u.email, u.password);
  const enr = await gt.enrollTotp(aal1.accessToken, `e2e-${tag}`);
  const run = async () => gt.verify(aal1.accessToken, enr.factorId, await gt.challenge(aal1.accessToken, enr.factorId), totp(enr.secret));
  let aal2;
  try { aal2 = await run(); } catch { await sleep(2000); aal2 = await run(); }
  return { aal1: aal1.accessToken, aal2: aal2.accessToken };
}
const rawStorage = (token, method, path, { body, type, upsert } = {}) => fetch(`${URL_}/storage/v1/${path}`, {
  method, body,
  headers: { apikey: token === SECRET ? SECRET : PUBLISHABLE, Authorization: `Bearer ${token ?? PUBLISHABLE}`, ...(type ? { 'Content-Type': type } : {}), ...(upsert ? { 'x-upsert': 'true' } : {}) },
});

let app;
const touched = { private: new Set(), public: new Set() };
try {
  await mkUser('editor', 'editor');
  await mkUser('admin', 'admin');
  await mkUser('direct', 'editor');
  app = await startApp({
    upstream: { url: URL_ }, clock: { now: Date.now },
    env: { SUPABASE_PUBLISHABLE_KEY: PUBLISHABLE, ADMIN_RL_LOGIN_ACCOUNT: '50', ADMIN_RL_MFA_SESSION: '50', ADMIN_RL_MFA_USER: '50' },
  });
  const ed = await bffSession(app, 'editor');
  const ad = await bffSession(app, 'admin');
  const slug = `e2e-${tag}`;

  const created = await ed.call('POST', '/api/admin/products', { slug, name: 'Moletom de Teste' });
  const pid = created.json?.product?.id;
  globalThis.__pid = pid;
  check('produto criado', created.status === 201 && !!pid, JSON.stringify(created.json));
  check('variante (cor preto) criada', (await ed.call('POST', `/api/admin/products/${pid}/variants`, { sku: `E2E-${tag}-P`.toUpperCase(), colorId: 'preto', colorName: 'Preto', size: 'M' })).status === 201);

  // ---- upload real (editor) ---------------------------------------------------------------------
  const photo = await sharp({ create: { width: 1500, height: 2000, channels: 3, background: '#2a2a2e' } })
    .composite([{ input: await sharp({ create: { width: 600, height: 800, channels: 3, background: '#b58a3a' } }).png().toBuffer(), left: 450, top: 600 }])
    .jpeg({ quality: 90 }).withExif({ IFD0: { Copyright: 'privado-do-fotografo' } }).toBuffer();
  const q = 'colorId=preto&role=exposicao&alt=Moletom%20preto%2C%20vista%20frontal';
  const up1 = await ed.upload(q, photo);
  check('editor envia foto real (201, 1500x2000)', up1.status === 201 && up1.json.image.width === 1500 && up1.json.image.height === 2000, up1.text.slice(0, 200));
  const imgId = up1.json?.image?.id;
  const row = sql(`select object_key from public.product_images where id = '${imgId}'`).trim();
  touched.private.add(row.slice(0, row.lastIndexOf('/')));
  const lsPriv = await rawStorage(SECRET, 'POST', 'object/list/media-private', { body: JSON.stringify({ prefix: row.slice(0, row.lastIndexOf('/')) }), type: 'application/json' });
  const names = (await lsPriv.json()).map((o) => o.name).sort();
  check('bucket privado tem original, miniatura e prévia', names.join() === ['original.jpg', 'preview-768.webp', 'thumb-240.webp'].join(), names.join());
  const bad = await ed.upload(q, Buffer.from('<html>nao sou imagem</html>'));
  check('arquivo que não é imagem → 415', bad.status === 415);
  check('foto sem cor existente → 422', (await ed.upload('colorId=verde&role=exposicao&alt=x', photo)).status === 422);
  const thumb = await ed.get(`/api/admin/images/${imgId}/file?v=thumb`);
  check('miniatura servida pelo BFF (image/webp, no-store)', thumb.status === 200 && thumb.headers['content-type'] === 'image/webp' && thumb.headers['cache-control'] === 'no-store');
  check('editor: ordenar e editar metadados', (await ed.call('PUT', `/api/admin/products/${pid}/images/order`, { ids: [imgId] })).status === 200 && (await ed.call('PATCH', `/api/admin/images/${imgId}`, { isExhibitionCover: true })).status === 200);

  // ---- aprovar -----------------------------------------------------------------------------------
  const noPerm = await ed.call('POST', `/api/admin/images/${imgId}/approve`, {});
  check('editor não aprova (403)', noPerm.status === 403);
  const ok = await ad.call('POST', `/api/admin/images/${imgId}/approve`, {});
  check('admin aprova e publica derivados', ok.status === 200 && ok.json.derivatives.length === 5, JSON.stringify(ok.json));
  const rec = JSON.parse(sql(`select json_build_object('approved', approved, 'path', public_path, 'derivs', derivatives) from public.product_images where id = '${imgId}'`));
  check('banco: approved + public_path + derivatives gravados juntos', rec.approved === true && /^products\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/[0-9a-f]{16}$/.test(rec.path) && rec.derivs.length === 5, JSON.stringify(rec).slice(0, 200));
  touched.public.add(rec.path);

  // ---- derivados públicos: acessíveis a qualquer um, corretos e limpos ---------------------------
  const w1200 = rec.derivs.find((d) => d.format === 'webp' && d.w === 1200);
  const pubRes = await fetch(`${URL_}/storage/v1/object/public/media-public/${w1200.path}`);
  const pubBuf = Buffer.from(await pubRes.arrayBuffer());
  const pm = await sharp(pubBuf).metadata();
  check('derivado público acessível sem login (WebP 1200x1600, proporção 3:4 preservada)', pubRes.status === 200 && pm.format === 'webp' && pm.width === 1200 && pm.height === 1600, `${pubRes.status} ${pm.width}x${pm.height}`);
  check('derivado público sem EXIF/GPS', pm.exif === undefined);
  const jpgD = rec.derivs.find((d) => d.format === 'jpeg');
  check('JPEG de contingência 768 existe', !!jpgD && jpgD.w === 768 && (await fetch(`${URL_}/storage/v1/object/public/media-public/${jpgD.path}`)).status === 200);
  const pubView = await ed.get(`/api/admin/images/${imgId}/file?v=published`);
  check('prévia da versão publicada pelo BFF', pubView.status === 200 && pubView.headers['content-type'] === 'image/webp');

  // original continua privado
  const origKey = `${row}`;
  const anonOrig = await fetch(`${URL_}/storage/v1/object/public/media-private/${origKey}`);
  check('anônimo não lê o original (bucket privado)', anonOrig.status >= 400);
  const anonAuth = await rawStorage(null, 'GET', `object/authenticated/media-private/${origKey}`);
  check('anônimo não lê via rota autenticada', anonAuth.status >= 400);

  // ---- ataques diretos ao Storage com token de editor aal2 (sem BFF) ------------------------------
  const gt = createGoTrue({ supabaseUrl: URL_, publishableKey: PUBLISHABLE, timeoutMs: 8000 });
  const tk = await directTokens(gt, 'direct');
  const evil = await sharp({ create: { width: 100, height: 100, channels: 3, background: '#f00' } }).webp().toBuffer();
  const a1 = await rawStorage(tk.aal2, 'POST', `object/media-public/products/${pid}/hack.webp`, { body: evil, type: 'image/webp' });
  check('editor não grava no bucket público', a1.status >= 400);
  const a2 = await rawStorage(tk.aal2, 'POST', `object/media-private/fora-de-products/x.webp`, { body: evil, type: 'image/webp' });
  check('editor não grava fora de products/ no privado', a2.status >= 400);
  const a3 = await rawStorage(tk.aal2, 'POST', `object/media-private/${origKey}`, { body: evil, type: 'image/webp', upsert: true });
  check('editor não sobrescreve o original (sem UPDATE)', a3.status >= 400);
  const a4 = await rawStorage(tk.aal2, 'DELETE', `object/media-public`, { body: JSON.stringify({ prefixes: [w1200.path] }), type: 'application/json' });
  const stillThere = await fetch(`${URL_}/storage/v1/object/public/media-public/${w1200.path}`);
  check('editor não apaga derivado público', stillThere.status === 200, `${a4.status}`);
  const a5 = await rawStorage(tk.aal2, 'DELETE', `object/media-private`, { body: JSON.stringify({ prefixes: [origKey] }), type: 'application/json' });
  check('editor não apaga o original privado', (await rawStorage(SECRET, 'GET', `object/media-private/${origKey}`)).status === 200, `${a5.status}`);
  const a6 = await rawStorage(tk.aal2, 'POST', `object/media-private/products/${pid}/svg.svg`, { body: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), type: 'image/svg+xml' });
  check('bucket privado recusa SVG (tipo não permitido)', a6.status >= 400);
  const a7 = await rawStorage(tk.aal2, 'POST', `object/media-private/products/${pid}/grande.jpg`, { body: Buffer.alloc(51 * 1024 * 1024, 1), type: 'image/jpeg' });
  check('bucket privado recusa arquivo acima de 50 MiB', a7.status >= 400);
  const rpcEd = await (async () => { try { await gt.rpc(tk.aal2, 'publish_image', { p_image_id: imgId, p_public_path: 'products/a/b/c', p_derivatives: [{ w: 1, h: 1, format: 'webp', path: 'products/a/b/c/x.webp' }] }); return false; } catch (e) { return e instanceof UpstreamError && e.status >= 400; } })();
  check('editor não chama publish_image direto', rpcEd);
  const rpcEd2 = await (async () => { try { await gt.rpc(tk.aal2, 'unpublish_image', { p_image_id: imgId }); return false; } catch (e) { return e instanceof UpstreamError && e.status >= 400; } })();
  check('editor não chama unpublish_image direto', rpcEd2);
  const aal1Up = await rawStorage(tk.aal1, 'POST', `object/media-private/products/${pid}/aal1.webp`, { body: evil, type: 'image/webp' });
  check('sem MFA (aal1) não grava no Storage', aal1Up.status >= 400);
  const aal1Down = await rawStorage(tk.aal1, 'GET', `object/authenticated/media-private/${origKey}`);
  check('sem MFA (aal1) não lê o original', aal1Down.status >= 400);
  check('banco e público intactos após os ataques', sql(`select approved from public.product_images where id = '${imgId}'`).trim() === 't' && (await fetch(`${URL_}/storage/v1/object/public/media-public/${w1200.path}`)).status === 200);

  // ---- republicar e despublicar ------------------------------------------------------------------
  const re = await ad.call('POST', `/api/admin/images/${imgId}/approve`, {});
  const rec2 = JSON.parse(sql(`select json_build_object('path', public_path, 'derivs', derivatives) from public.product_images where id = '${imgId}'`));
  touched.public.add(rec2.path);
  check('republicar usa pasta nova', re.status === 200 && rec2.path !== rec.path);
  check('arquivos da publicação anterior foram removidos', (await fetch(`${URL_}/storage/v1/object/public/media-public/${w1200.path}`)).status >= 400);
  const un = await ad.call('POST', `/api/admin/images/${imgId}/unapprove`, {});
  const rec3 = sql(`select approved::text || '/' || coalesce(public_path,'null') || '/' || coalesce(derivatives::text,'null') from public.product_images where id = '${imgId}'`).trim();
  check('despublicar: banco limpo', un.status === 200 && rec3 === 'false/null/null', rec3);
  const w2 = rec2.derivs.find((d) => d.format === 'webp' && d.w === 1200);
  check('despublicar: arquivos públicos removidos', (await fetch(`${URL_}/storage/v1/object/public/media-public/${w2.path}`)).status >= 400);
  check('despublicada: prévia publicada → 404', (await ed.get(`/api/admin/images/${imgId}/file?v=published`)).status === 404);

  // ---- excluir -----------------------------------------------------------------------------------
  const early = await rawStorage(tk.aal2, 'DELETE', 'object/media-private', { body: JSON.stringify({ prefixes: [origKey] }), type: 'application/json' });
  check('original de foto cadastrada segue protegido', (await rawStorage(SECRET, 'GET', `object/media-private/${origKey}`)).status === 200, `${early.status}`);
  check('editor não exclui foto', (await ed.call('DELETE', `/api/admin/images/${imgId}`)).status === 403);
  const del = await ad.call('DELETE', `/api/admin/images/${imgId}`);
  check('administrador exclui a foto', del.status === 200 && sql(`select count(*) from public.product_images where id = '${imgId}'`).trim() === '0', `${del.status}`);
  check('arquivo original removido do bucket privado', (await rawStorage(SECRET, 'GET', `object/media-private/${origKey}`)).status >= 400);
} catch (e) {
  check('execução sem exceção', false, String(e?.stack ?? e).slice(0, 400));
} finally {
  await app?.close();
  // Limpeza (chave secreta LOCAL): objetos de teste e dados.
  for (const bucket of ['private', 'public']) {
    for (const prefix of touched[bucket]) {
      try {
        const ls = await rawStorage(SECRET, 'POST', `object/list/media-${bucket}`, { body: JSON.stringify({ prefix }), type: 'application/json' });
        const files = (await ls.json()).map((o) => `${prefix}/${o.name}`);
        if (files.length) await rawStorage(SECRET, 'DELETE', `object/media-${bucket}`, { body: JSON.stringify({ prefixes: files }), type: 'application/json' });
      } catch { /* best effort */ }
    }
  }
  try { sql(`delete from public.products where slug like 'e2e-${tag}%'`); } catch { /* best effort */ }
  for (const u of Object.values(users)) await adminApi(`/auth/v1/admin/users/${u.id}`, 'DELETE').catch(() => {});
  console.log('dados de teste removidos');
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} verificações passaram`);
process.exit(failed.length ? 1 : 0);
