import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import sharp from 'sharp';
import { checkSvg } from '../src/image.js';
import { LINK_RE } from '../src/banners.js';
import { GOOD_CODE, createClock, startApp, startMockUpstream } from './helpers.js';

const PASS = 'senha-de-teste-123';
const open = [];
afterEach(async () => { while (open.length) await open.pop().close(); });

async function setup() {
  const clock = createClock();
  const up = await startMockUpstream(clock);
  const app = await startApp({ upstream: up, clock });
  open.push(up, app);
  up.addUser('editor@teste.invalid', { role: 'editor', withFactor: true });
  up.addUser('admin@teste.invalid', { role: 'admin', withFactor: true });
  const db = { banners: [] };
  up.restReply = (e) => {
    const [path] = e.path.split('?');
    if (path === 'site_banners' && e.method === 'GET') return { status: 200, data: db.banners };
    if (path === 'rpc/create_banner') {
      if (db.banners.length >= 10) return { status: 400, data: { code: '22023', message: 'too_many_banners' } };
      db.banners.push({ id: e.body.p_id, alt: e.body.p_alt, link: e.body.p_link || null, sort_order: db.banners.length, active: true,
        width: e.body.p_width, height: e.body.p_height, source_type: e.body.p_source_type, derivatives: e.body.p_derivatives });
      return { status: 200, data: e.body.p_id };
    }
    if (path === 'rpc/update_banner') {
      const b = db.banners.find((x) => x.id === e.body.p_id);
      if (!b) return { status: 400, data: { code: 'P0002', message: 'banner_not_found' } };
      Object.assign(b, { alt: e.body.p_alt, link: e.body.p_link || null, sort_order: e.body.p_sort_order, active: e.body.p_active });
      return { status: 204 };
    }
    if (path === 'rpc/delete_banner') {
      const b = db.banners.find((x) => x.id === e.body.p_id);
      if (!b) return { status: 400, data: { code: 'P0002', message: 'banner_not_found' } };
      db.banners = db.banners.filter((x) => x !== b);
      return { status: 200, data: b.derivatives };
    }
    return { status: 200, data: [] };
  };
  return { up, app, db };
}

async function session(app, email) {
  const l = await app.call('POST', '/api/auth/login', { body: { email, password: PASS } });
  const v = await app.call('POST', '/api/auth/mfa/verify', { body: { code: GOOD_CODE }, cookie: app.cookieOf(l), csrf: l.json.csrfToken });
  const cookie = app.cookieOf(v);
  const csrf = v.json.csrfToken;
  return {
    call: (method, path, body) => app.call(method, path, { body, cookie, csrf }),
    upload: (query, buf, type) => app.call('POST', `/api/admin/banners?${query}`, { raw: buf, json: false, headers: { 'Content-Type': type }, cookie, csrf }),
  };
}

const png = (w = 1600, h = 500) => sharp({ create: { width: w, height: h, channels: 4, background: { r: 20, g: 20, b: 20, alpha: 0.5 } } }).png().toBuffer();
const jpeg = (w = 1600, h = 500) => sharp({ create: { width: w, height: h, channels: 3, background: { r: 200, g: 160, b: 90 } } }).jpeg().toBuffer();
const svg = (inner = '<rect width="1200" height="400" fill="#111"/><text x="40" y="200" font-size="80" fill="#fff">Ramazzoni</text>') =>
  Buffer.from(`<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="400" viewBox="0 0 1200 400">${inner}</svg>`);
const keys = (up) => [...up.storage.keys()].filter((k) => k.startsWith('media-public/banners/'));

test('banner PNG, JPEG e SVG viram WebP + JPEG no bucket público', async () => {
  const { app, up, db } = await setup();
  const s = await session(app, 'admin@teste.invalid');
  for (const [buf, type, kind] of [[await png(), 'image/png', 'png'], [await jpeg(), 'image/jpeg', 'jpeg'], [svg(), 'image/svg+xml', 'svg']]) {
    const r = await s.upload('alt=Cole%C3%A7%C3%A3o%20nova&link=%2F%3Fmode%3D3d', buf, type);
    assert.equal(r.status, 201, r.text);
    assert.equal(r.json.banner.sourceType, kind);
  }
  assert.equal(db.banners.length, 3);
  const svgRow = db.banners.find((b) => b.source_type === 'svg');
  assert.equal(svgRow.width, 2400, 'SVG é desenhado na largura cheia');
  assert.equal(svgRow.height, 800);
  assert.ok(svgRow.derivatives.some((d) => d.w === 2400 && d.format === 'webp'));
  const files = keys(up);
  assert.ok(files.length >= 9);
  assert.ok(files.every((k) => /\.(webp|jpg)$/.test(k)), 'nenhum SVG vai para o bucket público');
  const list = await s.call('GET', '/api/admin/banners');
  assert.equal(list.json.banners.length, 3);
  assert.equal(list.json.banners[0].link, '/?mode=3d');
});

test('banner: recusa SVG perigoso, formato errado, imagem pequena e link ruim', async () => {
  const { app, up } = await setup();
  const s = await session(app, 'admin@teste.invalid');
  const bad = [
    [svg('<script>alert(1)</script>'), 'unsafe_svg'],
    [svg('<rect onload="alert(1)" width="10" height="10"/>'), 'unsafe_svg'],
    [svg('<image href="https://exemplo.invalid/x.png" width="10" height="10"/>'), 'unsafe_svg'],
    [svg('<image href="file:///etc/passwd" width="10" height="10"/>'), 'unsafe_svg'],
    [svg('<rect style="fill:url(https://exemplo.invalid/a)" width="10" height="10"/>'), 'unsafe_svg'],
    [svg('<foreignObject><div/></foreignObject>'), 'unsafe_svg'],
  ];
  for (const [buf, code] of bad) {
    const r = await s.upload('alt=Banner', buf, 'image/svg+xml');
    assert.equal(r.json?.error, code, r.text);
  }
  const ent = Buffer.from('<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]><svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><text>&x;</text></svg>');
  assert.equal((await s.upload('alt=Banner', ent, 'image/svg+xml')).json?.error, 'unsupported_banner_type');
  assert.equal((await s.upload('alt=Banner', await png(), 'image/jpeg')).status, 415, 'tipo declarado tem de bater');
  assert.equal((await s.upload('alt=Banner', await sharp({ create: { width: 1600, height: 500, channels: 3, background: '#000' } }).webp().toBuffer(), 'image/webp')).status, 415);
  assert.equal((await s.upload('alt=Banner', await png(600, 300), 'image/png')).json?.error, 'banner_too_small');
  for (const link of ['javascript:alert(1)', '//evil.example', 'http://x.example', '/\\evil.example']) {
    const r = await s.upload(`alt=Banner&link=${encodeURIComponent(link)}`, await png(), 'image/png');
    assert.equal(r.status, 422, link);
  }
  assert.equal(keys(up).length, 0, 'nada foi gravado');
});

test('banner: só administrador; editar, desligar e excluir apaga os arquivos', async () => {
  const { app, up, db } = await setup();
  const ed = await session(app, 'editor@teste.invalid');
  assert.equal((await ed.upload('alt=Banner', await png(), 'image/png')).status, 403);
  assert.equal((await ed.call('GET', '/api/admin/banners')).status, 403);
  const s = await session(app, 'admin@teste.invalid');
  const id = (await s.upload('alt=Banner%20um', await png(), 'image/png')).json.banner.id;
  const put = await s.call('PUT', `/api/admin/banners/${id}`, { alt: 'Banner editado', link: 'https://ramazzoni.com.br/', sortOrder: 3, active: false });
  assert.equal(put.status, 200, put.text);
  assert.equal(db.banners[0].active, false);
  assert.equal((await s.call('PUT', `/api/admin/banners/${id}`, { alt: 'x2', link: '//evil', sortOrder: 0, active: true })).status, 422);
  const prev = await app.call('GET', `/api/admin/banners/${id}/file`, {});
  assert.equal(prev.status, 401, 'prévia exige sessão');
  assert.ok(keys(up).length > 0);
  assert.equal((await s.call('DELETE', `/api/admin/banners/${id}`)).status, 200);
  assert.equal(keys(up).length, 0);
  assert.equal((await s.call('DELETE', `/api/admin/banners/${id}`)).status, 404);
});

test('banner: limite de 10', async () => {
  const { app, db } = await setup();
  const s = await session(app, 'admin@teste.invalid');
  db.banners = Array.from({ length: 10 }, (_, i) => ({ id: `b${i}` }));
  assert.equal((await s.upload('alt=Banner', await png(), 'image/png')).json?.error, 'too_many_banners');
});

test('checkSvg e LINK_RE', () => {
  assert.ok(checkSvg('<svg><defs><linearGradient id="g"/></defs><rect fill="url(#g)"/><use href="#g"/></svg>'));
  assert.ok(!checkSvg('<svg><use href=x/></svg>'));
  assert.ok(!checkSvg('<svg><style>@import "x.css";</style></svg>'));
  assert.ok(LINK_RE.test('/'));
  assert.ok(LINK_RE.test('/privacidade?x=1#a'));
  assert.ok(LINK_RE.test('https://instagram.com/ramazzoni'));
  for (const bad of ['//x', '/\\x', 'http://x', 'https://', 'javascript:x', 'mailto:a@b', ' /x']) assert.ok(!LINK_RE.test(bad), bad);
});
