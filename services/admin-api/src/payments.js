import { HttpError } from './http.js';
import { UpstreamError } from './gotrue.js';
import { parseBody, requireUuid, t } from './validate.js';

// Formas de pagamento combinadas no atendimento. Nenhuma cobrança passa por aqui.

export const PAYMENT_KINDS = ['pix', 'credit_card', 'debit_card', 'cash', 'bank_transfer', 'payment_link', 'other'];

function dataError(e) {
  if (!(e instanceof UpstreamError)) return e;
  if (e.status === 0 || e.status >= 500) return new HttpError(502, 'upstream_unavailable');
  if (e.status === 429) return new HttpError(429, 'rate_limited');
  if (e.status === 401) return new HttpError(401, 'session_expired');
  if (e.status === 403 || e.code === '42501') return new HttpError(403, 'forbidden');
  if (e.code === 'P0002') return new HttpError(404, 'not_found');
  if (e.code === '22023' || e.code === '23514') return new HttpError(422, 'validation_failed');
  return new HttpError(502, 'upstream_unavailable');
}

// Situação do gateway para o painel: só sim/não, nunca as credenciais.
export function gatewayStatus(mp) {
  return { mercadoPago: { enabled: Boolean(mp), sandbox: Boolean(mp && String(mp.accessToken).startsWith('TEST-')) } };
}

export function registerPaymentRoutes({ route, gotrue, ok, rl, config, clientIp }) {
  const wrap = (handler) => async (ctx) => {
    try {
      return await handler(ctx);
    } catch (e) {
      throw dataError(e);
    }
  };
  const admin = (method, path, spec) => route(method, path, {
    auth: 'staff', role: 'admin', ...(spec.body ? { body: true } : {}), handler: wrap(spec.handler),
  });

  // Pública (loja): só nome, tipo e parcelas dos métodos ativos.
  route('GET', '/api/payment/methods', {
    auth: 'none',
    public: true,
    handler: wrap(async ({ req }) => {
      const { windowMs, quotePerClient } = config.limits;
      if (!rl.hit(`pay:${clientIp(req, config)}`, quotePerClient, windowMs).ok) throw new HttpError(429, 'rate_limited');
      // Formas ativas e o % do Pix (0 = sem desconto). Nunca instruções nem chave Pix.
      const d = await gotrue.rpc(undefined, 'store_payment_display', {});
      const pct = Number(d?.pixDiscountPercent);
      return ok(200, { methods: Array.isArray(d?.methods) ? d.methods : [], pixDiscountPercent: Number.isFinite(pct) ? pct : 0 });
    }),
  });

  admin('GET', '/api/admin/payments/gateway', { handler: async () => ok(200, gatewayStatus(config.mercadoPago)) });

  admin('GET', '/api/admin/payments/methods', {
    handler: async ({ session }) => {
      const rows = await gotrue.rest(session.accessToken, 'GET',
        'payment_methods?select=id,kind,name,instructions,max_installments,active&order=created_at.asc');
      return ok(200, {
        methods: (rows ?? []).map((m) => ({ id: m.id, kind: m.kind, name: m.name, instructions: m.instructions ?? '', maxInstallments: m.max_installments, active: m.active })),
      });
    },
  });

  const save = ({ session, body }, id) => {
    const b = parseBody(body, {
      kind: t.oneOf(PAYMENT_KINDS),
      name: t.str({ min: 2, max: 60 }),
      instructions: t.str({ max: 500, multiline: true }),
      maxInstallments: t.int({ min: 1, max: 12 }),
      active: t.bool(),
    }, { required: ['kind', 'name', 'active'] });
    return gotrue.rpc(session.accessToken, 'save_payment_method', {
      p_id: id, p_kind: b.kind, p_name: b.name, p_instructions: b.instructions ?? '',
      p_max_installments: b.maxInstallments ?? 1, p_active: b.active,
    });
  };
  admin('POST', '/api/admin/payments/methods', { body: true, handler: async (ctx) => ok(201, { id: await save(ctx, null) }) });
  admin('PUT', '/api/admin/payments/methods/:id', {
    body: true,
    handler: async (ctx) => {
      const id = requireUuid(ctx.params.id);
      await save(ctx, id);
      return ok(200, { id });
    },
  });
  admin('DELETE', '/api/admin/payments/methods/:id', {
    handler: async ({ session, params }) => {
      await gotrue.rpc(session.accessToken, 'delete_payment_method', { p_id: requireUuid(params.id) });
      return ok(200, {});
    },
  });

  // Desconto no Pix (0 a 30%). Quem aplica no pedido é o banco.
  admin('GET', '/api/admin/payments/pix-discount', {
    handler: async ({ session }) => ok(200, { percent: Number((await gotrue.rpc(session.accessToken, 'admin_payment_settings', {}))?.pixDiscountPercent ?? 0) }),
  });
  admin('PUT', '/api/admin/payments/pix-discount', {
    body: true,
    handler: async ({ session, body }) => {
      const p = body?.percent;
      if (typeof p !== 'number' || !Number.isFinite(p) || p < 0 || p > 30 || Math.round(p * 100) !== p * 100) throw new HttpError(422, 'validation_failed');
      await gotrue.rpc(session.accessToken, 'save_pix_discount', { p_percent: p });
      return ok(200, { percent: p });
    },
  });

  admin('PUT', '/api/admin/orders/:id/payment', {
    body: true,
    handler: async ({ session, params, body }) => {
      const b = parseBody(body, { methodId: (v) => (v === null ? null : t.uuid()(v)) }, { required: ['methodId'] });
      await gotrue.rpc(session.accessToken, 'set_order_payment', { p_order_id: requireUuid(params.id), p_method_id: b.methodId });
      return ok(200, {});
    },
  });
}
