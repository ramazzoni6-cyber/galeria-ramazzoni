import { HttpError } from './http.js';
import { UpstreamError } from './gotrue.js';
import { isUuid, parseBody, requireUuid, t } from './validate.js';

// Promoções (somente administrador): cupons e ofertas relâmpago. Quem calcula desconto é o banco.

export const COUPON_KINDS = ['percent', 'fixed', 'free_shipping', 'shipping_percent', 'shipping_fixed'];
export const CODE_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{2,29}$/;

function dataError(e) {
  if (!(e instanceof UpstreamError)) return e;
  if (e.status === 0 || e.status >= 500) return new HttpError(502, 'upstream_unavailable');
  if (e.status === 429) return new HttpError(429, 'rate_limited');
  if (e.status === 401) return new HttpError(401, 'session_expired');
  if (e.status === 403 || e.code === '42501') return new HttpError(403, 'forbidden');
  if (e.code === 'P0002') return new HttpError(404, 'not_found');
  if (e.code === '23505') return new HttpError(409, 'coupon_code_taken');
  if (e.code === '23514' && e.msg === 'flash_sale_overlap') return new HttpError(409, 'flash_sale_overlap');
  if (e.code === '22023' || e.code === '23514') return new HttpError(422, 'validation_failed');
  return new HttpError(502, 'upstream_unavailable');
}

const iso = ({ nullable = false } = {}) => (v) => {
  if (v === null || v === '') { if (nullable) return null; throw new Error('invalid'); }
  if (typeof v !== 'string' || v.length > 40 || Number.isNaN(Date.parse(v))) throw new Error('invalid');
  return new Date(v).toISOString();
};
const uuids = (max) => (v) => {
  if (!Array.isArray(v) || v.length > max || v.some((x) => !isUuid(x))) throw new Error('invalid');
  return [...new Set(v.map((x) => x.toLowerCase()))];
};

// Valor conforme o tipo (as mesmas regras do banco, para o painel receber o erro certo).
export function checkCouponValue(kind, value) {
  if (kind === 'free_shipping') return 0;
  const [min, max] = kind === 'percent' ? [1, 95] : kind === 'shipping_percent' ? [1, 100] : [1, 100_000_000];
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new HttpError(422, 'validation_failed', ['value']);
  return value;
}

export function registerPromotionRoutes({ route, gotrue, ok }) {
  const admin = (method, path, handler, body = false) => route(method, path, {
    auth: 'staff', role: 'admin', ...(body ? { body: true } : {}),
    handler: async (ctx) => {
      try {
        return await handler(ctx);
      } catch (e) {
        throw dataError(e);
      }
    },
  });

  admin('GET', '/api/admin/promotions', async ({ session }) => {
    const tk = session.accessToken;
    const [coupons, sales, used] = await Promise.all([
      gotrue.rest(tk, 'GET', 'coupons?select=id,code,kind,value,min_subtotal_cents,product_ids,starts_at,ends_at,max_uses,max_uses_per_customer,active,note&order=created_at.desc'),
      gotrue.rest(tk, 'GET', 'flash_sales?select=id,product_id,percent,starts_at,ends_at,active&order=starts_at.desc&limit=200'),
      gotrue.rest(tk, 'GET', 'orders?select=coupon_id&coupon_id=not.is.null&status=neq.cancelled&limit=10000'),
    ]);
    const uses = {};
    for (const o of used ?? []) uses[o.coupon_id] = (uses[o.coupon_id] ?? 0) + 1;
    return ok(200, {
      coupons: (coupons ?? []).map((c) => ({
        id: c.id, code: c.code, kind: c.kind, value: c.value, minSubtotalCents: c.min_subtotal_cents, productIds: c.product_ids,
        startsAt: c.starts_at, endsAt: c.ends_at, maxUses: c.max_uses, maxUsesPerCustomer: c.max_uses_per_customer,
        active: c.active, note: c.note ?? '', uses: uses[c.id] ?? 0,
      })),
      flashSales: (sales ?? []).map((s) => ({ id: s.id, productId: s.product_id, percent: s.percent, startsAt: s.starts_at, endsAt: s.ends_at, active: s.active })),
    });
  });

  const saveCoupon = ({ session, body }, id) => {
    const b = parseBody(body, {
      code: t.str({ min: 3, max: 30, re: CODE_RE }),
      kind: t.oneOf(COUPON_KINDS),
      value: t.int({ min: 0, max: 100_000_000 }),
      minSubtotalCents: t.int({ min: 0, max: 100_000_000 }),
      productIds: uuids(200),
      startsAt: iso({ nullable: true }),
      endsAt: iso({ nullable: true }),
      maxUses: t.int({ min: 1, max: 1_000_000, nullable: true }),
      maxUsesPerCustomer: t.int({ min: 1, max: 1000, nullable: true }),
      active: t.bool(),
      note: t.str({ max: 200 }),
    }, { required: ['code', 'kind', 'active'] });
    const value = checkCouponValue(b.kind, b.value ?? 0);
    const products = b.kind === 'percent' || b.kind === 'fixed' ? (b.productIds ?? []) : [];
    if (b.startsAt && b.endsAt && b.endsAt <= b.startsAt) throw new HttpError(422, 'validation_failed', ['endsAt']);
    return gotrue.rpc(session.accessToken, 'save_coupon', {
      p_id: id, p_code: b.code.toUpperCase(), p_kind: b.kind, p_value: value, p_min_subtotal_cents: b.minSubtotalCents ?? 0,
      p_product_ids: products, p_starts_at: b.startsAt ?? null, p_ends_at: b.endsAt ?? null, p_max_uses: b.maxUses ?? null,
      p_max_uses_per_customer: b.maxUsesPerCustomer ?? null, p_active: b.active, p_note: b.note ?? '',
    });
  };
  admin('POST', '/api/admin/coupons', async (ctx) => ok(201, { id: await saveCoupon(ctx, null) }), true);
  admin('PUT', '/api/admin/coupons/:id', async (ctx) => ok(200, { id: await saveCoupon(ctx, requireUuid(ctx.params.id)) }), true);
  admin('DELETE', '/api/admin/coupons/:id', async ({ session, params }) => {
    await gotrue.rpc(session.accessToken, 'delete_coupon', { p_id: requireUuid(params.id) });
    return ok(200, {});
  });

  const saveSale = ({ session, body }, id) => {
    const b = parseBody(body, {
      productId: t.uuid(), percent: t.int({ min: 1, max: 90 }), startsAt: iso(), endsAt: iso(), active: t.bool(),
    }, { required: ['productId', 'percent', 'startsAt', 'endsAt', 'active'] });
    const span = Date.parse(b.endsAt) - Date.parse(b.startsAt);
    if (span <= 0 || span > 31 * 86_400_000) throw new HttpError(422, 'validation_failed', ['endsAt']);
    return gotrue.rpc(session.accessToken, 'save_flash_sale', {
      p_id: id, p_product_id: b.productId, p_percent: b.percent, p_starts_at: b.startsAt, p_ends_at: b.endsAt, p_active: b.active,
    });
  };
  admin('POST', '/api/admin/flash-sales', async (ctx) => ok(201, { id: await saveSale(ctx, null) }), true);
  admin('PUT', '/api/admin/flash-sales/:id', async (ctx) => ok(200, { id: await saveSale(ctx, requireUuid(ctx.params.id)) }), true);
  admin('DELETE', '/api/admin/flash-sales/:id', async ({ session, params }) => {
    await gotrue.rpc(session.accessToken, 'delete_flash_sale', { p_id: requireUuid(params.id) });
    return ok(200, {});
  });
}
