import { brl } from './format.js';
import { el } from './ui.js';

// Cancelamento, devolução e reembolso no pedido. O dinheiro só volta depois da confirmação na janela.

export const isOpenReturn = (o) => ['requested', 'received'].includes(o.return?.status);

const TITLE = {
  cancel: { requested: 'O cliente pediu o cancelamento', rejected: 'Cancelamento recusado', refunded: 'Cancelado e reembolsado' },
  return: { requested: 'O cliente pediu a devolução', received: 'Peça recebida: falta o reembolso', rejected: 'Devolução recusada', refunded: 'Devolvido e reembolsado' },
};
const when = (iso) => new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });

function action(text, cls, run) {
  const b = el('button', { type: 'button', text, ...(cls ? { class: cls } : {}) });
  b.addEventListener('click', async () => {
    b.disabled = true;
    try { await run(); } finally { b.disabled = false; }
  });
  return b;
}

// restock: caixa "repor no estoque" (só em devolução). Sem ela, a peça nunca saiu e volta sozinha.
export function refundButton(ctx, call, order, reload, restock = null) {
  const total = brl(order.totalCents);
  const text = restock ? `Aprovar reembolso de ${total}` : order.status === 'cancelled' ? `Devolver ${total} ao cliente` : `Cancelar e devolver ${total}`;
  return action(text, restock || order.return ? undefined : 'secondary', async () => {
    const stock = restock ? (restock.checked ? 'A peça volta ao estoque.' : 'A peça NÃO volta ao estoque.')
      : order.status === 'cancelled' ? 'O estoque não muda.' : 'O pedido é cancelado e as peças voltam ao estoque.';
    if (!window.confirm(`Devolver ${total} ao cliente pelo Mercado Pago? ${stock} Não dá para desfazer.`)) return;
    const res = await call(ctx, 'POST', `/api/admin/orders/${order.id}/refund`, restock ? { restock: restock.checked } : {});
    if (!res) return;
    if (res.data.result === 'in_process') window.alert('O Mercado Pago está processando a devolução. O pedido é atualizado sozinho quando terminar.');
    reload();
  });
}

export function returnCard(ctx, call, order, reload) {
  const r = order.return;
  if (!r) return [];
  const card = el('div', { class: 'card return-card' },
    el('h3', { text: TITLE[r.kind]?.[r.status] ?? 'Solicitação do cliente' }),
    el('p', { class: 'muted', text: `Pedido em ${when(r.requestedAt)}` }),
    el('p', { text: `Motivo: ${r.reason || 'não informado'}` }));
  if (!isOpenReturn(order)) {
    if (r.message) card.append(el('p', { text: `Mensagem ao cliente: ${r.message}` }));
    return [card];
  }
  const message = el('textarea', { id: 'return-message', rows: '3', maxlength: '500' });
  message.value = r.message ?? '';
  const send = (act) => async () => {
    if (act === 'rejected' && !window.confirm('Recusar o pedido do cliente? Ele verá a mensagem escrita acima.')) return;
    if (await call(ctx, 'PUT', `/api/admin/orders/${order.id}/return`, { action: act, message: message.value })) reload();
  };
  const buttons = [];
  if (r.kind === 'cancel') buttons.push(refundButton(ctx, call, order, reload));
  else if (r.status === 'requested') buttons.push(action('A peça chegou', undefined, send('received')));
  else {
    const restock = el('input', { id: 'return-restock', type: 'checkbox' });
    restock.checked = true;
    card.append(el('div', { class: 'check' }, restock, el('label', { for: 'return-restock', text: 'A peça está boa para vender: repor no estoque' })));
    buttons.push(refundButton(ctx, call, order, reload, restock));
  }
  buttons.push(action('Salvar mensagem', 'secondary', send('message')), action('Recusar', 'secondary', send('rejected')));
  card.append(el('label', { for: 'return-message', text: r.kind === 'return' ? 'Mensagem ao cliente (ex.: código de postagem da devolução)' : 'Mensagem ao cliente' }), message,
    el('div', { class: 'row' }, ...buttons));
  return [card];
}
