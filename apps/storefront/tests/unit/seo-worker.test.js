import assert from 'node:assert/strict';
import { test } from 'node:test';
import { productJsonLd, productMeta, productSlug, sitemapXml } from '../../worker/seo.js';

const base = 'https://x.supabase.co/storage/v1/object/public/media-public';
const d = (format, w, name) => ({ format, w, h: w, path: `products/p1/m1/abc/${name}` });
const payload = {
  slug: 'moletom-3-ziper',
  name: 'Moletom 3 Zíper',
  description: '  Moletom   casual <b>unissex</b> ',
  variants: [
    { mediaSetId: 'moletom-3-ziper-bege', priceCents: 15990, availability: 'in_stock' },
    { mediaSetId: 'moletom-3-ziper-bege', priceCents: 17990, availability: 'out_of_stock' },
  ],
  mediaSets: {
    'moletom-3-ziper-bege': [
      { role: 'costas', order: 2, alt: 'Costas', derivatives: [d('webp', 1200, 'w1200.webp')] },
      { role: 'exposicao', order: 5, alt: 'Frente bege', derivatives: [d('webp', 1200, 'w1200.webp'), d('jpeg', 768, 'w768.jpg')] },
    ],
  },
};

test('slug do link: só formato válido', () => {
  assert.equal(productSlug(new URLSearchParams('produto=moletom-gola')), 'moletom-gola');
  assert.equal(productSlug(new URLSearchParams('produto=<script>')), null);
  assert.equal(productSlug(new URLSearchParams('')), null);
});

test('produto → título, descrição com menor preço e foto de capa em JPEG', () => {
  const m = productMeta(payload, base);
  assert.equal(m.title, 'Moletom 3 Zíper | RAMAZZONI — THE GALLERY');
  assert.equal(m.description, 'Moletom casual <b>unissex</b>. A partir de R$ 159,90.');
  assert.equal(m.url, 'https://ramazzoni.com.br/?produto=moletom-3-ziper');
  assert.equal(m.image.url, `${base}/products/p1/m1/abc/w768.jpg`);
  assert.equal(m.image.alt, 'Frente bege');
  assert.equal(m.inStock, true);
});

test('produto inválido ou caminho de foto estranho não vira meta', () => {
  assert.equal(productMeta({ slug: 'X Y', name: 'a' }, base), null);
  const bad = { ...payload, mediaSets: { 'moletom-3-ziper-bege': [{ role: 'exposicao', alt: 'a', derivatives: [{ format: 'jpeg', w: 1, h: 1, path: 'https://evil/x.jpg' }] }] } };
  assert.equal(productMeta(bad, base).image, null);
});

test('dados do Google não conseguem fechar a tag <script>', () => {
  const json = productJsonLd(productMeta({ ...payload, name: 'Peça </script><script>alert(1)' }, base));
  assert.ok(!json.includes('<'));
  const parsed = JSON.parse(json);
  assert.equal(parsed.offers.price, '159.90');
  assert.equal(parsed.offers.priceCurrency, 'BRL');
});

test('mapa do site: início, produtos válidos e privacidade', () => {
  const x = sitemapXml([{ slug: 'moletom-gola', published_at: '2026-12-28T12:00:00Z' }, { slug: 'a&b' }]);
  assert.match(x, /<loc>https:\/\/ramazzoni.com.br\/<\/loc>/);
  assert.match(x, /\?produto=moletom-gola<\/loc><lastmod>2026-12-28<\/lastmod>/);
  assert.ok(!x.includes('a&b'));
  assert.match(x, /privacidade.html/);
});

test('sem cadeado (http://) vai para https:// com o mesmo caminho', async () => {
  const { default: worker } = await import('../../worker/index.js');
  const res = await worker.fetch(new Request('http://ramazzoni.com.br/?produto=moletom-gola'), {});
  assert.equal(res.status, 301);
  assert.equal(res.headers.get('location'), 'https://ramazzoni.com.br/?produto=moletom-gola');
});
