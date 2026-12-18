import { api } from './api.js';
import { brl } from './format.js';
import { helpRow, labelNodes } from './help.js';
import { MESSAGES, el, messageFor } from './ui.js';

// Um cartão por tamanho: preço, estoque e situação em três quadros, cada um com o próprio botão.

export const AVAIL = { unknown: 'Não informado', in_stock: 'Em estoque', low_stock: 'Poucas unidades', out_of_stock: 'Esgotado' };
const TONE = { unknown: '', in_stock: 's-paid', low_stock: 's-new', out_of_stock: 's-cancelled' };
const REPUBLISH = ' Para aparecer na loja, clique em "Republicar (atualizar vitrine)", em "Publicação".';

// "199,90" -> 19990 (sem ponto flutuante). null se inválido.
export function parseReais(text) {
  const m = /^(\d{1,7})(?:,(\d{1,2}))?$/.exec(String(text).trim());
  return m ? Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0') || 0) : null;
}
const reais = (cents) => (cents == null ? '' : (cents / 100).toFixed(2).replace('.', ','));
const pieces = (n) => `${n} ${n === 1 ? 'peça' : 'peças'}`;

// onSaved(id, aviso): a tela recarrega e mostra o aviso no mesmo cartão.
export function variantCard(v, { isAdmin, published, guard, onSaved, notice = '' }) {
  const stock = v.stockQuantity ?? 0;
  const card = el('section', { class: 'card variant', 'aria-label': `${v.colorName}, tamanho ${v.size}` },
    el('div', { class: 'variant-head' },
      el('span', { class: 'variant-size', 'aria-hidden': 'true', text: v.size }),
      el('div', { class: 'variant-name' }, el('strong', { text: `${v.colorName} · Tamanho ${v.size}` }), el('span', { class: 'muted', text: `Código: ${v.sku}` })),
      ...(v.active ? [] : [el('span', { class: 'status', text: 'Inativo' })]),
      el('span', { class: `status ${TONE[v.availability] ?? ''}`, text: AVAIL[v.availability] ?? v.availability })));
  if (!isAdmin) {
    card.append(el('p', { class: 'muted', text: `Preço: ${brl(v.priceCents)}` }));
    return card;
  }
  const msg = el('p', { class: 'variant-msg', role: 'status', text: notice });
  const say = (text, bad = true) => { msg.textContent = text; msg.classList.toggle('is-error', bad); };

  // Quadro com título, resumo do valor atual, campos e um botão no rodapé.
  const box = (title, now, fields, buttonText, submit) => {
    const btn = el('button', { type: 'submit', text: buttonText });
    const form = el('form', { novalidate: '', class: 'variant-box' }, el('h4', { text: title }), el('p', { class: 'variant-now', text: now }), ...fields, btn);
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      say('');
      const job = submit();
      if (!job) return;
      btn.disabled = true;
      const r = await api(job.method, `/api/admin/variants/${encodeURIComponent(v.id)}/${job.path}`, job.body).catch(() => null);
      btn.disabled = false;
      if (!r) { say(MESSAGES.upstream_unavailable); return; }
      if (guard(r)) return;
      if (!r.ok) { say(messageFor(r)); return; }
      onSaved(v.id, job.done(r.data));
    });
    return form;
  };
  const input = (key, label, attrs) => {
    const node = el('input', { id: `${key}-${v.id}`, autocomplete: 'off', ...attrs });
    return { node, nodes: [...labelNodes(node.id, label), node] };
  };
  const select = (key, label, map, value) => {
    const node = el('select', { id: `${key}-${v.id}` }, ...Object.entries(map).map(([k, text]) => el('option', { value: k, text })));
    node.value = value;
    return { node, nodes: [...labelNodes(node.id, label), node] };
  };

  const price = input('p', 'Preço de venda (R$)', { inputmode: 'decimal', placeholder: '199,90', value: reais(v.priceCents) });
  const old = input('c', 'Preço antigo (opcional)', { inputmode: 'decimal', value: reais(v.compareAtPriceCents) });
  const priceBox = box('Preço', v.priceCents == null ? 'Sem preço' : brl(v.priceCents), [...price.nodes, ...old.nodes], 'Salvar preço', () => {
    const priceCents = parseReais(price.node.value);
    const raw = old.node.value.trim();
    const compareAtPriceCents = raw === '' ? null : parseReais(raw);
    if (priceCents == null) { say('Escreva o preço assim: 159,90.'); return null; }
    if (raw !== '' && compareAtPriceCents == null) { say('Escreva o preço antigo assim: 199,90. Ou deixe em branco.'); return null; }
    if (compareAtPriceCents != null && compareAtPriceCents <= priceCents) { say('O preço antigo precisa ser maior que o preço de venda.'); return null; }
    return { method: 'PUT', path: 'price', body: { priceCents, compareAtPriceCents }, done: () => `Preço salvo: ${brl(priceCents)}.${published ? REPUBLISH : ''}` };
  });

  const op = select('o', 'O que fazer', { add: 'Adicionar peças', remove: 'Retirar peças' }, 'add');
  const qty = input('d', 'Quantas peças', { inputmode: 'numeric', placeholder: '10' });
  const reason = input('r', 'Motivo', { maxlength: '300', placeholder: 'Ex.: chegou mercadoria' });
  const result = el('p', { class: 'variant-result', 'aria-live': 'polite' });
  const delta = () => (/^\d{1,5}$/.test(qty.node.value.trim()) ? Number(qty.node.value) * (op.node.value === 'add' ? 1 : -1) : null);
  const preview = () => {
    const d = delta();
    result.textContent = !d ? '' : stock + d < 0 ? `Só há ${pieces(stock)} para retirar.` : `Vai ficar com ${pieces(stock + d)}.`;
  };
  qty.node.addEventListener('input', preview);
  op.node.addEventListener('change', preview);
  const stockBox = box('Estoque', `${pieces(stock)} agora`, [...op.nodes, ...qty.nodes, ...reason.nodes, result], 'Atualizar estoque', () => {
    const d = delta();
    if (!d) { say('Escreva quantas peças, só com números. Exemplo: 10.'); return null; }
    if (stock + d < 0) { say(`Só há ${pieces(stock)} para retirar.`); return null; }
    if (reason.node.value.trim().length < 3) { say('Escreva o motivo. Exemplo: chegou mercadoria.'); return null; }
    return { method: 'POST', path: 'stock', body: { delta: d, reason: reason.node.value }, done: (data) => `Estoque atualizado: ${pieces(data.quantity)}.` };
  });

  const avail = select('a', 'Situação do tamanho', AVAIL, v.availability);
  const availBox = box('Situação na loja', AVAIL[v.availability] ?? v.availability, avail.nodes, 'Salvar situação', () => (
    { method: 'PUT', path: 'availability', body: { availability: avail.node.value }, done: () => `Situação salva: ${AVAIL[avail.node.value]}.${published ? REPUBLISH : ''}` }));

  card.append(el('div', { class: 'variant-grid' }, priceBox, stockBox, availBox), msg);
  return card;
}

export const variantsTitle = () => helpRow(el('h3', { text: 'Tamanhos e cores' }), 'Tamanhos e cores',
  'Cada cartão é um tamanho de uma cor, com preço e estoque próprios. Cada quadro tem o seu botão: salve um de cada vez.');
