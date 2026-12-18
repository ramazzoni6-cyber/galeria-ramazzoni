import { HttpError } from './http.js';
import { UpstreamError } from './gotrue.js';
import { GatewayError } from './mercadopago.js';
import { shortHash } from './log.js';
import { parseBody, requireUuid, t } from './validate.js';

// Cancelamento, devolução e reembolso (somente administrador com MFA). O banco decide SE pode; o Mercado Pago
// devolve o dinheiro; só depois o pedido é marcado como reembolsado, com a chave do servidor.

const CONFLICTS = ['invalid_transition', 'refund_not_allowed', 'return_not_received'];

function dataError(e) {
  if (!(e instanceof UpstreamError)) return e;
  if (e.status === 0 || e.status >= 500) return new HttpError(502, 'upstream_unavailable');
  if (e.status === 429) return new HttpError(429, 'rate_limited');
  if (e.status === 401) return new HttpError(401, 'session_expired');
  if (e.status === 403 || e.code === '42501') return new HttpError(403, 'forbidden');
  if (e.code === 'P0002') return new HttpError(404, 'not_found');
  if (e.code === '22023' && CONFLICTS.includes(e.msg)) return new HttpError(409, e.msg);
  if (e.code === '22023' && e.msg === 'message_required') return new HttpError(422, 'message_required');
  if (e.code === '22023' || e.code === '23514') return new HttpError(422, 'validation_failed');
  return new HttpError(502, 'upstream_unavailable');
}

export function registerReturnRoutes({ route, gotrue, ok, log, config, mercadoPago, now = Date.now }) {
  const def = (method, path, handler) => route(method, path, {
    auth: 'staff', role: 'admin', body: true,
    handler: async (ctx) => {
      try {
        return await handler(ctx);
      } catch (e) {
        throw dataError(e);
      }
    },
  });

  def('PUT', '/api/admin/orders/:id/return', async ({ session, params, body }) => {
    const id = requireUuid(params.id);
    const b = parseBody(body, { action: t.oneOf(['message', 'received', 'rejected']), message: t.str({ max: 500, multiline: true }) }, { required: ['action'] });
    await gotrue.rpc(session.accessToken, 'set_order_return', { p_order_id: id, p_action: b.action, p_message: b.message ?? '' });
    log('order_return_set', { uid: shortHash(session.userId), action: b.action });
    return ok(200, {});
  });

  def('POST', '/api/admin/orders/:id/refund', async ({ session, params, body }) => {
    const id = requireUuid(params.id);
    const b = parseBody(body, { restock: t.bool() });
    if (!mercadoPago) throw new HttpError(409, 'refund_not_configured');
    const { ref, totalCents, number } = await gotrue.rpc(session.accessToken, 'order_refund_begin', { p_order_id: id, p_restock: b.restock ?? false });
    const uid = shortHash(session.userId);
    try {
      const payment = await mercadoPago.getPayment(ref);
      if (payment.orderId !== id || payment.amountCents !== totalCents) throw new HttpError(409, 'refund_mismatch');
      // Já devolvido (tentativa anterior ou direto no site do Mercado Pago): só falta registrar aqui.
      if (payment.status !== 'refunded') {
        if (payment.status !== 'approved') throw new HttpError(409, 'refund_not_allowed');
        // Estorno total. A chave junta cliques repetidos; o Mercado Pago não devolve mais do que foi pago.
        const status = await mercadoPago.refund(ref, `refund-${id}-${Math.floor(now() / 60_000)}`);
        if (status !== 'approved') {
          log('order_refund_not_done', { uid, order: number, status });
          // Em análise: quando concluir, o aviso do Mercado Pago atualiza o pedido.
          if (status === 'in_process') return ok(202, { result: 'in_process' });
          throw new HttpError(409, 'refund_rejected');
        }
      }
    } catch (e) {
      if (!(e instanceof GatewayError)) throw e;
      log('order_refund_failed', { uid, order: number, status: e.status });
      throw e.status === 0 || e.status === 429 || e.status >= 500 ? new HttpError(502, 'gateway_unavailable') : new HttpError(409, 'refund_rejected');
    }
    await gotrue.rpc(session.accessToken, 'gateway_mark_refunded', { p_key: config.mercadoPago.dbKey, p_order_id: id, p_ref: ref });
    log('order_refunded', { uid, order: number });
    return ok(200, { result: 'refunded' });
  });
}
