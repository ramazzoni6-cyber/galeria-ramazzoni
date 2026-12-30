import { HttpError } from './http.js';
import { UpstreamError } from './gotrue.js';

// Rodapé da loja (somente administrador). Quem confere cada campo e grava é o banco (save_site_footer).
// Aqui só a forma do pedido: tamanho total e tipos, para devolver o erro certo ao painel.

const TEXT_FIELDS = ['brandName', 'legalName', 'cnpj', 'phone', 'email', 'hours', 'googleBusinessUrl', 'instagramUrl'];
const ADDRESS_FIELDS = ['street', 'number', 'complement', 'district', 'city', 'state', 'cep'];

function dataError(e) {
  if (!(e instanceof UpstreamError)) return e;
  if (e.status === 0 || e.status >= 500) return new HttpError(502, 'upstream_unavailable');
  if (e.status === 429) return new HttpError(429, 'rate_limited');
  if (e.status === 401) return new HttpError(401, 'session_expired');
  if (e.status === 403 || e.code === '42501') return new HttpError(403, 'forbidden');
  if (e.msg === 'invalid_cnpj') return new HttpError(422, 'invalid_cnpj');
  if (e.msg === 'invalid_phone') return new HttpError(422, 'invalid_phone');
  if (e.code === '22023') return new HttpError(422, 'validation_failed', e.detail ? [String(e.detail).slice(0, 40)] : undefined);
  return new HttpError(502, 'upstream_unavailable');
}

const str = (v) => v === undefined || v === null || (typeof v === 'string' && v.length <= 300);

export function parseFooter(body) {
  const bad = (field) => { throw new HttpError(422, 'validation_failed', [field]); };
  if (!body || typeof body !== 'object' || Array.isArray(body) || JSON.stringify(body).length > 8000) bad('body');
  const out = {};
  for (const k of TEXT_FIELDS) { if (!str(body[k])) bad(k); if (body[k]) out[k] = body[k]; }
  if (body.whatsapp !== undefined && typeof body.whatsapp !== 'boolean') bad('whatsapp');
  if (body.whatsapp) out.whatsapp = true;
  if (body.address !== undefined && body.address !== null) {
    if (typeof body.address !== 'object' || Array.isArray(body.address)) bad('address');
    out.address = {};
    for (const k of ADDRESS_FIELDS) { if (!str(body.address[k])) bad(k); if (body.address[k]) out.address[k] = body.address[k]; }
  }
  if (body.seals !== undefined && body.seals !== null) {
    if (!Array.isArray(body.seals) || body.seals.length > 8) bad('seals');
    out.seals = body.seals.map((s) => {
      if (!s || typeof s !== 'object' || typeof s.text !== 'string' || !str(s.url)) bad('seals');
      return s.url ? { text: s.text, url: s.url } : { text: s.text };
    });
  }
  return out;
}

export function registerSiteRoutes({ route, gotrue, ok }) {
  const admin = (method, path, handler) => route(method, path, {
    auth: 'staff', role: 'admin', ...(method === 'PUT' ? { body: true } : {}),
    handler: async (ctx) => { try { return await handler(ctx); } catch (e) { throw dataError(e); } },
  });
  admin('GET', '/api/admin/site/footer', async ({ session }) => {
    const rows = await gotrue.rest(session.accessToken, 'GET', 'site_settings?key=eq.footer&select=value');
    return ok(200, { footer: (Array.isArray(rows) && rows[0]?.value) || {} });
  });
  admin('PUT', '/api/admin/site/footer', async ({ session, body }) => {
    const footer = await gotrue.rpc(session.accessToken, 'save_site_footer', { p_value: parseFooter(body) });
    return ok(200, { footer });
  });
}
