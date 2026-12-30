import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PRODUCTS, applyRemoteProducts } from '../../src/data/products.js';
import { buildRemoteStationMap, loadCatalogWithRetry, loadRemoteCatalog, mapMedia, mapRemoteProduct, mediaUrl, sortSizes } from '../../src/data/CatalogService.js';

const BASE = 'http://127.0.0.1:54321/storage/v1/object/public/media-public';
const dir = 'products/aaa/bbb/ccc111';
const derivs = [
  { w: 240, h: 320, format: 'webp', path: `${dir}/w240.webp` },
  { w: 480, h: 640, format: 'webp', path: `${dir}/w480.webp` },
  { w: 768, h: 1024, format: 'webp', path: `${dir}/w768.webp` },
  { w: 1200, h: 1600, format: 'webp', path: `${dir}/w1200.webp` },
  { w: 768, h: 1024, format: 'jpeg', path: `${dir}/w768.jpg` },
];
const payload = () => ({
  id: 'p1', slug: 'camisa-teste', name: 'Camisa de Teste', collection: 'Série', shortDescription: 'curta', description: 'longa',
  composition: null, origin: null, care: ['Lavar à mão'], currency: 'BRL',
  sizeGuide: { unit: 'cm', columns: [{ key: 'size', label: 'Tam.' }, { key: 'chest', label: 'Tórax' }], rows: [{ size: 'M', chest: '100' }] },
  variants: [
    { sku: 'CT-P-M', colorId: 'preto', colorName: 'Preto', swatch: '#111111', size: 'M', priceCents: 19900, compareAtPriceCents: null, availability: 'in_stock', mediaSetId: 'camisa-teste-preto' },
    { sku: 'CT-P-G', colorId: 'preto', colorName: 'Preto', swatch: '#111111', size: 'G', priceCents: 19900, compareAtPriceCents: null, availability: 'out_of_stock', mediaSetId: 'camisa-teste-preto' },
  ],
  mediaSets: { 'camisa-teste-preto': [{ id: 'i1', role: 'exposicao', alt: 'Camisa preta', path: dir, derivatives: derivs, width: 1500, height: 2000, order: 1 }] },
});
const base = PRODUCTS[1]; // estação 2

test('mapeia a projeção pública para o formato da loja, com URLs só do bucket público', () => {
  const p = mapRemoteProduct(payload(), base, BASE);
  assert.equal(p.stationIndex, base.stationIndex);
  assert.equal(p.gallerySide, base.gallerySide);
  assert.equal(p.name, 'Camisa de Teste');
  assert.deepEqual(p.sizes, ['M', 'G']);
  assert.equal(p.variants[1].availability, 'unavailable');
  assert.equal(p.variants[0].availability, 'available');
  assert.equal(p.priceCents, 19900);
  assert.equal(p.isProvisionalPrice, false);
  const m = p.mediaSets['camisa-teste-preto'][0];
  assert.equal(m.thumbSrc, `${BASE}/${dir}/w240.webp`);
  assert.equal(m.threeStandardSrc, `${BASE}/${dir}/w768.webp`);
  assert.equal(m.threeHighSrc, `${BASE}/${dir}/w1200.webp`);
  assert.equal(m.fallbackSrc, `${BASE}/${dir}/w768.jpg`);
  assert.match(m.srcsetWebp, /w480\.webp 480w, .*w768\.webp 768w/);
  assert.equal(p.sizeGuideTable.rows[0].chest, '100');
  for (const k of ['thumbSrc', 'threeCompactSrc', 'threeStandardSrc', 'threeHighSrc', 'fallbackSrc', 'zoomSrc']) assert.ok(m[k].startsWith(BASE), k);
});

test('descarta dados inválidos em vez de exibir lixo (preço nulo, cor sem foto, caminho malicioso)', () => {
  const semPreco = payload(); semPreco.variants[0].priceCents = null;
  assert.equal(mapRemoteProduct(semPreco, base, BASE), null, 'preço nulo nunca vira R$ 0,00');
  const semFoto = payload(); semFoto.mediaSets = {};
  assert.equal(mapRemoteProduct(semFoto, base, BASE), null);
  const evil = payload(); evil.mediaSets['camisa-teste-preto'][0].derivatives = [{ w: 768, h: 1024, format: 'webp', path: '../../etc/passwd' }, { w: 1, h: 1, format: 'webp', path: 'https://evil.example/x.webp' }];
  assert.equal(mapRemoteProduct(evil, base, BASE), null, 'caminho fora do padrão é ignorado');
  const semAlt = payload(); semAlt.mediaSets['camisa-teste-preto'][0].alt = '   ';
  assert.equal(mapRemoteProduct(semAlt, base, BASE), null, 'foto sem texto alternativo não é exibida');
  assert.equal(mapRemoteProduct(null, base, BASE), null);
  assert.equal(mapRemoteProduct({ ...payload(), slug: 'Slug Inválido!' }, base, BASE), null);
  assert.equal(mediaUrl(BASE, 'products/a/b/c/../x.webp'), null);
  assert.equal(mapMedia({ id: 'x', derivatives: 'nope' }, BASE, 0), null);
});

test('payload com HTML não é interpretado: o texto segue como string literal', () => {
  const p = payload(); p.name = '<img src=x onerror=alert(1)>';
  const out = mapRemoteProduct(p, base, BASE);
  assert.equal(out.name, '<img src=x onerror=alert(1)>', 'mantido como texto; a interface usa textContent');
});

test('une galeria e catálogo por slug; estação sem produto publicado fica de fora', () => {
  const map = buildRemoteStationMap(
    [{ station: 2, payload: { slug: 'camisa-teste' } }, { station: 3, payload: { slug: 'nao-publicado' } }, { station: 9, payload: { slug: 'camisa-teste' } }],
    [{ payload: payload() }], [...PRODUCTS], BASE);
  assert.deepEqual(Object.keys(map), ['2']);
});

test('loadRemoteCatalog: usa só chave publicável, GET, sem credenciais; falhas voltam vazio', async () => {
  const calls = [];
  const ok = async (url, init) => {
    calls.push({ url, init });
    return { ok: true, json: async () => (url.includes('public_gallery') ? [{ station: 2, payload: { slug: 'camisa-teste' } }] : [{ payload: payload() }]) };
  };
  const out = await loadRemoteCatalog({ supabaseUrl: 'http://127.0.0.1:54321/', publishableKey: 'pk', baseProducts: [...PRODUCTS], fetchImpl: ok });
  assert.deepEqual(Object.keys(out), ['2']);
  assert.equal(calls.length, 2);
  for (const c of calls) {
    assert.match(c.url, /^http:\/\/127\.0\.0\.1:54321\/rest\/v1\/public_(gallery|catalog)\?/);
    assert.equal(c.init.credentials, 'omit');
    assert.equal(c.init.headers.apikey, 'pk');
    assert.equal(c.init.method, undefined);
  }
  const boom = async () => { throw new Error('rede'); };
  assert.deepEqual(await loadRemoteCatalog({ supabaseUrl: 'http://127.0.0.1:54321', publishableKey: 'pk', baseProducts: [...PRODUCTS], fetchImpl: boom }), {});
  const bad = async () => ({ ok: false, json: async () => ({}) });
  assert.deepEqual(await loadRemoteCatalog({ supabaseUrl: 'http://127.0.0.1:54321', publishableKey: 'pk', baseProducts: [...PRODUCTS], fetchImpl: bad }), {});
  assert.deepEqual(await loadRemoteCatalog({ supabaseUrl: 'javascript:alert(1)', publishableKey: 'pk', baseProducts: [...PRODUCTS], fetchImpl: ok }), {});
  assert.deepEqual(await loadRemoteCatalog({ supabaseUrl: '', publishableKey: '', baseProducts: [...PRODUCTS], fetchImpl: ok }), {});
});

test('applyRemoteProducts troca só a estação indicada', () => {
  const before = [...PRODUCTS];
  const p = mapRemoteProduct(payload(), PRODUCTS[1], BASE);
  assert.equal(applyRemoteProducts({ 2: p }), 1);
  assert.equal(PRODUCTS[1].slug, 'camisa-teste');
  assert.equal(PRODUCTS[0].id, before[0].id);
  assert.equal(PRODUCTS.length, 5);
  PRODUCTS[1] = before[1]; // restaura para os demais testes
});

test('tamanhos aparecem do menor para o maior, e não em ordem alfabética', () => {
  assert.deepEqual(sortSizes(['G', 'GG', 'M', 'P']), ['P', 'M', 'G', 'GG']);
  assert.deepEqual(sortSizes(['42', '38', '100', '40']), ['38', '40', '42', '100']);
  assert.deepEqual(sortSizes(['Único', 'gg', 'PP']), ['PP', 'gg', 'Único']);
  const p = payload();
  p.variants = ['G', 'GG', 'M', 'P'].map((size) => ({ ...p.variants[0], size, sku: `T-${size}` }));
  const base = { stationIndex: 1, stationCode: '01', gallerySide: 'left' };
  assert.deepEqual(mapRemoteProduct(p, base, 'https://x.supabase.co/storage/v1/object/public/media-public/')?.sizes, ['P', 'M', 'G', 'GG']);
});

test('internet lenta: strict devolve null na falha e a loja tenta de novo com mais paciência', async () => {
  const boom = async () => { throw new Error('rede'); };
  assert.equal(await loadRemoteCatalog({ supabaseUrl: 'http://127.0.0.1:54321', publishableKey: 'pk', baseProducts: [...PRODUCTS], fetchImpl: boom, strict: true }), null);
  const bad = async () => ({ ok: false, json: async () => ({}) });
  assert.equal(await loadRemoteCatalog({ supabaseUrl: 'http://127.0.0.1:54321', publishableKey: 'pk', baseProducts: [...PRODUCTS], fetchImpl: bad, strict: true }), null);

  let tries = 0;
  const retries = [];
  const flaky = async (url) => {
    if (url.includes('public_gallery')) tries += 1;
    if (tries < 3) throw new Error('lenta');
    return { ok: true, json: async () => (url.includes('public_gallery') ? [{ station: 2, payload: { slug: 'camisa-teste' } }] : [{ payload: payload() }]) };
  };
  const out = await loadCatalogWithRetry({ supabaseUrl: 'http://127.0.0.1:54321', publishableKey: 'pk', baseProducts: [...PRODUCTS], fetchImpl: flaky, wait: async () => {}, onRetry: (n) => retries.push(n) });
  assert.deepEqual(Object.keys(out), ['2']);
  assert.deepEqual(retries, [1, 2]);

  const never = await loadCatalogWithRetry({ supabaseUrl: 'http://127.0.0.1:54321', publishableKey: 'pk', baseProducts: [...PRODUCTS], fetchImpl: boom, wait: async () => {} });
  assert.equal(never, null, 'depois de todas as tentativas: null (nunca as peças de exemplo)');
});

test('cor principal do painel vira a primeira (a loja abre nela)', () => {
  const two = () => {
    const p = payload();
    p.variants.unshift({ sku: 'CT-B-M', colorId: 'bege', colorName: 'Bege', swatch: '#d8c3a5', size: 'M', priceCents: 19900, compareAtPriceCents: null, availability: 'in_stock', mediaSetId: 'camisa-teste-bege' });
    p.mediaSets['camisa-teste-bege'] = [{ id: 'i2', role: 'exposicao', alt: 'Camisa bege', path: dir, derivatives: derivs, width: 1500, height: 2000, order: 1 }];
    return p;
  };
  assert.equal(mapRemoteProduct(two(), base, BASE).colors[0].id, 'bege', 'sem escolha: como veio');
  assert.deepEqual(mapRemoteProduct({ ...two(), featuredColorId: 'preto' }, base, BASE).colors.map((c) => c.id), ['preto', 'bege']);
  assert.equal(mapRemoteProduct({ ...two(), featuredColorId: 'azul' }, base, BASE).colors[0].id, 'bege', 'cor inexistente é ignorada');
});
