import { createHmac, timingSafeEqual } from 'node:crypto';

// Mercado Pago "Checkout Pro": o cliente paga na página do próprio Mercado Pago, então nenhum dado de
// cartão passa por aqui. Quem confirma o pagamento é a consulta direta à API com o access token (o aviso
// recebido só diz QUE houve mudança). Documentação: preferências e notificações (webhooks) do Mercado Pago.

const TIMEOUT_MS = 15_000;
const EXPIRES_HOURS = 6; // precisa ser menor que o prazo de gateway_expire_pending (7 h)

export class GatewayError extends Error {
  constructor(status) {
    super(`gateway_${status}`);
    this.status = status;
  }
}

export function createMercadoPago({ accessToken, webhookSecret, apiUrl = 'https://api.mercadopago.com' }, { fetchImpl = fetch, now = Date.now } = {}) {
  async function call(path, { method = 'GET', body, idempotencyKey } = {}) {
    let res;
    try {
      res = await fetchImpl(`${apiUrl}${path}`, {
        method,
        headers: { Authorization: `Bearer ${accessToken}`, ...(body ? { 'Content-Type': 'application/json' } : {}), ...(idempotencyKey ? { 'X-Idempotency-Key': idempotencyKey } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new GatewayError(0);
    }
    if (!res.ok) throw new GatewayError(res.status);
    return res.json().catch(() => null);
  }

  return {
    // order: { id, number }, lines: [{title, quantity, unitPriceCents}], shippingCents, urls: { back, notification }
    // Com cupom, o Mercado Pago não aceita item negativo: vai um item só com o total já descontado.
    // payment: 'pix' mostra só o Pix na página do Mercado Pago (o desconto do Pix exige pagar por Pix);
    // 'card' esconde o Pix e o boleto.
    async createPreference({ order, lines, shippingCents, discountCents = 0, payment = 'card', urls }) {
      let items = lines.map((l, i) => ({
        id: `${order.number}-${i + 1}`, title: l.title, quantity: l.quantity, currency_id: 'BRL', unit_price: l.unitPriceCents / 100,
      }));
      if (shippingCents > 0) items.push({ id: `${order.number}-frete`, title: 'Frete', quantity: 1, currency_id: 'BRL', unit_price: shippingCents / 100 });
      if (discountCents > 0) {
        const total = lines.reduce((s, l) => s + l.unitPriceCents * l.quantity, 0) + shippingCents - discountCents;
        const count = lines.reduce((s, l) => s + l.quantity, 0);
        items = [{ id: `${order.number}`, title: `Pedido #${order.number} · Ramazzoni (${count} ${count === 1 ? 'peça' : 'peças'}, com desconto)`, quantity: 1, currency_id: 'BRL', unit_price: total / 100 }];
      }
      const back = (state) => `${urls.back}/?pedido=${order.number}&pagamento=${state}`;
      const data = await call('/checkout/preferences', {
        method: 'POST',
        body: {
          items,
          external_reference: order.id,
          notification_url: urls.notification,
          back_urls: { success: back('ok'), pending: back('pendente'), failure: back('falhou') },
          auto_return: 'approved',
          statement_descriptor: 'RAMAZZONI',
          payment_methods: {
            excluded_payment_types: (payment === 'pix' ? ['credit_card', 'debit_card', 'ticket', 'prepaid_card', 'atm'] : ['bank_transfer', 'ticket']).map((id) => ({ id })),
          },
          metadata: { payment: payment === 'pix' ? 'pix' : 'card' },
          expires: true,
          expiration_date_to: new Date(now() + EXPIRES_HOURS * 3_600_000).toISOString(),
        },
      });
      // Conta de teste usa o endereço de sandbox; a de produção, o normal.
      const url = String(accessToken).startsWith('TEST-') ? data?.sandbox_init_point : data?.init_point;
      if (typeof url !== 'string' || !/^https:\/\/[^\s]+$/.test(url)) throw new GatewayError(502);
      return { url };
    },

    async getPayment(id) {
      const d = await call(`/v1/payments/${encodeURIComponent(id)}`);
      return {
        id: String(d?.id ?? id), status: String(d?.status ?? ''), orderId: String(d?.external_reference ?? ''),
        amountCents: Math.round(Number(d?.transaction_amount) * 100),
        type: typeof d?.payment_type_id === 'string' ? d.payment_type_id : null,
        choice: d?.metadata?.payment === 'pix' ? 'pix' : d?.metadata?.payment === 'card' ? 'card' : null,
      };
    },

    // Estorno TOTAL (corpo vazio). Devolve a situação do estorno: approved, in_process, rejected...
    async refund(id, idempotencyKey) {
      const d = await call(`/v1/payments/${encodeURIComponent(id)}/refunds`, { method: 'POST', body: {}, idempotencyKey });
      return String(d?.status ?? '');
    },

    // Cabeçalho x-signature: "ts=...,v1=<hmac sha256 de id:<data.id>;request-id:<x-request-id>;ts:<ts>;>".
    verifySignature({ signature, requestId, dataId }) {
      const parts = Object.fromEntries(String(signature ?? '').split(',').map((p) => p.trim().split('=')));
      if (!parts.ts || !parts.v1 || !/^[0-9a-f]{64}$/.test(parts.v1)) return false;
      const manifest = `id:${String(dataId).toLowerCase()};request-id:${requestId ?? ''};ts:${parts.ts};`;
      const expected = createHmac('sha256', webhookSecret).update(manifest).digest();
      const given = Buffer.from(parts.v1, 'hex');
      return given.length === expected.length && timingSafeEqual(given, expected);
    },
  };
}
