// Funções puras do servidor da loja (sem dependência do Cloudflare, para testar no Node).
// Montam os textos de compartilhamento de um produto, o mapa do site e os dados para o Google.

export const SITE = 'https://ramazzoni.com.br';
export const SITE_NAME = 'RAMAZZONI — THE GALLERY';
const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const PATH_RE = /^products\/[A-Za-z0-9_-]{1,80}\/[A-Za-z0-9_-]{1,80}\/[A-Za-z0-9_-]{1,40}\/[A-Za-z0-9_.-]{3,80}$/;

export function productSlug(searchParams) {
  const v = searchParams.get('produto');
  return v && v.length <= 100 && SLUG_RE.test(v) ? v : null;
}

const clean = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const brl = (cents) => `R$ ${(cents / 100).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;

// Foto de capa: a de menor ordem (preferindo "exposicao") da primeira cor; JPEG quando houver (o WhatsApp
// mostra melhor), senão o maior WebP.
function coverImage(payload, mediaBase) {
  const sets = payload.mediaSets && typeof payload.mediaSets === 'object' ? payload.mediaSets : {};
  const firstSet = Array.isArray(payload.variants) ? payload.variants.find((v) => v && sets[v.mediaSetId])?.mediaSetId : null;
  const items = (sets[firstSet] ?? Object.values(sets)[0] ?? []).filter((m) => m && Array.isArray(m.derivatives));
  if (!items.length) return null;
  const pick = items.find((m) => m.role === 'exposicao') ?? [...items].sort((a, b) => (a.order ?? 99) - (b.order ?? 99))[0];
  const ok = pick.derivatives.filter((d) => d && PATH_RE.test(d.path ?? ''));
  const jpeg = ok.filter((d) => d.format === 'jpeg').sort((a, b) => b.w - a.w)[0];
  const webp = ok.filter((d) => d.format === 'webp').sort((a, b) => b.w - a.w)[0];
  const d = jpeg ?? webp;
  if (!d) return null;
  return { url: `${mediaBase}/${d.path}`, width: d.w, height: d.h, type: d.format === 'jpeg' ? 'image/jpeg' : 'image/webp', alt: clean(pick.alt, 300) };
}

// Produto publicado → textos de compartilhamento. Nada é inventado: só nome, descrição, menor preço e foto reais.
export function productMeta(payload, mediaBase) {
  if (!payload || !SLUG_RE.test(payload.slug ?? '') || !clean(payload.name, 160)) return null;
  const name = clean(payload.name, 160);
  const prices = (Array.isArray(payload.variants) ? payload.variants : [])
    .map((v) => v?.priceCents).filter((c) => Number.isInteger(c) && c > 0);
  const minPrice = prices.length ? Math.min(...prices) : null;
  const inStock = (payload.variants ?? []).some((v) => v && v.availability !== 'out_of_stock');
  const text = clean(payload.shortDescription, 200) || clean(payload.description, 200);
  const sentence = text && !/[.!?…]$/.test(text) ? `${text}.` : text;
  const description = [sentence, minPrice ? `A partir de ${brl(minPrice)}.` : ''].filter(Boolean).join(' ').slice(0, 300)
    || `${name} — ${SITE_NAME}.`;
  return {
    slug: payload.slug,
    name,
    title: `${name} | ${SITE_NAME}`,
    description,
    url: `${SITE}/?produto=${payload.slug}`,
    image: coverImage(payload, mediaBase),
    minPrice,
    inStock,
  };
}

// Dados estruturados (schema.org/Product) para o Google mostrar nome, foto e preço nos resultados.
// "<" vira \u003c para o texto nunca fechar a tag <script>.
export function productJsonLd(meta) {
  const data = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: meta.name,
    description: meta.description,
    url: meta.url,
    brand: { '@type': 'Brand', name: 'RAMAZZONI' },
    ...(meta.image ? { image: [meta.image.url] } : {}),
    ...(meta.minPrice ? {
      offers: {
        '@type': 'Offer',
        url: meta.url,
        priceCurrency: 'BRL',
        price: (meta.minPrice / 100).toFixed(2),
        availability: meta.inStock ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
      },
    } : {}),
  };
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function sitemapXml(rows) {
  const urls = [{ loc: `${SITE}/`, priority: '1.0' }];
  for (const r of rows) {
    if (!r || !SLUG_RE.test(r.slug ?? '')) continue;
    const day = typeof r.published_at === 'string' && /^\d{4}-\d{2}-\d{2}/.test(r.published_at) ? r.published_at.slice(0, 10) : null;
    urls.push({ loc: `${SITE}/?produto=${r.slug}`, lastmod: day, priority: '0.8' });
  }
  urls.push({ loc: `${SITE}/privacidade.html`, priority: '0.2' });
  const body = urls.map((u) => `  <url><loc>${xml(u.loc)}</loc>${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ''}<priority>${u.priority}</priority></url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
}
