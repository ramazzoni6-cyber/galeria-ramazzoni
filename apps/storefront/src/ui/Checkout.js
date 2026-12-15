import { formatCentsToBRL } from '../utils/Formatters.js';

import { requestQuote } from './ShippingQuote.js';

// Pagamento na sacola (Fases 13/14). Só aparece se o servidor disser que o Mercado Pago está ligado.
// O cliente escolhe endereço e frete; preço, estoque e frete são conferidos no servidor.
// O pagamento acontece na página do Mercado Pago: nenhum dado de cartão passa por aqui.

const MESSAGES = {
  unauthenticated: 'Entre na sua conta para pagar.',
  session_expired: 'Sua sessão expirou. Entre de novo.',
  insufficient_stock: 'Uma das peças não tem mais estoque suficiente. Ajuste a quantidade.',
  item_unavailable: 'Uma das peças não está mais disponível para compra.',
  profile_required: 'Complete seu cadastro em Minha conta (nome e aceite da privacidade).',
  address_required: 'Escolha um endereço cadastrado em Minha conta.',
  shipping_method_invalid: 'Essa forma de envio não está mais disponível. Calcule de novo.',
  too_many_pending: 'Você tem pagamentos em aberto. Conclua ou aguarde alguns instantes antes de abrir outro.',
  gateway_unavailable: 'Não consegui abrir o pagamento agora. Tente de novo em instantes.',
  rate_limited: 'Muitas tentativas. Aguarde um pouco.',
};
const GENERIC = 'Não foi possível iniciar o pagamento. Tente de novo ou finalize pelo WhatsApp.';

export function isPaymentUrl(value) {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && /(^|\.)mercadopago\.com(\.br)?$/.test(u.hostname);
  } catch {
    return false;
  }
}

export async function loadCheckoutConfig(apiUrl, fetchImpl = (...a) => fetch(...a)) {
  try {
    const res = await fetchImpl(`${apiUrl}/api/checkout/config`);
    return res.ok && (await res.json()).enabled === true;
  } catch {
    return false;
  }
}

export async function startCheckout(apiUrl, token, payload, fetchImpl = (...a) => fetch(...a)) {
  const res = await fetchImpl(`${apiUrl}/api/checkout/start`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw Object.assign(new Error('checkout'), { code: data?.error ?? '' });
  if (!isPaymentUrl(data?.url)) throw Object.assign(new Error('checkout'), { code: 'gateway_unavailable' });
  return data;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export class Checkout {
  constructor({ apiUrl, account, onSignIn, onRedirect = (url) => window.location.assign(url) }) {
    this.apiUrl = apiUrl;
    this.account = account; // AccountService
    this.onSignIn = onSignIn;
    this.onRedirect = onRedirect;
    this.enabled = null;
  }

  async init() {
    this.enabled = await loadCheckoutConfig(this.apiUrl);
    return this.enabled;
  }

  // Devolve o bloco de pagamento ou null (quando desligado). Chamar só depois de init().
  render(items) {
    if (!this.enabled || !this.account || !items.length) return null;
    const box = el('div', 'checkout-box');
    box.append(el('h3', 'checkout-title', 'Pagar pelo site'));
    if (!this.account.hasSession()) {
      const note = el('p', 'product-card-price-note', 'Para pagar pelo site você precisa de uma conta (e-mail e senha).');
      const btn = el('button', 'btn btn-gold', 'Entrar para pagar');
      btn.type = 'button';
      btn.addEventListener('click', () => this.onSignIn?.());
      box.append(note, btn);
      return box;
    }
    const status = el('p', 'checkout-status', 'Carregando seus endereços…');
    status.setAttribute('role', 'status');
    box.append(status);
    this.fill(box, status, items);
    return box;
  }

  async fill(box, status, items) {
    let data;
    try {
      data = await this.account.load();
    } catch {
      status.textContent = 'Não consegui carregar sua conta. Entre de novo em Minha conta.';
      return;
    }
    const addresses = data?.addresses ?? [];
    if (!data?.profile || !addresses.length) {
      status.textContent = 'Cadastre seu nome, aceite a privacidade e adicione um endereço em Minha conta para pagar pelo site.';
      return;
    }
    const addrSelect = el('select', 'checkout-select');
    addrSelect.id = 'checkout-address';
    for (const a of addresses) {
      const o = el('option', '', `${a.recipient} — ${a.street}, ${a.number}, ${a.city}/${a.state}`);
      o.value = a.id;
      addrSelect.append(o);
    }
    const addrLabel = el('label', '', 'Entregar em');
    addrLabel.setAttribute('for', 'checkout-address');
    const methodSelect = el('select', 'checkout-select');
    methodSelect.id = 'checkout-method';
    const methodLabel = el('label', '', 'Forma de envio');
    methodLabel.setAttribute('for', 'checkout-method');
    const total = el('p', 'checkout-total');
    const pay = el('button', 'btn btn-gold bag-checkout-btn', 'Pagar com Mercado Pago');
    pay.type = 'button';
    pay.disabled = true;
    const subtotal = items.reduce((s, i) => s + i.lineTotalCents, 0);
    let options = [];

    const showTotal = () => {
      const o = options.find((x) => x.id === methodSelect.value);
      total.textContent = o ? `Total com frete: ${formatCentsToBRL(subtotal + o.priceCents)}` : '';
      pay.disabled = !o;
    };
    const loadMethods = async () => {
      pay.disabled = true;
      methodSelect.replaceChildren();
      options = [];
      status.textContent = 'Calculando o frete…';
      const address = addresses.find((a) => a.id === addrSelect.value);
      try {
        const quote = await requestQuote(this.apiUrl, address.cep, items);
        // Por enquanto só frete fixo e retirada podem ser pagos pelo site.
        options = quote.options.filter((o) => o.kind === 'fixed' || o.kind === 'pickup');
      } catch {
        options = [];
      }
      for (const o of options) {
        const opt = el('option', '', `${o.name}: ${o.priceCents === 0 ? 'grátis' : formatCentsToBRL(o.priceCents)}`);
        opt.value = o.id;
        methodSelect.append(opt);
      }
      status.textContent = options.length ? '' : 'Nenhuma forma de envio disponível para pagar pelo site. Finalize pelo WhatsApp.';
      showTotal();
    };
    addrSelect.addEventListener('change', loadMethods);
    methodSelect.addEventListener('change', showTotal);

    pay.addEventListener('click', async () => {
      pay.disabled = true;
      status.textContent = 'Abrindo o pagamento…';
      try {
        const { url } = await startCheckout(this.apiUrl, await this.account.token(), {
          items: items.map((i) => ({ sku: i.sku, quantity: i.quantity })),
          methodId: methodSelect.value,
          addressId: addrSelect.value,
        });
        this.onRedirect(url);
      } catch (e) {
        status.textContent = MESSAGES[e.code] ?? GENERIC;
        pay.disabled = false;
      }
    });

    box.append(addrLabel, addrSelect, methodLabel, methodSelect, total, pay,
      el('p', 'product-card-price-note', 'Você será levado ao Mercado Pago para pagar. O pedido só é confirmado após a aprovação do pagamento.'));
    await loadMethods();
  }
}
