import { api } from './api.js';
import { MESSAGES, el, messageFor } from './ui.js';

// Formas de pagamento (somente administrador). Só createElement/textContent.

export const KIND = {
  pix: 'Pix', credit_card: 'Cartão de crédito', debit_card: 'Cartão de débito', cash: 'Dinheiro',
  bank_transfer: 'Transferência', payment_link: 'Link de pagamento', other: 'Outro',
};
const PARCELS = ['credit_card', 'payment_link'];

async function call(ctx, method, path, body) {
  ctx.error.textContent = '';
  const res = await api(method, path, body).catch(() => null);
  if (!res) { ctx.error.textContent = MESSAGES.upstream_unavailable; return null; }
  if (ctx.guard(res)) return null;
  if (!res.ok) { ctx.error.textContent = messageFor(res); return null; }
  return res;
}

let seq = 0;
function field(label, tag, props = {}, ...children) {
  const id = `pg${++seq}`;
  const input = el(tag, { id, ...props }, ...children);
  return { input, nodes: [el('label', { for: id, text: label }), input] };
}
function button(text, onClick, cls) {
  const b = el('button', { type: 'button', text, ...(cls ? { class: cls } : {}) });
  b.addEventListener('click', async () => {
    b.disabled = true;
    try { await onClick(); } finally { b.disabled = false; }
  });
  return b;
}

export function paymentsView(ctx) {
  const box = el('div', {});

  function methodForm(m) {
    const kind = field('Tipo', 'select', {}, ...Object.entries(KIND).map(([value, text]) => el('option', { value, text })));
    const name = field('Nome que o cliente vê', 'input', { maxlength: '60' });
    const times = field('Parcelas (até)', 'select', {}, ...Array.from({ length: 12 }, (_, i) => el('option', { value: String(i + 1), text: `${i + 1}x` })));
    const info = field('Instruções para a equipe (ex.: chave Pix). Não aparecem na loja.', 'textarea', { maxlength: '500', rows: '3' });
    const active = field('Ativo', 'select', {}, el('option', { value: '1', text: 'Sim' }), el('option', { value: '', text: 'Não' }));
    kind.input.value = m?.kind ?? 'pix';
    name.input.value = m?.name ?? KIND.pix;
    times.input.value = String(m?.maxInstallments ?? 1);
    info.input.value = m?.instructions ?? '';
    active.input.value = m && !m.active ? '' : '1';
    const timesBox = el('div', {}, ...times.nodes);
    const sync = () => { timesBox.hidden = !PARCELS.includes(kind.input.value); };
    kind.input.addEventListener('change', () => {
      if (!name.input.value || Object.values(KIND).includes(name.input.value)) name.input.value = KIND[kind.input.value];
      sync();
    });
    sync();
    return el('div', { class: 'card' }, el('h3', { text: m ? 'Editar forma de pagamento' : 'Nova forma de pagamento' }),
      ...kind.nodes, ...name.nodes, timesBox, ...info.nodes, ...active.nodes,
      button('Salvar', async () => {
        const res = await call(ctx, m ? 'PUT' : 'POST', `/api/admin/payments/methods${m ? `/${m.id}` : ''}`, {
          kind: kind.input.value, name: name.input.value.trim(), instructions: info.input.value.trim(),
          maxInstallments: PARCELS.includes(kind.input.value) ? Number(times.input.value) : 1, active: Boolean(active.input.value),
        });
        if (res) load();
      }));
  }

  async function load() {
    const res = await call(ctx, 'GET', '/api/admin/payments/methods');
    if (!res) return;
    const form = el('div', {});
    const list = el('ul', { class: 'items' }, ...res.data.methods.map((m) => el('li', {},
      el('span', { text: [m.name, KIND[m.kind], m.maxInstallments > 1 ? `até ${m.maxInstallments}x` : '', m.active ? '' : '(desativado)'].filter(Boolean).join(' · ') }),
      el('div', { class: 'row' },
        button('Editar', () => form.replaceChildren(methodForm(m)), 'secondary'),
        button('Excluir', async () => {
          if (window.confirm(`Excluir "${m.name}"?`) && await call(ctx, 'DELETE', `/api/admin/payments/methods/${m.id}`)) load();
        }, 'secondary')))));
    if (!res.data.methods.length) list.append(el('li', { class: 'muted', text: 'Nenhuma forma de pagamento cadastrada.' }));
    box.replaceChildren(
      el('p', { class: 'muted', text: 'Formas combinadas no atendimento. O site ainda não cobra nada: não há gateway de pagamento ligado.' }),
      el('div', { class: 'row' }, button('Nova forma de pagamento', () => form.replaceChildren(methodForm(null)))), form, list);
  }

  load();
  return [box];
}
