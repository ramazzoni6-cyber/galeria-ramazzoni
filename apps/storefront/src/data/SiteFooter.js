/**
 * Rodapé da loja: dados que o administrador preencheu no painel (site_settings, chave "footer", pública).
 * Confere tudo de novo aqui: só texto simples, links https (Google só de domínio do Google), números limpos.
 * Sem dados, a loja não mostra rodapé (nunca inventar CNPJ, endereço ou selo).
 */
export const FOOTER = {}; // preenchido no início (main.js) antes de a loja montar o catálogo

const text = (v, max) => (typeof v === 'string' && v.trim() && v.length <= max && !/[<>\u0000-\u001f]/.test(v) ? v.trim() : null);
const url = (v, hosts) => {
  if (typeof v !== 'string' || v.length > 300 || !/^https:\/\/[A-Za-z0-9.-]+(:\d+)?(\/[^\s"'<>]*)?$/.test(v)) return null;
  if (!hosts) return v;
  const host = new URL(v).hostname.toLowerCase();
  return hosts.some((h) => host === h || host.endsWith(`.${h}`)) ? v : null;
};
const GOOGLE = ['google.com', 'google.com.br', 'g.page', 'goo.gl', 'maps.app.goo.gl', 'g.co'];

export function normalizeFooter(raw) {
  if (!raw || typeof raw !== 'object') return {};
  const a = raw.address && typeof raw.address === 'object' ? raw.address : {};
  const cnpj = typeof raw.cnpj === 'string' && /^\d{14}$/.test(raw.cnpj) ? raw.cnpj : null;
  const phone = typeof raw.phone === 'string' && /^[1-9]\d{9,10}$/.test(raw.phone) ? raw.phone : null;
  const email = typeof raw.email === 'string' && /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(raw.email) && raw.email.length <= 120 ? raw.email : null;
  const address = {
    street: text(a.street, 120), number: text(a.number, 20), complement: text(a.complement, 60), district: text(a.district, 60),
    city: text(a.city, 60), state: typeof a.state === 'string' && /^[A-Z]{2}$/.test(a.state) ? a.state : null,
    cep: typeof a.cep === 'string' && /^\d{8}$/.test(a.cep) ? a.cep : null,
  };
  const seals = (Array.isArray(raw.seals) ? raw.seals : []).slice(0, 8)
    .map((s) => ({ text: text(s?.text, 40), url: url(s?.url, null) })).filter((s) => s.text);
  const out = {
    brandName: text(raw.brandName, 80), legalName: text(raw.legalName, 120), cnpj, phone, whatsapp: Boolean(phone && raw.whatsapp === true),
    email, hours: text(raw.hours, 120), googleBusinessUrl: url(raw.googleBusinessUrl, GOOGLE), instagramUrl: url(raw.instagramUrl, ['instagram.com']),
    address: Object.values(address).some(Boolean) ? address : null, seals,
  };
  return out;
}

export const formatCnpj = (d) => d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
export const formatPhone = (d) => (d.length === 11 ? d.replace(/^(\d{2})(\d{5})(\d{4})$/, '($1) $2-$3') : d.replace(/^(\d{2})(\d{4})(\d{4})$/, '($1) $2-$3'));
export function addressLines(a) {
  if (!a) return [];
  const l1 = [a.street && [a.street, a.number].filter(Boolean).join(', '), a.complement].filter(Boolean).join(' · ');
  const l2 = [a.district, a.city && [a.city, a.state].filter(Boolean).join('/'), a.cep && `CEP\u00a0${a.cep.slice(0, 5)}\u2011${a.cep.slice(5)}`].filter(Boolean).join(' · ');
  return [l1, l2].filter(Boolean);
}
export const hasFooter = (f) => Boolean(f && (f.brandName || f.legalName || f.cnpj || f.phone || f.email || f.address || f.googleBusinessUrl || f.instagramUrl || f.seals?.length));

export async function loadFooter({ supabaseUrl, publishableKey, fetchImpl = fetch, timeoutMs = 6000 }) {
  const origin = String(supabaseUrl ?? '').replace(/\/+$/, '');
  if (!/^https?:\/\/[^\s/]+$/.test(origin) || !publishableKey) return {};
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`${origin}/rest/v1/site_settings?key=eq.footer&select=value`, {
      headers: { apikey: publishableKey, Authorization: `Bearer ${publishableKey}`, Accept: 'application/json' },
      signal: ctl.signal, cache: 'no-store', credentials: 'omit',
    });
    if (!res.ok) return {};
    const rows = await res.json();
    return normalizeFooter(Array.isArray(rows) ? rows[0]?.value : null);
  } catch {
    return {};
  } finally {
    clearTimeout(timer);
  }
}
