/**
 * Catálogo remoto (Fase 6) — lê as PROJEÇÕES PÚBLICAS do Supabase (`public_gallery` e `public_catalog`)
 * com a chave publicável (somente leitura, RLS). Rascunhos, estoque, custos e originais nunca estão nessas
 * tabelas. Qualquer falha (rede, formato inesperado) cai silenciosamente no catálogo estático embutido.
 *
 * O mapeamento é conservador: dado inválido descarta só aquela estação; nenhum HTML é interpretado
 * (a interface usa textContent) e os caminhos de mídia são validados antes de virar URL.
 */

const PATH_RE = /^products\/[A-Za-z0-9_-]{1,80}\/[A-Za-z0-9_-]{1,80}\/[A-Za-z0-9_-]{1,40}\/[A-Za-z0-9_.-]{3,80}$/;
const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const SWATCH_RE = /^#[0-9a-fA-F]{6}$/;

const ROLE_LABELS = Object.freeze({
  exposicao: 'Frente · Exposição',
  'modelo-frente': 'Modelo · Caimento frontal',
  lifestyle: 'Editorial · Lifestyle',
  costas: 'Costas',
  'angulo-45': 'Perspectiva 45°',
  'macro-tecido': 'Macro · Tecido',
  'detalhe-gola': 'Detalhe · Gola',
  'detalhe-aberto': 'Detalhe · Vista aberta',
});

const isStr = (v, max = 5000) => typeof v === 'string' && v.length <= max;
const orNull = (v, max) => (isStr(v, max) && v.trim() ? v : null);
const AVAILABILITY = Object.freeze({ out_of_stock: 'unavailable', in_stock: 'available', low_stock: 'available', unknown: 'available' });

export function mediaUrl(base, path) {
  return PATH_RE.test(path) ? `${base}/${path}` : null;
}

// Uma foto aprovada → objeto de mídia no formato que a galeria e a página do produto já consomem.
export function mapMedia(item, base, index) {
  if (!item || typeof item !== 'object' || !Array.isArray(item.derivatives)) return null;
  const webp = item.derivatives
    .filter((d) => d && d.format === 'webp' && Number.isInteger(d.w) && Number.isInteger(d.h) && mediaUrl(base, d.path))
    .sort((a, b) => a.w - b.w);
  const jpeg = item.derivatives.find((d) => d && d.format === 'jpeg' && mediaUrl(base, d.path));
  if (!webp.length) return null;
  const closest = (target) => webp.reduce((best, d) => (Math.abs(d.w - target) < Math.abs(best.w - target) ? d : best), webp[0]);
  const url = (d) => mediaUrl(base, d.path);
  const largest = webp[webp.length - 1];
  const alt = orNull(item.alt, 300);
  if (!alt) return null;
  return {
    id: String(item.id),
    order: Number.isInteger(item.order) ? item.order : index + 1,
    role: String(item.role),
    roleLabel: ROLE_LABELS[item.role] ?? 'Fotografia',
    alt,
    width: largest.w,
    height: largest.h,
    isPlaceholder: false,
    isUnavailableMedia: false,
    thumbSrc: url(closest(240)),
    threeCompactSrc: url(closest(480)),
    threeStandardSrc: url(closest(768)),
    threeHighSrc: url(closest(1200)),
    fallbackSrc: jpeg ? url(jpeg) : url(closest(768)),
    srcsetWebp: webp.map((d) => `${url(d)} ${d.w}w`).join(', '),
    zoomSrc: url(largest),
  };
}

// O banco entrega os tamanhos em ordem alfabética (G, GG, M, P); a loja mostra do menor para o maior.
const SIZE_ORDER = ['PP', 'P', 'M', 'G', 'GG', 'XG', 'XGG', 'EG', 'EGG', 'G1', 'G2', 'G3', 'G4', 'G5'];
const sizeRank = (size) => {
  const key = size.trim().toUpperCase();
  const i = SIZE_ORDER.indexOf(key);
  if (i >= 0) return i;
  return /^\d+$/.test(key) ? 100 + Number(key) : Infinity; // numéricos (38, 40) e, por fim, os demais (Único)
};
export function sortSizes(sizes) {
  return [...sizes].sort((a, b) => {
    const [x, y] = [sizeRank(a), sizeRank(b)];
    return x === y ? 0 : x < y ? -1 : 1;
  });
}

// Projeção pública + produto estático da estação → produto no formato da loja. null = não usar.
export function mapRemoteProduct(payload, base, mediaBase) {
  try {
    if (!payload || typeof payload !== 'object' || !base) return null;
    if (!SLUG_RE.test(payload.slug) || !isStr(payload.name, 160) || !payload.name.trim()) return null;
    if (!Array.isArray(payload.variants) || !payload.variants.length) return null;

    const colors = [];
    const sizes = [];
    const variants = [];
    for (const v of payload.variants) {
      if (!v || !isStr(v.sku, 64) || !isStr(v.colorId, 40) || !isStr(v.size, 12)) return null;
      const priceCents = Number.isInteger(v.priceCents) && v.priceCents >= 0 ? v.priceCents : null;
      if (priceCents === null) return null; // nunca exibir variante sem preço como R$ 0,00
      const swatch = SWATCH_RE.test(v.swatch ?? '') ? v.swatch : '#8a8174';
      if (!colors.some((c) => c.id === v.colorId)) {
        colors.push({ id: v.colorId, label: orNull(v.colorName, 80) ?? v.colorId, hex: swatch, skuCode: v.colorId.slice(0, 3).toUpperCase(), mediaSetId: `${payload.slug}-${v.colorId}` });
      }
      if (!sizes.includes(v.size)) sizes.push(v.size);
      variants.push({
        sku: v.sku, colorId: v.colorId, colorName: orNull(v.colorName, 80) ?? v.colorId, swatch, size: v.size, priceCents,
        compareAtPriceCents: Number.isInteger(v.compareAtPriceCents) ? v.compareAtPriceCents : null,
        availability: AVAILABILITY[v.availability] ?? 'available',
        mediaSetId: `${payload.slug}-${v.colorId}`,
      });
    }

    // Cor principal escolhida no painel: vira a primeira (é a que a loja mostra de início em todo lugar).
    const featured = typeof payload.featuredColorId === 'string' ? colors.findIndex((c) => c.id === payload.featuredColorId) : -1;
    if (featured > 0) colors.unshift(...colors.splice(featured, 1));

    const mediaSets = {};
    for (const c of colors) {
      const items = Array.isArray(payload.mediaSets?.[c.mediaSetId]) ? payload.mediaSets[c.mediaSetId] : [];
      const list = items.map((it, i) => mapMedia(it, mediaBase, i)).filter(Boolean).sort((a, b) => a.order - b.order);
      if (!list.length) return null; // cor publicada sem foto utilizável: não substitui a estação
      mediaSets[c.mediaSetId] = list;
    }

    const guide = payload.sizeGuide;
    const table = guide && Array.isArray(guide.columns) && Array.isArray(guide.rows) && guide.rows.length
      ? { columns: guide.columns.map((c) => ({ key: String(c.key), label: String(c.label) })), rows: guide.rows, unit: String(guide.unit ?? 'cm') }
      : null;
    const prices = variants.map((v) => v.priceCents);
    return {
      id: String(payload.id),
      stationIndex: base.stationIndex,
      stationCode: base.stationCode,
      sku: variants[0].sku,
      slug: payload.slug,
      collection: orNull(payload.collection, 120),
      name: payload.name,
      shortDescription: orNull(payload.shortDescription, 300) ?? '',
      description: orNull(payload.description, 5000) ?? '',
      currency: 'BRL',
      priceCents: Math.min(...prices),
      isProvisionalPrice: false,
      isProvisionalPhoto: false,
      provisionalBadge: null,
      colors, sizes: sortSizes(sizes), variants, mediaSets,
      composition: orNull(payload.composition, 500),
      origin: orNull(payload.origin, 200),
      care: Array.isArray(payload.care) ? payload.care.filter((c) => isStr(c, 200)).slice(0, 20) : [],
      payment: null,
      shipping: null,
      returnsPolicy: null,
      measurementGuidance: null,
      sizeGuide: [],
      sizeGuideTable: table,
      availabilityLabel: 'Disponibilidade sujeita a confirmação',
      approvedLinks: [],
      gallerySide: base.gallerySide,
    };
  } catch {
    return null;
  }
}

// Une `public_gallery` (estação → produto/cor/capa) a `public_catalog` e devolve { [stationIndex]: produto }.
export function buildRemoteStationMap(gallery, catalog, baseProducts, mediaBase) {
  const out = {};
  if (!Array.isArray(gallery) || !Array.isArray(catalog)) return out;
  const bySlug = new Map(catalog.map((r) => [r?.payload?.slug, r.payload]));
  for (const g of gallery) {
    const station = g?.station;
    const base = baseProducts.find((p) => p.stationIndex === station);
    const payload = bySlug.get(g?.payload?.slug);
    if (!base || !payload || out[station]) continue;
    const mapped = mapRemoteProduct(payload, base, mediaBase);
    if (mapped) out[station] = mapped;
  }
  return out;
}

// strict: falha de rede/servidor devolve null (em vez de {}), para a loja saber que precisa tentar de novo.
export async function loadRemoteCatalog({ supabaseUrl, publishableKey, baseProducts, fetchImpl = fetch, timeoutMs = 2500, strict = false }) {
  const origin = String(supabaseUrl ?? '').replace(/\/+$/, '');
  if (!/^https?:\/\/[^\s/]+$/.test(origin) || !publishableKey) return {};
  const headers = { apikey: publishableKey, Authorization: `Bearer ${publishableKey}`, Accept: 'application/json' };
  const get = async (path) => {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await fetchImpl(`${origin}/rest/v1/${path}`, { headers, signal: ctl.signal, cache: 'no-store', credentials: 'omit' });
      return res.ok ? await res.json() : null;
    } finally {
      clearTimeout(timer);
    }
  };
  try {
    const [gallery, catalog] = await Promise.all([
      get('public_gallery?select=station,payload&order=station.asc'),
      get('public_catalog?select=payload'),
    ]);
    if (strict && (!Array.isArray(gallery) || !Array.isArray(catalog))) return null;
    return buildRemoteStationMap(gallery, catalog, baseProducts, `${origin}/storage/v1/object/public/media-public`);
  } catch {
    return strict ? null : {};
  }
}

// Internet lenta: tenta algumas vezes, com mais paciência a cada vez, antes de desistir (null).
// Nunca devolve as peças de exemplo como se fossem a coleção.
export async function loadCatalogWithRetry({ timeouts = [5000, 9000, 15000], wait = (ms) => new Promise((r) => setTimeout(r, ms)), onRetry, ...options }) {
  for (let i = 0; i < timeouts.length; i += 1) {
    const out = await loadRemoteCatalog({ ...options, timeoutMs: timeouts[i], strict: true });
    if (out) return out;
    if (i < timeouts.length - 1) {
      onRetry?.(i + 1);
      await wait(800 * (i + 1));
    }
  }
  return null;
}
