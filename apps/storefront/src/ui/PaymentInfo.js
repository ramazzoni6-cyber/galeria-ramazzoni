// Formas de pagamento e desconto no Pix, como o painel configurou (/api/payment/methods).
// Sem resposta do servidor, não mostra condição nenhuma (nunca inventar Pix, parcelas ou desconto).

const MAX_PIX_PERCENT = 30;

// Deixa só o que a loja pode mostrar. O % do Pix só vale se houver a forma "Pix" ativa.
export function normalizePayment(data) {
  const methods = (Array.isArray(data?.methods) ? data.methods : [])
    .filter((m) => typeof m?.name === 'string' && m.name.trim())
    .map((m) => ({ name: m.name.trim(), kind: String(m.kind ?? ''), maxInstallments: Number.isInteger(m.maxInstallments) ? m.maxInstallments : 1 }));
  const raw = Number(data?.pixDiscountPercent);
  const hasPix = methods.some((m) => m.kind === 'pix');
  const pixDiscountPercent = hasPix && Number.isFinite(raw) && raw > 0 && raw <= MAX_PIX_PERCENT ? raw : 0;
  return { methods, pixDiscountPercent };
}

// Mesmo cálculo do banco: o desconto arredonda para baixo (o cliente nunca vê um preço menor que o cobrado).
export function pixPriceCents(priceCents, percent) {
  if (!Number.isInteger(priceCents) || !(percent > 0)) return priceCents;
  return priceCents - Math.floor((priceCents * percent) / 100);
}

export function percentText(p) {
  return `${String(Math.round(p * 100) / 100).replace('.', ',')}%`;
}

// Linha das formas: "Pix · Cartão de crédito em até 3x".
export function methodsText(methods) {
  return (methods ?? []).map((m) => (m.maxInstallments > 1 ? `${m.name} em até ${m.maxInstallments}x` : m.name)).join(' · ');
}

// Sacola: texto curto com as formas.
export function paymentText(methods, pixDiscountPercent = 0) {
  const names = (Array.isArray(methods) ? methods : [])
    .filter((m) => typeof m?.name === 'string')
    .map((m) => (m.kind === 'pix' && pixDiscountPercent > 0 ? `${m.name} (${percentText(pixDiscountPercent)} de desconto)`
      : m.maxInstallments > 1 ? `${m.name} (até ${m.maxInstallments}x)` : m.name));
  return names.length ? `Formas de pagamento: ${names.join(', ')}.` : '';
}

// Uma consulta por endereço de servidor, guardada para as próximas telas.
const cache = new Map();
export function loadPayment(apiUrl, fetchImpl = (...a) => fetch(...a)) {
  if (!apiUrl) return Promise.resolve(null);
  let entry = cache.get(apiUrl);
  if (!entry) {
    entry = { value: undefined, promise: null };
    entry.promise = fetchImpl(`${apiUrl}/api/payment/methods`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => { entry.value = data ? normalizePayment(data) : null; if (!data) cache.delete(apiUrl); return entry.value; })
      .catch(() => { cache.delete(apiUrl); return null; });
    cache.set(apiUrl, entry);
  }
  return entry.promise;
}
// Resposta já recebida (ou undefined enquanto não chegou).
export function cachedPayment(apiUrl) {
  return cache.get(apiUrl)?.value;
}

export class PaymentInfo {
  constructor(apiUrl, fetchImpl) {
    this.apiUrl = apiUrl;
    this.fetchImpl = fetchImpl;
  }

  render() {
    const node = document.createElement('p');
    node.className = 'product-card-price-note';
    loadPayment(this.apiUrl, this.fetchImpl).then((p) => { node.textContent = p ? paymentText(p.methods, p.pixDiscountPercent) : ''; });
    return node;
  }
}
