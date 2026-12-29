import { HttpError } from './http.js';
import { UpstreamError } from './gotrue.js';
import { GatewayError } from './mercadopago.js';
import { applyFreeShipping, quote } from './shipping.js';
import { CODE_RE } from './promotions.js';
import { parseBody, patterns, t } from './validate.js';

const { SKU_RE } = patterns;

// Compra na loja: o cliente logado cria o PRÓPRIO pedido (preço, estoque e frete conferidos no banco com o
// token dele) e é enviado ao Mercado Pago. A confirmação chega pelo aviso (webhook) e é conferida na API.

function dataError(e) {
  if (!(e instanceof UpstreamError)) return e;
  if (e.status === 0 || e.status >= 500) return new HttpError(502, 'upstream_unavailable');
  if (e.status === 429) return new HttpError(429, 'rate_limited');
  if (e.status === 401) return new HttpError(401, 'session_expired');
  if (e.status === 403 || e.code === '42501') return new HttpError(403, 'forbidden');
  if (e.code === 'P0002') return new HttpError(404, e.msg === 'variant_not_found' ? 'item_unavailable' : 'not_found');
  if (e.code === '23514') return new HttpError(409, e.msg === 'too_many_pending' ? 'too_many_pending' : 'insufficient_stock');
  if (e.code === '22023') {
    const known = ['profile_required', 'address_required', 'shipping_method_invalid', 'price_required', 'invalid_items',
      'coupon_invalid', 'coupon_expired', 'coupon_not_started', 'coupon_min_not_reached', 'coupon_exhausted', 'coupon_already_used', 'coupon_not_applicable'];
    return new HttpError(422, known.includes(e.msg) ? e.msg : 'validation_failed');
  }
  return new HttpError(502, 'upstream_unavailable');
}

const bearer = (req) => /^Bearer ([A-Za-z0-9._-]{20,4000})$/.exec(String(req.headers.authorization ?? ''))?.[1] ?? null;

export function registerCheckoutRoutes({ route, gotrue, ok, log, rl, config, clientIp, mercadoPago, correios = null }) {
  const enabled = Boolean(mercadoPago && config.mercadoPago);
  const wrap = (handler) => async (ctx) => {
    try {
      return await handler(ctx);
    } catch (e) {
      throw dataError(e);
    }
  };

  route('GET', '/api/checkout/config', { auth: 'none', public: true, handler: async () => ok(200, { enabled }) });
  if (!enabled) return;

  const items = (v) => {
    if (!Array.isArray(v) || v.length < 1 || v.length > 50) throw new Error('invalid');
    return v.map((x) => {
      if (x === null || typeof x !== 'object' || Object.keys(x).some((k) => k !== 'sku' && k !== 'quantity') || !SKU_RE.test(x.sku)) throw new Error('invalid');
      return { sku: x.sku, quantity: t.int({ min: 1, max: 100 })(x.quantity) };
    });
  };

  // Frete conferido aqui, nunca aceito do navegador: `expected` é só o valor que o cliente viu na tela.
  // Correios: calcula de novo e cria o pedido com a chave do servidor. Fixo/retirada: o preço está no banco.
  async function createOrder(token, { items: list, methodId, addressId, shippingCents: expected, couponCode, payment = 'card' }) {
    const same = (cents) => {
      if (expected !== undefined && expected !== cents) throw new HttpError(409, 'shipping_changed');
    };
    const input = await gotrue.rpc(undefined, 'shipping_quote_input', { p_items: list });
    const method = input?.methods?.find((m) => m.id === methodId);
    const args = { p_items: list, p_method_id: methodId, p_address_id: addressId, ...(couponCode ? { p_coupon: couponCode.toUpperCase() } : {}), p_payment: payment };
    const account = await gotrue.rpc(token, 'account_get', {});
    const cep = account?.addresses?.find((a) => a.id === addressId)?.cep;
    if (method?.kind !== 'correios') {
      // Fixo/retirada: preço do banco, com a regra de frete grátis (o banco confere de novo).
      if (method) {
        const base = { id: method.id, priceCents: method.kind === 'pickup' ? 0 : method.priceCents };
        same(cep ? applyFreeShipping(input, cep, [base]).options[0].priceCents : base.priceCents);
      }
      return gotrue.rpc(token, 'store_checkout_create', args);
    }
    if (!cep) throw new HttpError(422, 'address_required');
    // O banco recebe o valor real dos Correios e zera sozinho quando a regra de frete grátis vale.
    const { options: real } = await quote({ ...input, free: null, methods: [method] }, cep, correios, log);
    if (!real.length) throw new HttpError(502, 'shipping_unavailable');
    same(applyFreeShipping(input, cep, real).options[0].priceCents); // o que o cliente viu, já com frete grátis
    return gotrue.rpc(token, 'store_checkout_create_quoted', {
      ...args, p_key: config.mercadoPago.dbKey, p_shipping_cents: real[0].priceCents, p_cep: cep,
    });
  }

  route('POST', '/api/checkout/start', {
    auth: 'none',
    public: true,
    body: true,
    handler: wrap(async ({ req, body }) => {
      const token = bearer(req);
      if (!token) throw new HttpError(401, 'unauthenticated');
      const { windowMs, checkoutPerClient } = config.limits;
      if (!rl.hit(`checkout:${clientIp(req, config)}`, checkoutPerClient, windowMs).ok) throw new HttpError(429, 'rate_limited');
      const b = parseBody(body, {
        items, methodId: t.uuid(), addressId: t.uuid(), shippingCents: t.int({ min: 0, max: 10_000_000 }),
        couponCode: t.str({ max: 30, re: /^$|^[A-Za-z0-9][A-Za-z0-9_-]{2,29}$/ }),
        payment: t.oneOf(['pix', 'card']),
      }, { required: ['items', 'methodId', 'addressId'] });

      // Libera o estoque de quem abandonou o pagamento. Falha aqui não impede a compra.
      await gotrue.rpc(undefined, 'gateway_expire_pending', { p_key: config.mercadoPago.dbKey }).catch(() => {});

      const order = await createOrder(token, b);
      try {
        const { url } = await mercadoPago.createPreference({
          order, lines: order.items, shippingCents: order.shippingCents, discountCents: order.discountCents ?? 0, payment: order.payment ?? b.payment ?? 'card',
          urls: { back: config.storeOrigins[0], notification: `${config.mercadoPago.publicApiUrl}/api/checkout/webhook` },
        });
        log('checkout_started', { order: order.number });
        return ok(201, { url, number: order.number, totalCents: order.totalCents });
      } catch (e) {
        // Sem link de pagamento não há pedido: o estoque volta na hora.
        await gotrue.rpc(token, 'store_checkout_cancel', { p_order_id: order.id }).catch(() => {});
        log('checkout_gateway_failed', { order: order.number, status: e instanceof GatewayError ? e.status : 'unknown' });
        throw new HttpError(502, 'gateway_unavailable');
      }
    }),
  });

  // Prévia do cupom para o cliente logado. O pedido confere tudo de novo no banco.
  route('POST', '/api/checkout/coupon', {
    auth: 'none',
    public: true,
    body: true,
    handler: wrap(async ({ req, body }) => {
      const token = bearer(req);
      if (!token) throw new HttpError(401, 'unauthenticated');
      const { windowMs, quotePerClient } = config.limits;
      if (!rl.hit(`coupon:${clientIp(req, config)}`, quotePerClient, windowMs).ok) throw new HttpError(429, 'rate_limited');
      const b = parseBody(body, { code: t.str({ min: 3, max: 30, re: CODE_RE }), items, shippingCents: t.int({ min: 0, max: 10_000_000 }) },
        { required: ['code', 'items', 'shippingCents'] });
      const r = await gotrue.rpc(token, 'coupon_preview', { p_code: b.code.toUpperCase(), p_items: b.items, p_shipping_cents: b.shippingCents });
      return ok(200, { code: r.code, kind: r.kind, value: r.value, discountCents: r.discountCents, subtotalCents: r.subtotalCents });
    }),
  });

  // Aviso do Mercado Pago (servidor para servidor, sem cookie nem Origin). Sempre confirma na API.
  route('POST', '/api/checkout/webhook', {
    auth: 'none',
    webhook: true,
    body: true,
    handler: async ({ req, body, query }) => {
      const { windowMs, webhookPerClient } = config.limits;
      if (!rl.hit(`mpwh:${clientIp(req, config)}`, webhookPerClient, windowMs).ok) throw new HttpError(429, 'rate_limited');
      const dataId = String(query.get('data.id') ?? body?.data?.id ?? '');
      const type = String(query.get('type') ?? body?.type ?? '');
      if (type !== 'payment' || !/^[0-9]{1,20}$/.test(dataId)) return ok(200, { ignored: true });
      if (!mercadoPago.verifySignature({ signature: req.headers['x-signature'], requestId: req.headers['x-request-id'], dataId })) {
        log('checkout_webhook_bad_signature', {});
        throw new HttpError(401, 'invalid_signature');
      }
      let payment;
      try {
        payment = await mercadoPago.getPayment(dataId);
      } catch (e) {
        // Erro temporário: o Mercado Pago tenta de novo. Pagamento inexistente: nada a fazer.
        if (e instanceof GatewayError && e.status === 404) return ok(200, { ignored: true });
        throw new HttpError(502, 'gateway_unavailable');
      }
      if (payment.status !== 'approved' && payment.status !== 'refunded') return ok(200, { status: payment.status });
      // Pedido com desconto do Pix só vale pago por Pix (a página do Mercado Pago já esconde as outras formas).
      if (payment.status === 'approved' && payment.choice === 'pix' && payment.type && payment.type !== 'bank_transfer') {
        log('checkout_pix_paid_other_way', { type: payment.type });
        return ok(200, { ignored: true });
      }
      try {
        if (payment.status === 'refunded') { // estorno feito aqui ou direto no site do Mercado Pago
          const result = await gotrue.rpc(undefined, 'gateway_mark_refunded', { p_key: config.mercadoPago.dbKey, p_order_id: payment.orderId, p_ref: payment.id });
          log('checkout_payment_refunded', { result });
          return ok(200, { result });
        }
        const result = await gotrue.rpc(undefined, 'gateway_confirm_payment', {
          p_key: config.mercadoPago.dbKey, p_order_id: payment.orderId, p_ref: payment.id, p_amount_cents: payment.amountCents,
        });
        log('checkout_payment_confirmed', { result });
        return ok(200, { result });
      } catch (e) {
        if (e instanceof UpstreamError && (e.status === 0 || e.status >= 500)) throw new HttpError(502, 'upstream_unavailable');
        // Valor diferente, pedido inexistente ou chave errada: não adianta repetir; fica no registro.
        log('checkout_confirm_rejected', { status: e instanceof UpstreamError ? e.status : 'unknown', msg: e?.msg ?? null });
        return ok(200, { ignored: true });
      }
    },
  });
}
