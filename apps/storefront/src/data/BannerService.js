/**
 * Banners do topo do catálogo — lê os banners ativos (tabela pública `site_banners`) do Supabase.
 * Só aceita arquivos da pasta banners/ do bucket público e links da própria loja ou https.
 */
export const BANNERS = []; // preenchida no início (main.js) antes de a loja montar o catálogo

const PATH_RE = /^banners\/[0-9a-f-]{36}\/w[0-9]{2,5}\.(webp|jpg)$/;
export const LINK_RE = /^(\/([^/\\\s][^\\\s]*)?|https:\/\/[^/\\\s]+[^\\\s]*)$/;

export function mapBanner(row, base) {
  if (!row || typeof row !== 'object' || !Array.isArray(row.derivatives)) return null;
  const alt = typeof row.alt === 'string' ? row.alt.trim().slice(0, 200) : '';
  if (!alt) return null;
  const ok = (d) => d && Number.isInteger(d.w) && Number.isInteger(d.h) && typeof d.path === 'string' && PATH_RE.test(d.path);
  const webp = row.derivatives.filter((d) => ok(d) && d.format === 'webp').sort((a, b) => a.w - b.w);
  const jpeg = row.derivatives.find((d) => ok(d) && d.format === 'jpeg');
  if (!webp.length) return null;
  const url = (d) => `${base}/${d.path}`;
  const largest = webp[webp.length - 1];
  const link = typeof row.link === 'string' && LINK_RE.test(row.link) ? row.link : null;
  return {
    id: String(row.id),
    alt,
    link,
    external: Boolean(link && link.startsWith('https://')),
    width: largest.w,
    height: largest.h,
    srcsetWebp: webp.map((d) => `${url(d)} ${d.w}w`).join(', '),
    fallbackSrc: url(jpeg ?? webp.find((d) => d.w >= 1024) ?? largest),
  };
}

export async function loadBanners({ supabaseUrl, publishableKey, fetchImpl = fetch, timeoutMs = 2500 }) {
  const origin = String(supabaseUrl ?? '').replace(/\/+$/, '');
  if (!/^https?:\/\/[^\s/]+$/.test(origin) || !publishableKey) return [];
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`${origin}/rest/v1/site_banners?select=id,alt,link,derivatives&active=eq.true&order=sort_order.asc,created_at.asc&limit=10`, {
      headers: { apikey: publishableKey, Authorization: `Bearer ${publishableKey}`, Accept: 'application/json' },
      signal: ctl.signal, cache: 'no-store', credentials: 'omit',
    });
    if (!res.ok) return [];
    const rows = await res.json();
    const base = `${origin}/storage/v1/object/public/media-public`;
    return Array.isArray(rows) ? rows.map((r) => mapBanner(r, base)).filter(Boolean) : [];
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}
