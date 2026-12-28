import { formatCentsToBRL } from '../utils/Formatters.js';

// Cálculo de frete na sacola (Fase 12). Só existe se o build tiver VITE_SHIPPING_API_URL.
// O preço vem sempre do servidor; nada é estimado no navegador.

export function shippingApiUrl(value) {
  const url = String(value ?? '').replace(/\/+$/, '');
  return /^https?:\/\/[^\s/]+$/.test(url) ? url : null;
}

const FALLBACK = 'Não consegui calcular o frete agora. Tente de novo em instantes.';

export async function requestQuote(apiUrl, cep, items, fetchImpl = (...a) => fetch(...a)) {
  const res = await fetchImpl(`${apiUrl}/api/shipping/quote`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cep, items: items.map((i) => ({ sku: i.sku, quantity: i.quantity })) }),
  });
  if (!res.ok) throw new Error(`quote_${res.status}`);
  return res.json();
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// Aviso de frete grátis a partir da resposta da cotação. null = nada a dizer.
export function freeShippingNote(info) {
  if (!info?.inRegion) return null;
  if (info.applies) return 'Frete grátis para o seu CEP!';
  if (info.missingCents > 0) return `Faltam ${formatCentsToBRL(info.missingCents)} para ganhar frete grátis.`;
  return null;
}

export class ShippingQuote {
  constructor(apiUrl) {
    this.apiUrl = apiUrl;
    this.cep = '';
    this.key = '';
    this.lines = [];
  }

  // Devolve o bloco para a sacola. O resultado é descartado quando os itens mudam.
  render(items) {
    const key = items.map((i) => `${i.sku}:${i.quantity}`).join(',');
    if (key !== this.key) { this.key = key; this.lines = []; }

    const form = el('form', 'shipping-quote');
    const label = el('label', '', 'Calcular frete (CEP)');
    label.setAttribute('for', 'shipping-cep');
    const input = el('input');
    input.id = 'shipping-cep';
    input.inputMode = 'numeric';
    input.autocomplete = 'postal-code';
    input.maxLength = 9;
    input.placeholder = '00000-000';
    input.value = this.cep;
    const button = el('button', 'btn btn-ghost', 'Calcular');
    button.type = 'submit';
    const out = el('ul', 'shipping-result');
    out.setAttribute('role', 'status');
    const show = () => out.replaceChildren(...this.lines.map((t) => el('li', '', t)));
    show();

    const row = el('div', 'shipping-row');
    row.append(input, button);
    form.append(label, row, out);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      this.cep = input.value.trim();
      if (!/^\d{5}-?\d{3}$/.test(this.cep)) { this.lines = ['Informe um CEP com 8 números.']; show(); return; }
      button.disabled = true;
      this.lines = ['Calculando…'];
      show();
      try {
        const data = await requestQuote(this.apiUrl, this.cep, items);
        this.lines = data.options.map((o) => `${o.name}: ${o.priceCents === 0 ? 'grátis' : formatCentsToBRL(o.priceCents)}${o.days == null ? '' : ` · até ${o.days} dia(s)`}`);
        if (!this.lines.length || data.partial) this.lines.push(this.lines.length ? 'Algumas formas de envio não responderam agora.' : FALLBACK);
        const free = freeShippingNote(data.freeShipping);
        if (free) this.lines.unshift(free);
      } catch {
        this.lines = [FALLBACK];
      }
      button.disabled = false;
      if (this.key === key) show();
    });
    return form;
  }
}
