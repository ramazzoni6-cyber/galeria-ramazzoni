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
    return el('div', { class: 'card form-card' }, el('h3', { text: m ? 'Editar forma de pagamento' : 'Nova forma de pagamento' }),
      ...kind.nodes, ...name.nodes, timesBox, ...info.nodes, ...active.nodes,
      button('Salvar', async () => {
        const res = await call(ctx, m ? 'PUT' : 'POST', `/api/admin/payments/methods${m ? `/${m.id}` : ''}`, {
          kind: kind.input.value, name: name.input.value.trim(), instructions: info.input.value.trim(),
          maxInstallments: PARCELS.includes(kind.input.value) ? Number(times.input.value) : 1, active: Boolean(active.input.value),
        });
        if (res) load();
      }));
  }

  // Desconto no Pix: vale nas compras do site pagas por Pix. O banco aplica no pedido; a loja mostra o preço no Pix.
  function pixCard(percent, pixActive) {
    const pct = field('Desconto no Pix (%)', 'input', { type: 'number', min: '0', max: '30', step: '0.5', inputmode: 'decimal' });
    pct.input.value = String(percent ?? 0);
    const note = el('p', { class: 'muted', text: '' });
    const show = (p) => {
      note.textContent = !pixActive ? 'A forma "Pix" está desativada ou não existe: o desconto não aparece até ativá-la abaixo.'
        : p > 0 ? `Na loja: "R$ 100,00" aparece como "R$ ${(100 - p).toFixed(2).replace('.', ',')} no Pix". O desconto vale só sobre os produtos, não sobre o frete.`
          : 'Sem desconto: a loja mostra o mesmo preço para Pix e cartão.';
    };
    show(percent ?? 0);
    pct.input.addEventListener('input', () => show(Number(pct.input.value) || 0));
    return el('section', { class: 'card form-card' }, el('h3', { text: 'Desconto no Pix' }),
      el('p', { class: 'muted', text: 'De 0 a 30%. Use 0 para não dar desconto. Pedidos com desconto só podem ser pagos por Pix.' }),
      ...pct.nodes, note,
      button('Salvar desconto', async () => {
        const v = Number(String(pct.input.value).replace(',', '.'));
        if (!Number.isFinite(v) || v < 0 || v > 30) { ctx.error.textContent = 'Informe um desconto de 0 a 30%.'; return; }
        const res = await call(ctx, 'PUT', '/api/admin/payments/pix-discount', { percent: Math.round(v * 100) / 100 });
        if (res) { show(v); ctx.error.textContent = ''; note.textContent = `Salvo: ${v}% no Pix. ${note.textContent}`; }
      }));
  }

  async function load() {
    const [res, gw, pix] = await Promise.all([
      call(ctx, 'GET', '/api/admin/payments/methods'),
      api('GET', '/api/admin/payments/gateway').then((r) => (r.ok ? r.data : null)).catch(() => null),
      api('GET', '/api/admin/payments/pix-discount').then((r) => (r.ok ? r.data : null)).catch(() => null),
    ]);
    if (!res) return;
    const form = el('div', {});
    const mp = gw?.mercadoPago;
    const gateway = el('section', { class: 'card dark gateway' },
      el('div', {}, el('p', { class: 'eyebrow', text: 'Pagamento pelo site' }), el('h3', { class: 'gateway-name', text: 'Mercado Pago' }),
        el('p', { text: 'O cliente paga numa página segura do Mercado Pago (Pix, cartão ou boleto, conforme a sua conta lá). O site não vê nem guarda dados de cartão.' })),
      el('div', { class: 'gateway-state' },
        el('span', { class: `status ${!mp ? '' : mp.enabled ? (mp.sandbox ? 's-new' : 's-paid') : 's-cancelled'}`,
          text: !mp ? 'Situação indisponível' : mp.enabled ? (mp.sandbox ? 'Ativo · modo de teste' : 'Ativo') : 'Desligado' }),
        el('span', { class: 'gateway-hint', text: !mp ? '' : mp.enabled ? 'As credenciais ficam só no servidor (Render).' : 'Configure as credenciais no servidor (Render) para ligar.' })));
    const rows = res.data.methods.map((m) => el('div', { class: 'method-row' },
      el('div', { class: 'method-info' }, el('strong', { text: m.name }),
        el('span', { class: 'muted', text: [KIND[m.kind], m.maxInstallments > 1 ? `até ${m.maxInstallments}x` : ''].filter(Boolean).join(' · ') })),
      el('span', { class: `status ${m.active ? 's-paid' : 's-cancelled'}`, text: m.active ? 'Ativo' : 'Desativado' }),
      el('div', { class: 'row' },
        button('Editar', () => form.replaceChildren(methodForm(m)), 'secondary'),
        button('Excluir', async () => {
          if (window.confirm(`Excluir "${m.name}"?`) && await call(ctx, 'DELETE', `/api/admin/payments/methods/${m.id}`)) load();
        }, 'secondary'))));
    if (!res.data.methods.length) rows.push(el('p', { class: 'muted', text: 'Nenhuma forma cadastrada.' }));
    const pixActive = res.data.methods.some((m) => m.kind === 'pix' && m.active);
    box.replaceChildren(gateway, pixCard(pix?.percent ?? 0, pixActive),
      el('section', { class: 'card' },
        el('div', { class: 'bar' }, el('h3', { text: 'Formas de pagamento' }), button('+ Nova forma', () => form.replaceChildren(methodForm(null)))),
        el('p', { class: 'muted', text: 'As ativas aparecem na página do produto (ex.: "Pix", "Cartão de crédito · até 3x") e nos pedidos feitos pelo painel. As instruções nunca aparecem na loja.' }),
        form, ...rows));
  }

  load();
  return [box];
}
