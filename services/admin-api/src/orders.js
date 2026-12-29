import { HttpError } from './http.js';
import { buildPackage } from './shipping.js';
import { UpstreamError } from './gotrue.js';
import { shortHash } from './log.js';
import { parseBody, requireUuid, isUuid, t } from './validate.js';

// Fase 10 — clientes, pedidos e relatórios. Tudo é SOMENTE para administrador com MFA: há dados
// pessoais. O banco reconfere o perfil (RLS e RPC); os logs do BFF nunca levam nome, e-mail ou endereço.

const STATUSES = ['new', 'paid', 'preparing', 'shipped', 'delivered', 'cancelled'];
const EMAIL_RE = /^$|^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const PHONE_RE = /^$|^\+?[0-9 ()-]{8,20}$/;
const TRACKING_RE = /^$|^[A-Za-z0-9]{8,30}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
// Só o que pode aparecer em nome, e-mail ou telefone: nada que altere o filtro do PostgREST.
const SEARCH_RE = /^[\p{L}\p{N} @._+-]{1,60}$/u;

function dataError(e) {
  if (!(e instanceof UpstreamError)) return e;
  if (e.status === 0 || e.status >= 500) return new HttpError(502, 'upstream_unavailable');
  if (e.status === 429) return new HttpError(429, 'rate_limited');
  if (e.status === 401) return new HttpError(401, 'session_expired');
  if (e.status === 403 || e.code === '42501') return new HttpError(403, 'forbidden');
  if (e.code === 'P0002') return new HttpError(404, 'not_found');
  if (e.code === '23514' && e.msg === 'insufficient_stock') return new HttpError(409, 'insufficient_stock');
  if (e.code === '22023' && e.msg === 'invalid_transition') return new HttpError(409, 'invalid_transition');
  if (e.code === '22023' && e.msg === 'price_required') return new HttpError(422, 'price_required');
  if (e.code === '22023' || e.code === '23514') return new HttpError(422, 'validation_failed');
  return new HttpError(502, 'upstream_unavailable');
}

const items = (v) => {
  if (!Array.isArray(v) || v.length < 1 || v.length > 50) throw new Error('invalid');
  return v.map((x) => {
    if (x === null || typeof x !== 'object' || Array.isArray(x)) throw new Error('invalid');
    if (Object.keys(x).some((k) => !['variantId', 'quantity', 'unitPriceCents'].includes(k))) throw new Error('invalid');
    if (!isUuid(x.variantId)) throw new Error('invalid');
    return {
      variantId: x.variantId.toLowerCase(),
      quantity: t.int({ min: 1, max: 100 })(x.quantity),
      unitPriceCents: t.int({ min: 0, max: 10_000_000, nullable: true })(x.unitPriceCents ?? null),
    };
  });
};

const customerSpec = {
  name: t.str({ min: 2, max: 120 }),
  email: t.str({ max: 254, re: EMAIL_RE }),
  phone: t.str({ max: 20, re: PHONE_RE }),
  notes: t.str({ max: 1000, multiline: true }),
};

const customer = (r) => r && ({ id: r.id, name: r.name, email: r.email, phone: r.phone, notes: r.notes, createdAt: r.created_at });
const returnOf = (r) => {
  const x = [r.order_returns ?? []].flat()[0];
  return x ? { kind: x.kind, status: x.status, reason: x.reason, message: x.message, requestedAt: x.requested_at } : null;
};
const order = (r) => ({
  id: r.id, number: r.number, status: r.status, channel: r.channel, subtotalCents: r.subtotal_cents, discountCents: r.discount_cents ?? 0, pixDiscountCents: r.pix_discount_cents ?? 0, couponCode: r.coupon_code ?? null,
  shippingCents: r.shipping_cents, totalCents: r.total_cents, trackingCode: r.tracking_code, createdAt: r.created_at,
  customerId: r.customer_id, customerName: r.customers?.name ?? null, paymentMethod: r.payment_method ?? null, paymentStatus: r.payment_status ?? 'none', paidAt: r.paid_at ?? null,
  refundedAt: r.refunded_at ?? null, return: returnOf(r),
});

// Caixa sugerida para a etiqueta, se todas as peças tiverem peso e medidas cadastrados.
function suggestedPackage(lines) {
  const items = lines.map((l) => {
    const s = [l.product_variants?.products?.product_shipping ?? []].flat()[0];
    return s && { quantity: l.quantity, weightG: s.weight_g, lengthCm: s.length_cm, widthCm: s.width_cm, heightCm: s.height_cm };
  });
  return items.length && items.every(Boolean) ? buildPackage(items) : null;
}

export function registerOrderRoutes({ route, gotrue, ok, log, labelAvailable = false }) {
  const def = (method, path, spec) => route(method, path, {
    auth: 'staff', role: 'admin', ...(spec.body ? { body: true } : {}),
    handler: async (ctx) => {
      try {
        return await spec.handler(ctx);
      } catch (e) {
        throw dataError(e);
      }
    },
  });
  const audit = (event, ctx, extra = {}) => log(event, { uid: shortHash(ctx.session.userId), ...extra });
  const date = (query, key) => {
    const v = query.get(key);
    if (v === null || v === '') return null;
    const d = new Date(`${v}T00:00:00Z`);
    if (!DATE_RE.test(v) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) throw new HttpError(422, 'validation_failed', [key]);
    return v;
  };

  // ---- clientes -----------------------------------------------------------------------------------
  def('GET', '/api/admin/customers', {
    handler: async ({ session, query }) => {
      const q = (query.get('q') ?? '').trim();
      if (q && !SEARCH_RE.test(q)) throw new HttpError(422, 'validation_failed', ['q']);
      const filter = q ? `&or=${encodeURIComponent(`(name.ilike."*${q}*",email.ilike."*${q}*",phone.ilike."*${q}*")`)}` : '';
      const rows = await gotrue.rest(session.accessToken, 'GET', `customers?select=id,name,email,phone,notes,created_at&order=name.asc&limit=200${filter}`);
      return ok(200, { customers: (rows ?? []).map(customer) });
    },
  });

  const save = (ctx, id) => {
    const b = parseBody(ctx.body, customerSpec, { required: ['name'] });
    return gotrue.rpc(ctx.session.accessToken, 'save_customer', {
      p_id: id, p_name: b.name, p_email: b.email ?? '', p_phone: b.phone ?? '', p_notes: b.notes ?? '',
    });
  };
  def('POST', '/api/admin/customers', {
    body: true,
    handler: async (ctx) => {
      const id = await save(ctx, null);
      audit('customer_saved', ctx);
      return ok(201, { id });
    },
  });
  def('PUT', '/api/admin/customers/:id', {
    body: true,
    handler: async (ctx) => {
      const id = requireUuid(ctx.params.id);
      await save(ctx, id);
      audit('customer_saved', ctx);
      return ok(200, { id });
    },
  });

  // ---- pedidos ------------------------------------------------------------------------------------
  const ORDER_COLS = 'id,number,status,channel,subtotal_cents,shipping_cents,discount_cents,pix_discount_cents,coupon_code,total_cents,tracking_code,created_at,customer_id,payment_method,payment_status,paid_at,refunded_at,customers(name)';
  const RETURN_COLS = '(kind,status,reason,message,requested_at)';

  def('GET', '/api/admin/orders', {
    handler: async ({ session, query }) => {
      const status = query.get('status');
      if (status && !STATUSES.includes(status)) throw new HttpError(422, 'validation_failed', ['status']);
      // returns=open: só pedidos com cancelamento ou devolução esperando a loja.
      const openReturns = query.get('returns') === 'open';
      const q = [`select=${ORDER_COLS},order_returns${openReturns ? '!inner' : ''}${RETURN_COLS}`, 'order=created_at.desc', 'limit=500'];
      if (openReturns) q.push('order_returns.status=in.(requested,received)');
      if (status) q.push(`status=eq.${status}`);
      // Datas no horário de Brasília (sem horário de verão desde 2019).
      const from = date(query, 'from');
      const to = date(query, 'to');
      if (from) q.push(`created_at=gte.${encodeURIComponent(`${from}T00:00:00-03:00`)}`);
      if (to) q.push(`created_at=lte.${encodeURIComponent(`${to}T23:59:59.999999-03:00`)}`);
      const rows = await gotrue.rest(session.accessToken, 'GET', `orders?${q.join('&')}`);
      return ok(200, { orders: (rows ?? []).map(order), truncated: (rows ?? []).length === 500 });
    },
  });

  def('GET', '/api/admin/orders/:id', {
    handler: async ({ session, params }) => {
      const id = requireUuid(params.id);
      const tk = session.accessToken;
      const [row] = await gotrue.rest(tk, 'GET', `orders?id=eq.${id}&select=${ORDER_COLS},order_returns${RETURN_COLS},shipping_address,notes,recipient,label_state,label_link`) ?? [];
      if (!row) throw new HttpError(404, 'not_found');
      const [lines, history, who] = await Promise.all([
        gotrue.rest(tk, 'GET', `order_items?order_id=eq.${id}&select=product_name,color_name,size,sku,quantity,unit_price_cents,product_variants(products(product_shipping(weight_g,length_cm,width_cm,height_cm)))&order=id.asc`),
        gotrue.rest(tk, 'GET', `order_status_history?order_id=eq.${id}&select=from_status,to_status,note,at&order=id.asc`),
        gotrue.rest(tk, 'GET', `customers?id=eq.${row.customer_id}&select=id,name,email,phone,notes,created_at`),
      ]);
      return ok(200, {
        order: { ...order(row), shippingAddress: row.shipping_address, notes: row.notes, recipient: row.recipient ?? null, labelState: row.label_state ?? null, labelLink: row.label_link ?? null },
        labelAvailable,
        suggestedPackage: suggestedPackage(lines ?? []),
        customer: customer(who?.[0]) ?? null,
        items: (lines ?? []).map((l) => ({ productName: l.product_name, colorName: l.color_name, size: l.size, sku: l.sku, quantity: l.quantity, unitPriceCents: l.unit_price_cents })),
        history: (history ?? []).map((h) => ({ from: h.from_status, to: h.to_status, note: h.note, at: h.at })),
      });
    },
  });

  def('POST', '/api/admin/orders', {
    body: true,
    handler: async (ctx) => {
      const b = parseBody(ctx.body, {
        customerId: t.uuid(),
        channel: t.oneOf(['manual', 'whatsapp']),
        items,
        shippingCents: t.int({ min: 0, max: 10_000_000 }),
        shippingAddress: t.str({ max: 500, multiline: true }),
        notes: t.str({ max: 1000, multiline: true }),
      }, { required: ['customerId', 'channel', 'items'] });
      const created = await gotrue.rpc(ctx.session.accessToken, 'create_order', {
        p_customer_id: b.customerId, p_channel: b.channel, p_items: b.items,
        p_shipping_cents: b.shippingCents ?? 0, p_address: b.shippingAddress ?? '', p_notes: b.notes ?? '',
      });
      audit('order_created', ctx, { number: created.number });
      return ok(201, { id: created.id, number: created.number });
    },
  });

  def('PUT', '/api/admin/orders/:id/status', {
    body: true,
    handler: async (ctx) => {
      const id = requireUuid(ctx.params.id);
      const b = parseBody(ctx.body, { status: t.oneOf(STATUSES), note: t.str({ max: 300 }) }, { required: ['status'] });
      await gotrue.rpc(ctx.session.accessToken, 'set_order_status', { p_order_id: id, p_status: b.status, p_note: b.note ?? '' });
      audit('order_status_set', ctx, { status: b.status });
      return ok(200, {});
    },
  });

  def('PUT', '/api/admin/orders/:id/tracking', {
    body: true,
    handler: async (ctx) => {
      const id = requireUuid(ctx.params.id);
      const b = parseBody(ctx.body, { trackingCode: t.str({ max: 30, re: TRACKING_RE }) }, { required: ['trackingCode'] });
      await gotrue.rpc(ctx.session.accessToken, 'set_order_tracking', { p_order_id: id, p_tracking: b.trackingCode });
      audit('order_tracking_set', ctx);
      return ok(200, {});
    },
  });

  // ---- relatórios ---------------------------------------------------------------------------------
  def('GET', '/api/admin/reports/orders', {
    handler: async ({ session, query }) => {
      const from = date(query, 'from');
      const to = date(query, 'to');
      if (!from || !to || to < from || (Date.parse(to) - Date.parse(from)) / 86_400_000 > 366) {
        throw new HttpError(422, 'validation_failed', ['from', 'to']);
      }
      return ok(200, await gotrue.rpc(session.accessToken, 'order_report', { p_from: from, p_to: to }));
    },
  });
}
