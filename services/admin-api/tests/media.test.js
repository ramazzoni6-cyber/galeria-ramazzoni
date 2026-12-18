import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import sharp from 'sharp';
import { GOOD_CODE, createClock, startApp, startMockUpstream } from './helpers.js';

const PASS = 'senha-de-teste-123';
const PID = '11111111-1111-4111-8111-111111111111';
const open = [];

async function setup(env = {}) {
  const clock = createClock();
  const up = await startMockUpstream(clock);
  const app = await startApp({ upstream: up, clock, env });
  open.push(up, app);
  up.addUser('editor@teste.invalid', { role: 'editor', withFactor: true });
  up.addUser('admin@teste.invalid', { role: 'admin', withFactor: true });
  up.db = fakeDb(up);
  return { up, app };
}
afterEach(async () => { while (open.length) await open.pop().close(); });

async function session(app, email) {
  const l = await app.call('POST', '/api/auth/login', { body: { email, password: PASS } });
  const v = await app.call('POST', '/api/auth/mfa/verify', { body: { code: GOOD_CODE }, cookie: app.cookieOf(l), csrf: l.json.csrfToken });
  const cookie = app.cookieOf(v);
  const csrf = v.json.csrfToken;
  return {
    cookie, csrf,
    call: (method, path, body) => app.call(method, path, { body, cookie, csrf }),
    upload: (query, buf, type = 'image/jpeg', extra = {}) => app.call('POST', `/api/admin/products/${PID}/images?${query}`, { raw: buf, json: false, headers: { 'Content-Type': type }, cookie, csrf, ...extra }),
  };
}

// Banco simulado só para product_images/variantes (o que o fluxo de mídia consulta).
function fakeDb(up) {
  const db = { images: [], variantColors: ['preto', 'branco'], seq: 0 };
  up.restReply = (e) => {
    const [path, qs = ''] = e.path.split('?');
    const q = new URLSearchParams(qs);
    if (path === 'product_variants') return { status: 200, data: db.variantColors.map((c) => ({ color_id: c })) };
    if (path === 'product_images' && e.method === 'GET') {
      let rows = [...db.images];
      if (q.get('id')) rows = rows.filter((r) => `eq.${r.id}` === q.get('id'));
      if (q.get('product_id')) rows = rows.filter((r) => `eq.${r.product_id}` === q.get('product_id'));
      rows.sort((a, b) => b.sort_order - a.sort_order);
      return { status: 200, data: rows };
    }
    if (path === 'product_images' && e.method === 'POST') {
      const row = { id: `00000000-0000-4000-8000-${String(++db.seq).padStart(12, '0')}`, is_exhibition_cover: false, approved: false, public_path: null, derivatives: null, created_at: 'now', ...e.body };
      db.images.push(row);
      return { status: 201, data: [row] };
    }
    if (path === 'product_images' && e.method === 'PATCH') {
      const id = q.get('id')?.replace('eq.', '');
      const row = db.images.find((r) => r.id === id);
      if (!row) return { status: 200, data: [] };
      Object.assign(row, e.body);
      if ('alt' in e.body || 'role' in e.body) row.approved = false; // gatilho do banco
      return { status: 200, data: [row] };
    }
    if (path === 'rpc/publish_image') {
      if (db.failPublish) return { status: 400, data: { code: '22023', message: 'x' } };
      const row = db.images.find((r) => r.id === e.body.p_image_id);
      Object.assign(row, { approved: true, public_path: e.body.p_public_path, derivatives: e.body.p_derivatives });
      return { status: 204 };
    }
    if (path === 'rpc/unpublish_image') {
      const row = db.images.find((r) => r.id === e.body.p_image_id);
      Object.assign(row, { approved: false, public_path: null, derivatives: null });
      return { status: 204 };
    }
    if (path === 'rpc/delete_image') {
      if (db.lastPhoto) return { status: 400, data: { code: '22023', message: 'color_would_lose_photo' } };
      db.images = db.images.filter((r) => r.id !== e.body.p_image_id);
      return { status: 204 };
    }
    return { status: 200, data: [] };
  };
  return db;
}

const jpeg = (w = 900, h = 1200, opts = {}) => sharp({ create: { width: w, height: h, channels: 3, background: { r: 120, g: 30, b: 30 } } }).jpeg(opts).toBuffer();
const Q = 'colorId=preto&role=exposicao&alt=Moletom%20preto%2C%20frente';
const keys = (up, bucket) => [...up.storage.keys()].filter((k) => k.startsWith(`${bucket}/`));

test('upload: grava original, miniatura e prévia no bucket PRIVADO e registra a linha', async () => {
  const { app, up } = await setup();
  const s = await session(app, 'editor@teste.invalid');
  const r = await s.upload(Q, await jpeg());
  assert.equal(r.status, 201, r.text);
  assert.equal(r.json.image.width, 900);
  assert.equal(r.json.image.height, 1200);
  assert.equal(r.json.image.published, false);
  assert.equal(r.json.aspectWarning, null);
  assert.doesNotMatch(r.text, /object_key|original\.|media-private/, 'caminho privado não vaza');
  const priv = keys(up, 'media-private');
  assert.equal(priv.length, 3);
  assert.ok(priv.some((k) => k.endsWith('/original.jpg')) && priv.some((k) => k.endsWith('/thumb-240.webp')) && priv.some((k) => k.endsWith('/preview-768.webp')));
  assert.equal(keys(up, 'media-public').length, 0, 'nada vai ao bucket público no upload');
  const row = up.db.images[0];
  assert.match(row.object_key, new RegExp(`^products/${PID}/[0-9a-f-]{36}/original\\.jpg$`), 'nome interno aleatório, sem nome do cliente');
  assert.equal(row.sort_order, 1);
  assert.equal(row.approved, false);
});

test('upload: miniatura e prévia são WebP 240/768 de largura, sem ampliar', async () => {
  const { app, up } = await setup();
  const s = await session(app, 'editor@teste.invalid');
  await s.upload(Q, await jpeg(2400, 3200));
  const thumb = up.storage.get(keys(up, 'media-private').find((k) => k.endsWith('thumb-240.webp')));
  const prev = up.storage.get(keys(up, 'media-private').find((k) => k.endsWith('preview-768.webp')));
  assert.deepEqual([(await sharp(thumb.buf).metadata()).width, (await sharp(thumb.buf).metadata()).height], [240, 320]);
  assert.deepEqual([(await sharp(prev.buf).metadata()).width, (await sharp(prev.buf).metadata()).height], [768, 1024]);
});

test('upload: orientação EXIF é aplicada às dimensões registradas', async () => {
  const { app, up } = await setup();
  const s = await session(app, 'editor@teste.invalid');
  const rotated = await sharp({ create: { width: 1200, height: 900, channels: 3, background: '#444' } }).jpeg().withMetadata({ orientation: 6 }).toBuffer();
  const r = await s.upload(Q, rotated);
  assert.equal(r.status, 201, r.text);
  assert.deepEqual([r.json.image.width, r.json.image.height], [900, 1200]);
  assert.equal(up.db.images[0].width, 900);
});

test('upload: proporção diferente de 3:4 é aceita com aviso (sem cortar)', async () => {
  const { app } = await setup();
  const s = await session(app, 'editor@teste.invalid');
  const r = await s.upload(Q, await jpeg(1000, 1000));
  assert.equal(r.status, 201);
  assert.equal(r.json.aspectWarning, 'not_3_4');
});

test('upload: PNG e WebP válidos são aceitos', async () => {
  const { app } = await setup();
  const s = await session(app, 'editor@teste.invalid');
  const png = await sharp({ create: { width: 700, height: 900, channels: 4, background: { r: 1, g: 2, b: 3, alpha: 0.5 } } }).png().toBuffer();
  const webp = await sharp({ create: { width: 700, height: 900, channels: 3, background: '#222' } }).webp().toBuffer();
  assert.equal((await s.upload(Q, png, 'image/png')).status, 201);
  assert.equal((await s.upload(Q, webp, 'image/webp')).status, 201);
});

test('upload: tipo real é conferido (assinatura + decodificação), não o nome nem o MIME declarado', async () => {
  const { app, up } = await setup();
  const s = await session(app, 'editor@teste.invalid');
  const good = await jpeg();
  const png = await sharp({ create: { width: 700, height: 900, channels: 3, background: '#222' } }).png().toBuffer();
  const cases = [
    ['HTML disfarçado de JPEG', Buffer.from('<html><script>alert(1)</script></html>'), 'image/jpeg', 415],
    ['SVG', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>'), 'image/svg+xml', 415],
    ['PNG declarado como JPEG', png, 'image/jpeg', 415],
    ['JPEG declarado como PNG', good, 'image/png', 415],
    ['GIF', Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00;', 'latin1'), 'image/gif', 415],
    ['JPEG truncado', good.subarray(0, Math.floor(good.length / 3)), 'image/jpeg', 422],
    ['cabeçalho JPEG com lixo', Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 7)]), 'image/jpeg', 422],
    ['sem Content-Type de imagem', good, 'application/octet-stream', 415],
  ];
  for (const [name, buf, type, status] of cases) {
    const r = await s.upload(Q, buf, type);
    assert.equal(r.status, status, `${name}: ${r.text}`);
  }
  assert.equal((await s.upload(Q, Buffer.alloc(0), 'image/jpeg')).status, 400, 'corpo vazio');
  assert.equal(up.storage.size, 0, 'nada foi gravado');
  assert.equal(up.db.images.length, 0);
});

test('upload: imagem pequena demais e corpo acima do limite', async () => {
  const { app, up } = await setup();
  const s = await session(app, 'editor@teste.invalid');
  const tiny = await s.upload(Q, await jpeg(300, 400));
  assert.equal(tiny.status, 422);
  assert.equal(tiny.json.error, 'image_too_small');
  const big = await s.upload(Q, Buffer.alloc(16 * 1024 * 1024, 1));
  assert.equal(big.status, 413);
  assert.equal(up.storage.size, 0);
});

test('upload: parâmetros inválidos, cor inexistente e produto sem variantes', async () => {
  const { app, up } = await setup();
  const s = await session(app, 'editor@teste.invalid');
  const img = await jpeg();
  for (const q of [
    'role=exposicao&alt=x', 'colorId=preto&alt=x', 'colorId=preto&role=exposicao',
    'colorId=Preto%20Forte&role=exposicao&alt=x', 'colorId=preto&role=exposicao&alt=x&extra=1',
    'colorId=preto&role=exposicao&alt=', `colorId=preto&role=exposicao&alt=${'a'.repeat(301)}`,
    'colorId=preto&role=exposicao&alt=x&sortOrder=-1', 'colorId=preto&role=../etc&alt=x',
  ]) assert.equal((await s.upload(q, img)).status, 422, q);
  assert.equal((await s.upload('colorId=verde&role=exposicao&alt=x', img)).status, 422, 'cor sem variante');
  up.db.variantColors = [];
  assert.equal((await s.upload(Q, img)).status, 404, 'produto sem variantes');
  assert.equal(up.storage.size, 0);
});

test('upload: exige sessão, CSRF e MFA; limite por usuário', async () => {
  const { app } = await setup({ ADMIN_RL_UPLOAD_USER: '2' });
  const img = await jpeg();
  const anon = await app.call('POST', `/api/admin/products/${PID}/images?${Q}`, { raw: img, json: false, headers: { 'Content-Type': 'image/jpeg' } });
  assert.equal(anon.status, 401);
  const s = await session(app, 'editor@teste.invalid');
  const noCsrf = await app.call('POST', `/api/admin/products/${PID}/images?${Q}`, { raw: img, json: false, headers: { 'Content-Type': 'image/jpeg' }, cookie: s.cookie });
  assert.equal(noCsrf.status, 403);
  const evil = await s.upload(Q, img, 'image/jpeg', { origin: 'http://evil.example' });
  assert.equal(evil.status, 403);
  assert.equal((await s.upload(Q, img)).status, 201);
  assert.equal((await s.upload(Q, img)).status, 201);
  const limited = await s.upload(Q, img);
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers['retry-after']) > 0);
});

test('aprovar: só administrador; gera derivados sem ampliar, sem EXIF, e publica via RPC', async () => {
  const { app, up } = await setup();
  const ed = await session(app, 'editor@teste.invalid');
  const exifJpeg = await sharp({ create: { width: 1300, height: 1733, channels: 3, background: '#335577' } })
    .jpeg().withExif({ IFD0: { Copyright: 'privado-do-fotografo', Artist: 'fulano' } }).toBuffer();
  assert.ok((await sharp(exifJpeg).metadata()).exif, 'entrada tem EXIF');
  const up1 = await ed.upload(Q, exifJpeg);
  const imgId = up1.json.image.id;
  const publicBefore = keys(up, 'media-public').length;

  assert.equal((await ed.call('POST', `/api/admin/images/${imgId}/approve`, {})).status, 403);
  assert.equal(keys(up, 'media-public').length, publicBefore, 'editor não grava no bucket público');
  assert.equal(up.rest.some((e) => e.path === 'rpc/publish_image'), false);

  const ad = await session(app, 'admin@teste.invalid');
  const r = await ad.call('POST', `/api/admin/images/${imgId}/approve`, {});
  assert.equal(r.status, 200, r.text);
  const widths = r.json.derivatives.filter((d) => d.format === 'webp').map((d) => d.w);
  assert.deepEqual(widths, [240, 480, 768, 1200], 'larguras ≤ origem (1300), sem 1800');
  assert.ok(r.json.derivatives.some((d) => d.format === 'jpeg' && d.w === 768));

  const call = up.rest.find((e) => e.path === 'rpc/publish_image');
  assert.equal(call.body.p_image_id, imgId);
  assert.match(call.body.p_public_path, new RegExp(`^products/${PID}/${imgId}/[0-9a-f]{16}$`));
  const pub = keys(up, 'media-public');
  assert.equal(pub.length, 5);
  for (const d of call.body.p_derivatives) assert.ok(up.storage.has(`media-public/${d.path}`), d.path);
  for (const k of pub) {
    const m = await sharp(up.storage.get(k).buf).metadata();
    assert.equal(m.exif, undefined, `${k} sem EXIF/GPS`);
    assert.equal(m.icc, undefined, `${k} sem perfil embutido`);
  }
  const w1200 = up.storage.get(pub.find((k) => k.endsWith('w1200.webp')));
  const meta = await sharp(w1200.buf).metadata();
  assert.deepEqual([meta.width, meta.height], [1200, 1600], 'proporção preservada, sem corte');
  assert.equal(up.db.images[0].approved, true);
  assert.equal(up.db.images[0].derivatives.length, 5);
  assert.doesNotMatch(JSON.stringify(up.db.images[0].derivatives), /original|media-private/);
});

test('aprovar: imagem pequena (800 px) gera só as larguras possíveis e JPEG do tamanho original', async () => {
  const { app } = await setup();
  const ed = await session(app, 'editor@teste.invalid');
  const id = (await ed.upload(Q, await jpeg(600, 800))).json.image.id;
  const ad = await session(app, 'admin@teste.invalid');
  const r = await ad.call('POST', `/api/admin/images/${id}/approve`, {});
  assert.deepEqual(r.json.derivatives.map((d) => `${d.format}${d.w}`), ['webp240', 'webp480', 'jpeg600']);
});

test('aprovar: se a RPC falhar, os derivados enviados são removidos (nada fica público)', async () => {
  const { app, up } = await setup();
  const ed = await session(app, 'editor@teste.invalid');
  const id = (await ed.upload(Q, await jpeg())).json.image.id;
  up.db.failPublish = true;
  const ad = await session(app, 'admin@teste.invalid');
  const r = await ad.call('POST', `/api/admin/images/${id}/approve`, {});
  assert.equal(r.status, 422);
  assert.equal(keys(up, 'media-public').length, 0, 'compensação removeu os arquivos');
  assert.equal(up.db.images[0].approved, false);
});

test('republicar usa pasta nova e apaga os arquivos da publicação anterior', async () => {
  const { app, up } = await setup();
  const ed = await session(app, 'editor@teste.invalid');
  const id = (await ed.upload(Q, await jpeg())).json.image.id;
  const ad = await session(app, 'admin@teste.invalid');
  await ad.call('POST', `/api/admin/images/${id}/approve`, {});
  const first = up.db.images[0].public_path;
  await ad.call('POST', `/api/admin/images/${id}/approve`, {});
  const second = up.db.images[0].public_path;
  assert.notEqual(first, second);
  const pub = keys(up, 'media-public');
  assert.ok(pub.length > 0 && pub.every((k) => k.includes(second)), 'só a publicação nova permanece');
});

test('despublicar: RPC + remoção dos arquivos públicos; editor não pode', async () => {
  const { app, up } = await setup();
  const ed = await session(app, 'editor@teste.invalid');
  const id = (await ed.upload(Q, await jpeg())).json.image.id;
  const ad = await session(app, 'admin@teste.invalid');
  await ad.call('POST', `/api/admin/images/${id}/approve`, {});
  assert.ok(keys(up, 'media-public').length > 0);
  assert.equal((await ed.call('POST', `/api/admin/images/${id}/unapprove`, {})).status, 403);
  assert.ok(keys(up, 'media-public').length > 0, 'editor não removeu nada');
  assert.equal((await ad.call('POST', `/api/admin/images/${id}/unapprove`, {})).status, 200);
  assert.equal(keys(up, 'media-public').length, 0);
  assert.equal(up.db.images[0].approved, false);
  assert.equal(up.db.images[0].public_path, null);
});

test('excluir: apaga a foto e só os arquivos dela; editor não pode', async () => {
  const { app, up } = await setup();
  const ed = await session(app, 'editor@teste.invalid');
  const keep = (await ed.upload(Q, await jpeg())).json.image.id;
  const dup = (await ed.upload(Q, await jpeg())).json.image.id;
  const ad = await session(app, 'admin@teste.invalid');
  await ad.call('POST', `/api/admin/images/${dup}/approve`, {});
  const before = keys(up, 'media-private').length;
  assert.equal((await ed.call('DELETE', `/api/admin/images/${dup}`)).status, 403);
  assert.equal(up.db.images.length, 2);
  const r = await ad.call('DELETE', `/api/admin/images/${dup}`);
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(up.db.images.map((x) => x.id), [keep]);
  assert.equal(keys(up, 'media-public').length, 0);
  assert.equal(keys(up, 'media-private').length, before / 2, 'os arquivos da outra foto ficam');
  assert.ok(up.storage.has(`media-private/${up.db.images[0].object_key}`));
  assert.equal((await ad.call('DELETE', `/api/admin/images/${dup}`)).status, 404);
});

test('excluir: última foto de cor publicada é recusada e nenhum arquivo é apagado', async () => {
  const { app, up } = await setup();
  const ad = await session(app, 'admin@teste.invalid');
  const id = (await ad.upload(Q, await jpeg())).json.image.id;
  await ad.call('POST', `/api/admin/images/${id}/approve`, {});
  up.db.lastPhoto = true;
  const files = up.storage.size;
  const r = await ad.call('DELETE', `/api/admin/images/${id}`);
  assert.deepEqual([r.status, r.json.error], [409, 'color_would_lose_photo']);
  assert.equal(up.storage.size, files);
});

test('visualização protegida: thumb/prévia/publicada passam pelo BFF, sem cache e sem URL de storage', async () => {
  const { app } = await setup();
  const ed = await session(app, 'editor@teste.invalid');
  const id = (await ed.upload(Q, await jpeg())).json.image.id;
  const t = await app.call('GET', `/api/admin/images/${id}/file?v=thumb`, { cookie: ed.cookie });
  assert.equal(t.status, 200);
  assert.equal(t.headers['content-type'], 'image/webp');
  assert.equal(t.headers['cache-control'], 'no-store');
  assert.equal(t.headers['x-content-type-options'], 'nosniff');
  assert.equal((await app.call('GET', `/api/admin/images/${id}/file`, { cookie: ed.cookie })).status, 200, 'padrão = prévia');
  assert.equal((await app.call('GET', `/api/admin/images/${id}/file?v=original`, { cookie: ed.cookie })).status, 422, 'original não é servido');
  assert.equal((await app.call('GET', `/api/admin/images/${id}/file?v=published`, { cookie: ed.cookie })).status, 404, 'ainda não publicada');
  assert.equal((await app.call('GET', `/api/admin/images/${id}/file?v=thumb`, {})).status, 401);
  const ad = await session(app, 'admin@teste.invalid');
  await ad.call('POST', `/api/admin/images/${id}/approve`, {});
  const p = await app.call('GET', `/api/admin/images/${id}/file?v=published`, { cookie: ed.cookie });
  assert.equal(p.status, 200);
  assert.equal(p.headers['content-type'], 'image/webp');
  assert.equal((await app.call('GET', '/api/admin/images/nao-uuid/file', { cookie: ed.cookie })).status, 400);
});

test('listagem não expõe object_key; PATCH valida campos e avisa que a aprovação caiu', async () => {
  const { app } = await setup();
  const ed = await session(app, 'editor@teste.invalid');
  const id = (await ed.upload(Q, await jpeg())).json.image.id;
  const ad = await session(app, 'admin@teste.invalid');
  await ad.call('POST', `/api/admin/images/${id}/approve`, {});
  const list = await ed.call('GET', `/api/admin/products/${PID}/images`);
  assert.equal(list.status, 200);
  assert.equal(list.json.images[0].published, true);
  assert.doesNotMatch(list.text, /object_key|original|media-/);
  for (const body of [{}, { approved: true }, { publicPath: 'x' }, { objectKey: 'x' }, { alt: '' }, { sortOrder: -1 }, { isExhibitionCover: 'sim' }]) {
    assert.equal((await ed.call('PATCH', `/api/admin/images/${id}`, body)).status, 422, JSON.stringify(body));
  }
  const r = await ed.call('PATCH', `/api/admin/images/${id}`, { alt: 'Novo texto alternativo' });
  assert.equal(r.status, 200);
  assert.equal(r.json.image.approved, false, 'editar o alt invalida a aprovação');
  assert.equal(r.json.image.published, false);
});

test('ordenação: reordena só imagens do produto, sem repetição', async () => {
  const { app, up } = await setup();
  const ed = await session(app, 'editor@teste.invalid');
  const ids = [];
  for (let i = 0; i < 3; i += 1) ids.push((await ed.upload(Q, await jpeg())).json.image.id);
  const r = await ed.call('PUT', `/api/admin/products/${PID}/images/order`, { ids: [ids[2], ids[0], ids[1]] });
  assert.equal(r.status, 200);
  assert.deepEqual(ids.map((id) => up.db.images.find((x) => x.id === id).sort_order), [2, 3, 1]);
  const foreign = '99999999-9999-4999-8999-999999999999';
  assert.equal((await ed.call('PUT', `/api/admin/products/${PID}/images/order`, { ids: [ids[0], foreign] })).status, 422);
  assert.equal((await ed.call('PUT', `/api/admin/products/${PID}/images/order`, { ids: [ids[0], ids[0]] })).status, 422);
  assert.equal((await ed.call('PUT', `/api/admin/products/${PID}/images/order`, { ids: [] })).status, 422);
});

test('aal1 e anônimo não acessam rotas de mídia', async () => {
  const { app, up } = await setup();
  const l = await app.call('POST', '/api/auth/login', { body: { email: 'editor@teste.invalid', password: PASS } });
  const cookie = app.cookieOf(l);
  assert.equal((await app.call('GET', `/api/admin/products/${PID}/images`, { cookie })).status, 403);
  assert.equal((await app.call('GET', `/api/admin/images/${PID}/file`, { cookie })).status, 403);
  assert.equal((await app.call('GET', `/api/admin/products/${PID}/images`, {})).status, 401);
  assert.equal(up.storage.size, 0);
});
