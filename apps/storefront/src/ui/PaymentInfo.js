// "Formas de pagamento" na sacola: nomes cadastrados no painel. Sem lista, não mostra nada
// (nunca inventar condição de pagamento).

export function paymentText(methods) {
  const names = (Array.isArray(methods) ? methods : [])
    .filter((m) => typeof m?.name === 'string')
    .map((m) => (m.maxInstallments > 1 ? `${m.name} (até ${m.maxInstallments}x)` : m.name));
  return names.length ? `Formas de pagamento no atendimento: ${names.join(', ')}.` : '';
}

export class PaymentInfo {
  constructor(apiUrl, fetchImpl = (...a) => fetch(...a)) {
    this.apiUrl = apiUrl;
    this.fetchImpl = fetchImpl;
    this.pending = null;
  }

  render() {
    const node = document.createElement('p');
    node.className = 'product-card-price-note';
    this.pending ??= this.fetchImpl(`${this.apiUrl}/api/payment/methods`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => paymentText(data?.methods))
      .catch(() => { this.pending = null; return ''; });
    this.pending.then((text) => { node.textContent = text; });
    return node;
  }
}
