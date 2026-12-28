import { api } from './api.js';
import { labelNodes } from './help.js';
import { brl, parseMoney } from './format.js';
import { freeShippingCard } from './freeshipping.js';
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
  return { input, nodes: [...labelNodes(id, label), input] };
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
    return el('div', { class: 'card form-card' }, el('h3', { text: m ? 'Editar forma de entrega' : 'Nova forma de entrega' }),
      ...kind.nodes, ...name.nodes, codeBox, priceBox, ...days.nodes, ...active.nodes, save);
  }

  async function load() {
    const res = await call(ctx, 'GET', '/api/admin/shipping');
    if (!res) return;
    const { originCep, correiosConfigured, methods, free } = res.data;
    const origin = field('CEP de onde os pacotes saem', 'input', { maxlength: '9', inputmode: 'numeric', placeholder: '00000-000' });
    origin.input.value = originCep;
    const form = el('div', {});
    const active = methods.filter((m) => m.active);
    const payable = active.filter((m) => m.kind !== 'correios' || correiosConfigured).length;
    const hasCorreios = active.some((m) => m.kind === 'correios');
    const stat = (level, title, text) => el('div', { class: `stat ${level}` }, el('strong', { text: title }), el('span', { text }));
    const tag = { correios: 'CR', fixed: 'R$', pickup: 'LJ' };
    const rows = methods.map((m) => el('div', { class: 'method-row' },
      el('span', { class: 'method-tag', 'aria-hidden': 'true', text: tag[m.kind] ?? '·' }),
      el('div', { class: 'method-info' }, el('strong', { text: m.name }),
        el('span', { class: 'muted', text: [KIND[m.kind], m.serviceCode ? `código ${m.serviceCode} ${SERVICES[m.serviceCode] ?? ''}`.trim() : '', m.kind === 'fixed' ? brl(m.priceCents) : '', m.kind === 'pickup' ? 'grátis' : '', m.extraDays ? `+${m.extraDays} dia(s)` : ''].filter(Boolean).join(' · ') })),
      el('span', { class: `status ${m.active ? 's-paid' : 's-cancelled'}`, text: m.active ? 'Ativo' : 'Desativado' }),
      el('div', { class: 'row' },
        button('Editar', () => { form.replaceChildren(methodForm(m)); form.scrollIntoView({ block: 'nearest' }); }, 'secondary'),
        button('Excluir', async () => {
          if (window.confirm(`Excluir o método "${m.name}"?`) && await call(ctx, 'DELETE', `/api/admin/shipping/methods/${m.id}`)) load();
        }, 'secondary'))));
    if (!methods.length) rows.push(el('p', { class: 'muted', text: 'Nenhuma forma de entrega cadastrada.' }));
    box.replaceChildren(
      el('div', { class: 'stats' },
        correiosConfigured ? stat('ok', 'Correios', 'Credenciais configuradas no servidor.') : stat(hasCorreios ? 'warn' : 'off', 'Correios', 'Sem credenciais no servidor: PAC e SEDEX não aparecem.'),
        payable ? stat('ok', 'Pagável no site', `${payable} forma(s) de entrega.`) : stat('warn', 'Pagável no site', 'Nenhuma. Cadastre uma forma de entrega.'),
        originCep ? stat('ok', 'CEP de origem', originCep.replace(/^(\d{5})(\d{3})$/, '$1-$2')) : stat('warn', 'CEP de origem', 'Vazio: os Correios não calculam.')),
      el('div', { class: 'two-col' },
        el('section', { class: 'card' },
          el('div', { class: 'bar' }, el('h3', { text: 'Formas de entrega' }), button('+ Nova forma', () => form.replaceChildren(methodForm(null)))),
          form, ...rows),
        freeShippingCard({ free, methods, save: async (body) => Boolean(await call(ctx, 'PUT', '/api/admin/shipping/free', body)) }),
        el('div', { class: 'side' },
          el('section', { class: 'card' }, el('h3', { text: 'De onde sai o pacote' }), ...origin.nodes, button('Salvar CEP', async () => {
            if (await call(ctx, 'PUT', '/api/admin/shipping/settings', { originCep: origin.input.value.trim() })) load();
          })),
          el('section', { class: 'card dark' }, el('h3', { text: 'Como o cliente paga o frete' }),
            el('p', { text: 'O frete é pago no site junto com as peças, com o Mercado Pago.' }),
            el('p', { text: 'PAC e SEDEX são calculados na hora pelo CEP do cliente. A retirada na loja é grátis.' })))));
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
