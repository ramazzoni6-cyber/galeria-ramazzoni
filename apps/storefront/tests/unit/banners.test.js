import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LINK_RE, loadBanners, mapBanner } from '../../src/data/BannerService.js';

const ID = '0b6f9c1e-2a7d-4c3b-9e8f-1a2b3c4d5e6f';
const d = (w, format = 'webp') => ({ w, h: Math.round(w / 3), format, path: `banners/${ID}/w${w}.${format === 'webp' ? 'webp' : 'jpg'}` });
const BASE = 'https://x.supabase.co/storage/v1/object/public/media-public';

test('banner: monta srcset, imagem de reserva e link seguro', () => {
  const b = mapBanner({ id: ID, alt: ' Coleção nova ', link: 'https://instagram.com/ramazzoni', derivatives: [d(1600), d(640), d(1200, 'jpeg')] }, BASE);
  assert.equal(b.alt, 'Coleção nova');
  assert.equal(b.width, 1600);
  assert.equal(b.srcsetWebp, `${BASE}/banners/${ID}/w640.webp 640w, ${BASE}/banners/${ID}/w1600.webp 1600w`);
  assert.equal(b.fallbackSrc, `${BASE}/banners/${ID}/w1200.jpg`);
  assert.equal(b.external, true);
  assert.equal(mapBanner({ id: ID, alt: 'x', link: '/?mode=3d', derivatives: [d(640)] }, BASE).external, false);
});

test('banner: descarta link perigoso, caminho estranho e banner sem descrição', () => {
  for (const link of ['javascript:alert(1)', '//evil.example', 'http://x.example', '/\\evil']) {
    assert.equal(mapBanner({ id: ID, alt: 'x', link, derivatives: [d(640)] }, BASE).link, null, link);
  }
  assert.equal(mapBanner({ id: ID, alt: 'x', derivatives: [{ w: 640, h: 200, format: 'webp', path: '../segredo.webp' }] }, BASE), null);
  assert.equal(mapBanner({ id: ID, alt: '', derivatives: [d(640)] }, BASE), null);
  assert.ok(LINK_RE.test('/privacidade'));
});

test('banner: lê só os ativos e não quebra a loja se o servidor falhar', async () => {
  let url = '';
  const rows = [{ id: ID, alt: 'A', link: null, derivatives: [d(640)] }, { id: 'x', alt: 'B', derivatives: [] }];
  const list = await loadBanners({ supabaseUrl: 'https://x.supabase.co', publishableKey: 'pk', fetchImpl: async (u) => { url = u; return { ok: true, json: async () => rows }; } });
  assert.match(url, /site_banners\?.*active=eq\.true/);
  assert.equal(list.length, 1);
  assert.deepEqual(await loadBanners({ supabaseUrl: 'https://x.supabase.co', publishableKey: 'pk', fetchImpl: async () => { throw new Error('rede'); } }), []);
  assert.deepEqual(await loadBanners({ supabaseUrl: '', publishableKey: 'pk' }), []);
});
