import { formatCentsToBRL } from '../utils/Formatters.js';

import { freeShippingNote, requestQuote } from './ShippingQuote.js';
import { loadPayment, percentText } from './PaymentInfo.js';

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
  shipping_changed: 'O valor do frete mudou. Confira o novo valor e escolha de novo.',
  shipping_unavailable: 'Os Correios não responderam agora. Tente de novo ou escolha outra forma de envio.',
  too_many_pending: 'Você tem pagamentos em aberto. Conclua ou aguarde alguns instantes antes de abrir outro.',
  gateway_unavailable: 'Não consegui abrir o pagamento agora. Tente de novo em instantes.',
  rate_limited: 'Muitas tentativas. Aguarde um pouco.',
  invalid_items: 'Uma das peças da sacola não está à venda. Remova-a e tente de novo.',
  validation_failed: 'Uma das peças da sacola não está à venda. Remova-a e tente de novo.',
  invalid_request: 'Uma das peças da sacola não está à venda. Remova-a e tente de novo.',
  upstream_unavailable: 'O servidor da loja não respondeu. Tente de novo em instantes.',
  price_required: 'Uma das peças está sem preço cadastrado e não pode ser comprada agora.',
  not_found: 'O endereço ou a forma de envio não foi encontrado. Volte e escolha de novo.',
  forbidden: 'Sua conta não tem permissão para pagar pelo site.',
};
export const COUPON_MESSAGES = {
  coupon_invalid: 'Cupom não encontrado. Confira o código.',
  coupon_expired: 'Esse cupom já venceu.',
  coupon_not_started: 'Esse cupom ainda não começou a valer.',
  coupon_min_not_reached: 'Esse cupom pede um valor mínimo de compra maior.',
  coupon_exhausted: 'Esse cupom já foi usado o número máximo de vezes.',
  coupon_already_used: 'Você já usou esse cupom.',
  coupon_not_applicable: 'Esse cupom não vale para as peças ou o frete escolhidos.',
  validation_failed: 'Código de cupom inválido.',
  rate_limited: 'Muitas tentativas. Aguarde um pouco.',
};
Object.assign(MESSAGES, COUPON_MESSAGES, { validation_failed: MESSAGES.validation_failed });

// Peças do catálogo de exemplo (sem cadastro no painel) não podem ser compradas pelo site.
const PUBLISHED_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isSellable = (item) => PUBLISHED_ID.test(String(item?.productId ?? ''));
const GENERIC = 'Não foi possível iniciar o pagamento. Tente de novo em instantes.';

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

export async function previewCoupon(apiUrl, token, payload, fetchImpl = (...a) => fetch(...a)) {
  const res = await fetchImpl(`${apiUrl}/api/checkout/coupon`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw Object.assign(new Error('coupon'), { code: data?.error ?? '' });
  return data;
}

// Valores do resumo com o cupom e o desconto do Pix (o servidor confere tudo de novo na hora de pagar).
// O Pix vale sobre os produtos já com cupom de produto; nunca sobre o frete (igual ao banco).
export function totals(subtotal, shippingCents, coupon, pixPercent = 0) {
  const sub = Number.isInteger(coupon?.subtotalCents) ? coupon.subtotalCents : subtotal;
  const discount = coupon?.discountCents ?? 0;
  const productCoupon = coupon && (coupon.kind === 'percent' || coupon.kind === 'fixed') ? discount : 0;
  let pix = pixPercent > 0 ? Math.floor((Math.max(0, sub - productCoupon) * pixPercent) / 100) : 0;
  pix = Math.max(0, Math.min(pix, sub + shippingCents - discount - 100));
  return { subtotal: sub, discount, pix, total: Math.max(0, sub + shippingCents - discount - pix) };
}

// Escolhas de pagamento conforme as formas ativas no painel. Sem lista, nenhuma escolha (vale cartão).
export function paymentChoices(payment) {
  const kinds = new Set((payment?.methods ?? []).map((m) => m.kind));
  const out = [];
  if (kinds.has('pix')) out.push({ value: 'pix', title: 'Pix', percent: payment.pixDiscountPercent ?? 0 });
  if (kinds.has('credit_card') || kinds.has('debit_card')) {
    const card = payment.methods.find((m) => m.kind === 'credit_card');
    out.push({ value: 'card', title: 'Cartão', installments: card?.maxInstallments ?? 1 });
  }
  return out;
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

// Formas de envio que o servidor sabe conferir e cobrar.
export const isPayableOption = (o) => ['fixed', 'pickup', 'correios'].includes(o?.kind);

const STEPS = ['Endereço', 'Entrega', 'Pagamento'];
const price = (c) => (c === 0 ? 'Grátis' : formatCentsToBRL(c));

export class Checkout {
  constructor({ apiUrl, account, onSignIn, onRedirect = (url) => window.location.assign(url) }) {
    this.apiUrl = apiUrl;
    this.account = account; // AccountService
    this.onSignIn = onSignIn;
    this.onRedirect = onRedirect;
    this.enabled = null;
    this.reset();
  }

  reset() {
    this.step = 1;
    this.addressId = '';
    this.methodId = '';
    this.quoteKey = '';
    this.options = [];
    this.coupon = null;
    this.payment = ''; // 'pix' ou 'card'
  }

  // Uma consulta por vez: quem chamar durante a espera recebe a mesma resposta.
  init() {
    this.pending ??= loadCheckoutConfig(this.apiUrl).then((on) => {
      this.enabled = on;
      this.pending = null;
      return on;
    });
    return this.pending;
  }

  // Devolve a finalização em etapas. Se o servidor ainda não respondeu, espera por ele aqui mesmo.
  render(items) {
    const box = el('div', 'checkout-box');
    if (this.enabled) this.paint(box, items);
    else this.connect(box, items);
    return box;
  }

  // O servidor pode estar "dormindo" e levar até um minuto para responder.
  async connect(box, items) {
    const status = el('p', 'checkout-status', 'Preparando o pagamento… Isso pode levar até 1 minuto.');
    status.setAttribute('role', 'status');
    box.replaceChildren(status);
    if (await this.init()) {
      box.replaceChildren();
      this.paint(box, items);
      return;
    }
    const retry = el('button', 'btn btn-gold bag-checkout-btn', 'Tentar de novo');
    retry.type = 'button';
    retry.addEventListener('click', () => this.connect(box, items));
    status.textContent = 'Não consegui abrir o pagamento agora. Sua sacola continua salva.';
    box.append(retry);
  }

  paint(box, items) {
    const samples = items.filter((i) => !isSellable(i));
    if (samples.length) {
      box.append(el('h3', 'checkout-heading', 'Peça ainda não disponível'),
        el('p', 'checkout-help', `${[...new Set(samples.map((i) => i.name))].join(', ')} é peça de exemplo da galeria e ainda não está à venda pelo site. Volte à sacola e remova para continuar.`));
      return;
    }
    if (!this.account.hasSession()) {
      const btn = el('button', 'btn btn-gold bag-checkout-btn', 'Entrar ou criar conta');
      btn.type = 'button';
      btn.addEventListener('click', () => this.onSignIn?.());
      box.append(el('h3', 'checkout-heading', 'Entre para finalizar'),
        el('p', 'checkout-help', 'Para pagar pelo site você precisa de uma conta. Assim você acompanha o pedido do pagamento à entrega.'), btn);
      return;
    }
    const status = el('p', 'checkout-status', 'Carregando seus endereços…');
    status.setAttribute('role', 'status');
    box.append(status);
    this.fill(box, status, items);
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
      const btn = el('button', 'btn btn-gold bag-checkout-btn', 'Completar cadastro');
      btn.type = 'button';
      btn.addEventListener('click', () => this.onSignIn?.());
      box.replaceChildren(el('h3', 'checkout-heading', 'Falta pouco'),
        el('p', 'checkout-help', 'Cadastre seu nome, aceite a política de privacidade e adicione um endereço de entrega em Minha conta.'), btn);
      return;
    }
    if (!addresses.some((a) => a.id === this.addressId)) this.addressId = addresses[0].id;
    const subtotal = items.reduce((s, i) => s + i.lineTotalCents, 0);
    status.textContent = '';

    const draw = async () => {
      const stepper = el('ol', 'checkout-steps');
      STEPS.forEach((label, i) => {
        const n = i + 1;
        const b = el('button', `checkout-step${n === this.step ? ' is-current' : ''}${n < this.step ? ' is-done' : ''}`);
        b.type = 'button';
        b.disabled = n > this.step;
        if (n === this.step) b.setAttribute('aria-current', 'step');
        b.append(el('span', 'checkout-step-n', n < this.step ? '✓' : String(n)), el('span', '', label));
        b.addEventListener('click', () => { this.step = n; draw(); });
        const li = el('li');
        li.append(b);
        stepper.append(li);
      });

      const panel = el('div', 'checkout-panel');
      const choice = (name, value, checked, title, detail, priceText, disabled = false) => {
        const id = `ck-${name}-${value}`;
        const input = el('input');
        Object.assign(input, { type: 'radio', name: `checkout-${name}`, id, value, checked, disabled });
        const label = el('label', `checkout-choice${checked ? ' is-checked' : ''}${disabled ? ' is-disabled' : ''}`);
        label.setAttribute('for', id);
        const txt = el('span', 'checkout-choice-text');
        txt.append(el('strong', '', title), el('span', '', detail));
        label.append(input, txt);
        if (priceText) label.append(el('span', 'checkout-choice-price', priceText));
        return { input, label };
      };

      const nav = el('div', 'checkout-nav');
      const back = el('button', 'btn btn-ghost', 'Voltar');
      back.type = 'button';
      back.addEventListener('click', () => { this.step -= 1; draw(); });
      if (this.step > 1) nav.append(back);

      if (this.step === 1) {
        panel.append(el('h3', 'checkout-heading', 'Para onde vamos enviar?'));
        for (const a of addresses) {
          const c = choice('address', a.id, a.id === this.addressId, a.recipient,
            `${a.street}, ${a.number}${a.complement ? ` · ${a.complement}` : ''} · ${a.district} · ${a.city}/${a.state} · CEP ${a.cep.replace(/(\d{5})(\d{3})/, '$1-$2')}`);
          c.input.addEventListener('change', () => { this.addressId = a.id; this.methodId = ''; draw(); });
          panel.append(c.label);
        }
        const more = el('button', 'checkout-link', '+ Novo endereço (em Minha conta)');
        more.type = 'button';
        more.addEventListener('click', () => this.onSignIn?.());
        panel.append(more);
        const next = el('button', 'btn btn-gold', 'Continuar');
        next.type = 'button';
        next.addEventListener('click', () => { this.step = 2; draw(); });
        nav.append(next);
      }

      if (this.step === 2) {
        panel.append(el('h3', 'checkout-heading', 'Como você quer receber?'));
        const address = addresses.find((a) => a.id === this.addressId);
        const key = `${address.cep}|${items.map((i) => `${i.sku}:${i.quantity}`).join(',')}`;
        if (key !== this.quoteKey) {
          status.textContent = 'Calculando o frete…';
          box.replaceChildren(stepper, status);
          try {
            const data = await requestQuote(this.apiUrl, address.cep, items);
            this.options = data.options ?? [];
            this.freeNote = freeShippingNote(data.freeShipping);
            this.quoteKey = key;
          } catch {
            this.options = [];
            this.freeNote = null;
            this.quoteKey = ''; // falhou: calcula de novo na próxima vez
          }
          status.textContent = '';
        }
        const payable = this.options.filter(isPayableOption);
        if (!payable.some((o) => o.id === this.methodId)) this.methodId = payable[0]?.id ?? '';
        if (this.freeNote) panel.append(el('p', 'checkout-free', this.freeNote));
        for (const o of this.options) {
          const ok = isPayableOption(o);
          const days = o.days == null ? '' : `Chega em até ${o.days} ${o.days === 1 ? 'dia útil' : 'dias úteis'}`;
          const c = choice('method', o.id, ok && o.id === this.methodId, o.name,
            ok ? (days || (o.kind === 'pickup' ? 'Retire na loja em Franca/SP' : o.free ? 'Frete grátis' : 'Entrega com valor fixo')) : `${days ? `${days} · ` : ''}indisponível para pagamento no site`,
            price(o.priceCents), !ok);
          c.input.addEventListener('change', () => { this.methodId = o.id; draw(); });
          panel.append(c.label);
        }
        if (!payable.length) {
          panel.append(el('p', 'checkout-help', 'Não consegui calcular o frete para este endereço agora.'));
          const retry = el('button', 'btn btn-gold', 'Calcular de novo');
          retry.type = 'button';
          retry.addEventListener('click', () => { this.quoteKey = ''; draw(); });
          nav.append(retry);
        } else {
          const next = el('button', 'btn btn-gold', 'Continuar');
          next.type = 'button';
          next.disabled = !this.methodId;
          next.addEventListener('click', () => { this.step = 3; draw(); });
          nav.append(next);
        }
      }

      const method = this.options.find((o) => o.id === this.methodId && isPayableOption(o));
      const couponKey = `${this.quoteKey}|${this.methodId}|${method?.priceCents}`;
      if (this.coupon && this.coupon.key !== couponKey) this.coupon = null; // mudou frete ou sacola: aplica de novo
      const payInfo = this.step === 3 ? await loadPayment(this.apiUrl) : null;
      const choices = paymentChoices(payInfo);
      if (!choices.some((c) => c.value === this.payment)) this.payment = choices[0]?.value ?? '';
      const pixChoice = choices.find((c) => c.value === 'pix');
      const pixPercent = this.payment === 'pix' ? pixChoice?.percent ?? 0 : 0;
      const sum = totals(subtotal, this.step > 1 && method ? method.priceCents : 0, this.coupon, pixPercent);
      if (this.step === 3) {
        const couponBox = el('div', 'checkout-coupon');
        if (this.coupon) {
          const remove = el('button', 'btn btn-ghost', 'Remover');
          remove.type = 'button';
          remove.addEventListener('click', () => { this.coupon = null; draw(); });
          couponBox.append(el('p', 'checkout-coupon-ok', `Cupom ${this.coupon.code} aplicado: −${formatCentsToBRL(this.coupon.discountCents)}`), remove);
        } else {
          const label = el('label', '', 'Tem um cupom de desconto?');
          label.setAttribute('for', 'checkout-coupon');
          const input = el('input');
          Object.assign(input, { id: 'checkout-coupon', maxLength: 30, autocomplete: 'off', placeholder: 'Digite o código' });
          input.setAttribute('autocapitalize', 'characters');
          const apply = el('button', 'btn btn-ghost', 'Aplicar');
          apply.type = 'submit';
          const form = el('form', 'checkout-coupon-row');
          form.append(input, apply);
          form.addEventListener('submit', async (event) => {
            event.preventDefault();
            const code = input.value.trim().toUpperCase();
            if (!/^[A-Z0-9][A-Z0-9_-]{2,29}$/.test(code)) { status.textContent = COUPON_MESSAGES.coupon_invalid; return; }
            apply.disabled = true;
            status.textContent = 'Conferindo o cupom…';
            try {
              const r = await previewCoupon(this.apiUrl, await this.account.token(), {
                code, items: items.map((i) => ({ sku: i.sku, quantity: i.quantity })), shippingCents: method?.priceCents ?? 0,
              });
              this.coupon = { ...r, key: couponKey };
              await draw();
              status.textContent = 'Cupom aplicado.';
            } catch (e) {
              status.textContent = COUPON_MESSAGES[e?.code] ?? MESSAGES[e?.code] ?? 'Não consegui conferir o cupom agora. Tente de novo.';
              apply.disabled = false;
            }
          });
          couponBox.append(label, form);
        }
        panel.append(couponBox);
        panel.append(el('h3', 'checkout-heading', 'Pagamento'));
        if (choices.length > 1) {
          const list = el('div', 'checkout-options');
          list.setAttribute('role', 'radiogroup');
          list.setAttribute('aria-label', 'Forma de pagamento');
          for (const c of choices) {
            const detail = c.value === 'pix'
              ? (c.percent > 0 ? `${percentText(c.percent)} de desconto nos produtos · aprovação na hora` : 'Aprovação na hora')
              : (c.installments > 1 ? `Crédito em até ${c.installments}x ou débito` : 'Crédito ou débito');
            const t = totals(subtotal, method ? method.priceCents : 0, this.coupon, c.value === 'pix' ? c.percent : 0);
            const { input, label } = choice('pagamento', c.value, this.payment === c.value, c.title, detail, formatCentsToBRL(t.total));
            input.addEventListener('change', () => { this.payment = c.value; draw(); });
            list.append(label);
          }
          panel.append(list);
        }
        panel.append(el('p', 'checkout-help', this.payment === 'pix'
          ? 'Você será levado a uma página segura do Mercado Pago para pagar com Pix (QR Code ou copia e cola). O pedido é confirmado assim que o pagamento for aprovado.'
          : 'Você será levado a uma página segura do Mercado Pago para pagar. Nós não vemos nem guardamos os dados do seu cartão. O pedido é confirmado assim que o pagamento for aprovado.'));
        const pay = el('button', 'btn btn-gold', `Pagar ${formatCentsToBRL(sum.total)}${this.payment === 'pix' ? ' no Pix' : ' no Mercado Pago'}`);
        pay.type = 'button';
        pay.disabled = !method;
        pay.addEventListener('click', async () => {
          pay.disabled = true;
          status.textContent = 'Abrindo o pagamento…';
          try {
            const { url } = await startCheckout(this.apiUrl, await this.account.token(), {
              items: items.map((i) => ({ sku: i.sku, quantity: i.quantity })),
              methodId: this.methodId,
              addressId: this.addressId,
              shippingCents: method.priceCents, // só para o servidor avisar se mudou; quem decide é ele
              ...(this.coupon ? { couponCode: this.coupon.code } : {}),
              ...(this.payment ? { payment: this.payment } : {}),
            });
            this.onRedirect(url);
          } catch (e) {
            // O código ajuda a loja a entender o problema (nunca traz dado pessoal).
            const code = e?.code || (e instanceof TypeError ? 'rede' : 'desconhecido');
            status.textContent = `${MESSAGES[e.code] ?? GENERIC} (código: ${code})`;
            pay.disabled = false;
            if (COUPON_MESSAGES[code] && code !== 'validation_failed' && code !== 'rate_limited') {
              this.coupon = null; // cupom deixou de valer: tira e mostra o motivo
              const message = status.textContent;
              await draw();
              status.textContent = message;
            }
            if (code === 'shipping_changed' || code === 'shipping_unavailable') {
              this.quoteKey = ''; // recalcula o frete
              this.step = 2;
              const message = status.textContent;
              await draw();
              status.textContent = message;
            }
          }
        });
        nav.append(pay);
      }

      const summary = el('div', 'checkout-summary');
      const row = (a, b, cls = '') => { const r = el('div', `checkout-summary-row ${cls}`); r.append(el('span', '', a), el('span', '', b)); return r; };
      summary.append(row('Subtotal', formatCentsToBRL(sum.subtotal)));
      if (this.step > 1 && method) summary.append(row(`Frete · ${method.name}`, price(method.priceCents)));
      if (sum.discount) summary.append(row(`Cupom ${this.coupon.code}`, `−${formatCentsToBRL(sum.discount)}`, 'is-discount'));
      if (sum.pix) summary.append(row(`Desconto Pix (${percentText(pixPercent)})`, `−${formatCentsToBRL(sum.pix)}`, 'is-discount'));
      summary.append(row('Total', formatCentsToBRL(sum.total), 'is-total'));

      box.replaceChildren(stepper, panel, status, summary, nav);
    };
    await draw();
  }
}
