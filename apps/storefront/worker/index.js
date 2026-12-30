// Servidor da loja no Cloudflare (Workers + arquivos estáticos).
// Só três coisas passam por aqui; todo o resto é servido direto dos arquivos do build:
//  - "/" e "/?produto=…": a página é a mesma, mas no link de um produto o título, a descrição e a foto
//    de compartilhamento (WhatsApp, Instagram, Google) viram os da peça — robôs de prévia não rodam JS.
//  - "/sitemap.xml": mapa do site com os produtos publicados, para o Google.
//  - endereço antigo (*.workers.dev): redireciona permanentemente para ramazzoni.com.br.
// Lê só as projeções PÚBLICAS do catálogo com a chave publicável (a mesma que já vai no site).
// Qualquer falha devolve a página normal: o compartilhamento nunca derruba a loja.
import { SITE, productJsonLd, productMeta, productSlug, sitemapXml } from './seo.js';

const OLD_HOST = 'fancy-sound-d983.dherikjcamargo.workers.dev';
const SECURITY = {
  'strict-transport-security': 'max-age=31536000; includeSubDomains',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-frame-options': 'SAMEORIGIN',
  'content-security-policy': "frame-ancestors 'self'; base-uri 'self'; object-src 'none'",
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()',
  'cross-origin-opener-policy': 'same-origin-allow-popups',
};

async function catalog(env, query) {
  if (!env.SUPABASE_URL || !env.SUPABASE_PUBLISHABLE_KEY) return null;
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/${query}`, {
    headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY, accept: 'application/json' },
    signal: AbortSignal.timeout(1500),
    cf: { cacheTtl: 300, cacheEverything: true },
  });
  if (!res.ok) return null;
  return res.json();
}

const setAttr = (selector, attr, value) => [selector, { element(el) { el.setAttribute(attr, value); } }];

function withProduct(page, meta) {
  const rules = [
    ['title', { element(el) { el.setInnerContent(meta.title); } }],
    setAttr('link[rel="canonical"]', 'href', meta.url),
    setAttr('meta[name="description"]', 'content', meta.description),
    setAttr('meta[property="og:type"]', 'content', 'product'),
    setAttr('meta[property="og:url"]', 'content', meta.url),
    setAttr('meta[property="og:title"]', 'content', meta.title),
    setAttr('meta[property="og:description"]', 'content', meta.description),
    setAttr('meta[name="twitter:title"]', 'content', meta.title),
    setAttr('meta[name="twitter:description"]', 'content', meta.description),
    ['head', { element(el) { el.append(`<script type="application/ld+json">${productJsonLd(meta)}</script>`, { html: true }); } }],
  ];
  if (meta.image) {
    const img = meta.image;
    rules.push(
      setAttr('meta[property="og:image"]', 'content', img.url),
      setAttr('meta[property="og:image:width"]', 'content', String(img.width)),
      setAttr('meta[property="og:image:height"]', 'content', String(img.height)),
      setAttr('meta[property="og:image:alt"]', 'content', img.alt || meta.name),
      setAttr('meta[name="twitter:image"]', 'content', img.url),
    );
  }
  const rewriter = new HTMLRewriter();
  for (const [sel, handler] of rules) rewriter.on(sel, handler);
  return rewriter.transform(page);
}

function secure(res) {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(SECURITY)) out.headers.set(k, v);
  return out;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.hostname === OLD_HOST) return Response.redirect(`${SITE}${url.pathname}${url.search}`, 301);
    // Sem cadeado (http://): manda para https:// (o teste "hacker" confere isto todo dia).
    if (url.protocol === 'http:') return Response.redirect(`https://${url.host}${url.pathname}${url.search}`, 301);

    if (url.pathname === '/sitemap.xml') {
      let rows = [];
      try { rows = (await catalog(env, 'public_catalog?select=slug,published_at&order=published_at.desc')) ?? []; } catch { /* só a página inicial */ }
      return secure(new Response(sitemapXml(Array.isArray(rows) ? rows : []), {
        headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=3600' },
      }));
    }

    const page = await env.ASSETS.fetch(request);
    const slug = (url.pathname === '/' || url.pathname === '/index.html') ? productSlug(url.searchParams) : null;
    if (!slug || !page.ok || !(page.headers.get('content-type') ?? '').includes('text/html')) return secure(page);
    try {
      const rows = await catalog(env, `public_catalog?select=payload&slug=eq.${slug}&limit=1`);
      const meta = Array.isArray(rows) && rows[0] ? productMeta(rows[0].payload, `${env.SUPABASE_URL}/storage/v1/object/public/media-public`) : null;
      return secure(meta ? withProduct(page, meta) : page);
    } catch {
      return secure(page);
    }
  },
};
