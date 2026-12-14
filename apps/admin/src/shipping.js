import { api } from './api.js';
import { brl, parseMoney } from './format.js';
import { MESSAGES, el, messageFor } from './ui.js';

// Fase 12 — envio (somente administrador). Só createElement/textContent.

const KIND = { correios: 'Correios', fixed: 'Valor fixo', pickup: 'Retirada' };
const SERVICES = { '03298': 'PAC', '03220': 'SEDEX' };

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
  const id = `s${++seq}`;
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
const select = (label, map) => field(label, 'select', {}, ...Object.entries(map).map(([value, text]) => el('option', { value, text })));

export function shippingView(ctx) {
  const box = el('div', {});

  function methodForm(m) {
    const kind = select('Tipo', KIND);
    const name = field('Nome que o cliente vê', 'input', { maxlength: '60' });
    const code = field('Código do serviço nos Correios', 'input', { maxlength: '5', inputmode: 'numeric', placeholder: 'PAC 03298 · SEDEX 03220' });
    const price = field('Preço (R$)', 'input', { inputmode: 'decimal', placeholder: '15,00' });
    const days = field('Dias a somar no prazo', 'input', { type: 'number', min: '0', max: '60' });
    const active = field('Ativo', 'select', {}, el('option', { value: '1', text: 'Sim' }), el('option', { value: '', text: 'Não' }));
    kind.input.value = m?.kind ?? 'correios';
    name.input.value = m?.name ?? '';
    code.input.value = m?.serviceCode ?? '';
    price.input.value = m?.kind === 'fixed' ? (m.priceCents / 100).toFixed(2).replace('.', ',') : '';
    days.input.value = String(m?.extraDays ?? 0);
    active.input.value = m && !m.active ? '' : '1';
    const codeBox = el('div', {}, ...code.nodes);
    const priceBox = el('div', {}, ...price.nodes);
    const sync = () => { codeBox.hidden = kind.input.value !== 'correios'; priceBox.hidden = kind.input.value !== 'fixed'; };
    kind.input.addEventListener('change', sync);
    sync();
    const save = button('Salvar método', async () => {
      const cents = parseMoney(price.input.value);
      if (kind.input.value === 'fixed' && (cents == null || Number.isNaN(cents))) { ctx.error.textContent = MESSAGES.invalid_request; return; }
      const res = await call(ctx, m ? 'PUT' : 'POST', `/api/admin/shipping/methods${m ? `/${m.id}` : ''}`, {
        kind: kind.input.value, name: name.input.value, active: Boolean(active.input.value), extraDays: Number(days.input.value) || 0,
        serviceCode: kind.input.value === 'correios' ? code.input.value.trim() : '',
        priceCents: kind.input.value === 'fixed' ? cents : 0,
      });
      if (res) load();
    });
    return el('div', { class: 'card' }, el('h3', { text: m ? 'Editar método' : 'Novo método' }),
      ...kind.nodes, ...name.nodes, codeBox, priceBox, ...days.nodes, ...active.nodes, save);
  }

  async function load() {
    const res = await call(ctx, 'GET', '/api/admin/shipping');
    if (!res) return;
    const { originCep, correiosConfigured, methods } = res.data;
    const origin = field('CEP de onde os pacotes saem', 'input', { maxlength: '9', inputmode: 'numeric', placeholder: '00000-000' });
    origin.input.value = originCep;
    const form = el('div', {});
    const list = el('ul', { class: 'items' }, ...methods.map((m) => el('li', {},
      el('span', { text: [m.name, KIND[m.kind], m.serviceCode ? `${m.serviceCode} ${SERVICES[m.serviceCode] ?? ''}` : '', m.kind === 'fixed' ? brl(m.priceCents) : '', m.active ? '' : '(desativado)'].filter(Boolean).join(' · ') }),
      el('div', { class: 'row' },
        button('Editar', () => form.replaceChildren(methodForm(m)), 'secondary'),
        button('Excluir', async () => {
          if (window.confirm(`Excluir o método "${m.name}"?`) && await call(ctx, 'DELETE', `/api/admin/shipping/methods/${m.id}`)) load();
        }, 'secondary')))));
    if (!methods.length) list.append(el('li', { class: 'muted', text: 'Nenhum método de envio.' }));
    box.replaceChildren(
      el('p', { class: 'muted', text: correiosConfigured
        ? 'Correios: credenciais configuradas no servidor.'
        : 'Correios: credenciais ainda não configuradas no servidor. Só valor fixo e retirada aparecem na cotação.' }),
      el('div', { class: 'card' }, ...origin.nodes, button('Salvar CEP', async () => {
        if (await call(ctx, 'PUT', '/api/admin/shipping/settings', { originCep: origin.input.value.trim() })) load();
      })),
      el('div', { class: 'row' }, button('Novo método', () => form.replaceChildren(methodForm(null)))), form, list);
  }

  load();
  return [box];
}

// Peso e medidas da peça embalada, na tela do produto.
export function productShippingCard(ctx, productId) {
  const specs = [['weightG', 'Peso (gramas)', 30000], ['lengthCm', 'Comprimento (cm)', 100], ['widthCm', 'Largura (cm)', 100], ['heightCm', 'Altura (cm)', 100]];
  const inputs = specs.map(([key, label, max]) => [key, field(label, 'input', { type: 'number', min: '1', max: String(max), step: '1' })]);
  const note = el('p', { class: 'muted', role: 'status', text: '' });
  const save = button('Salvar medidas', async () => {
    note.textContent = '';
    const body = Object.fromEntries(inputs.map(([k, f]) => [k, Number(f.input.value)]));
    if (await call(ctx, 'PUT', `/api/admin/products/${encodeURIComponent(productId)}/shipping`, body)) note.textContent = 'Medidas salvas.';
  });
  call(ctx, 'GET', `/api/admin/products/${encodeURIComponent(productId)}/shipping`).then((res) => {
    for (const [k, f] of inputs) f.input.value = res?.data.shipping?.[k] ?? '';
  });
  return el('div', { class: 'card' }, el('h3', { text: 'Envio (peça já embalada)' }),
    el('div', { class: 'inline' }, ...inputs.map(([, f]) => el('div', {}, ...f.nodes))), save, note);
}

// Cotação dentro do novo pedido: escolher uma opção preenche o campo de frete.
export function orderQuote(ctx, getItems, onPick) {
  const cep = field('CEP de entrega', 'input', { maxlength: '9', inputmode: 'numeric', placeholder: '00000-000' });
  const out = el('ul', { class: 'items' });
  const run = button('Calcular frete', async () => {
    out.replaceChildren();
    const items = getItems();
    if (!items.length) { ctx.error.textContent = 'Inclua os itens antes de calcular o frete.'; return; }
    const res = await call(ctx, 'POST', '/api/admin/shipping/quote', { cep: cep.input.value.trim(), items: items.map(({ variantId, quantity }) => ({ variantId, quantity })) });
    if (!res) return;
    out.replaceChildren(...res.data.options.map((o) => el('li', {},
      el('span', { text: `${o.name} · ${brl(o.priceCents)}${o.days == null ? '' : ` · ${o.days} dia(s)`}` }),
      button('Usar', () => onPick(o.priceCents), 'secondary'))));
    if (!res.data.options.length) out.append(el('li', { class: 'muted', text: 'Nenhuma opção de envio.' }));
    if (res.data.missingData) out.append(el('li', { class: 'muted', text: 'Há peça sem peso e medidas: cadastre no produto para calcular pelos Correios.' }));
    else if (res.data.partial) out.append(el('li', { class: 'muted', text: 'Os Correios não responderam para todos os métodos.' }));
  }, 'secondary');
  return el('div', {}, ...cep.nodes, run, out);
}
