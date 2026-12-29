import { api } from './api.js';
import { labelNodes } from './help.js';
import { brl, parseMoney, toCsv } from './format.js';
import { orderQuote } from './shipping.js';
import { labelCard } from './labels.js';
import { isOpenReturn, refundButton, returnCard } from './returns.js';
import { MESSAGES, el, messageFor } from './ui.js';

// Fase 10 — pedidos, clientes e relatórios (somente administrador). Só createElement/textContent.

export const STATUS = { new: 'Novo', paid: 'Pago', preparing: 'Em separação', shipped: 'Enviado', delivered: 'Entregue', cancelled: 'Cancelado' };
// Situação mostrada na lista: pagamento pendente e reembolso dizem mais que a etapa do pedido.
export const statusText = (o) => (o.paymentStatus === 'refunded' ? 'Reembolsado'
  : o.status === 'new' && o.paymentStatus === 'pending' ? 'Aguardando pagamento' : STATUS[o.status] ?? o.status);
const CHANNEL = { manual: 'Balcão / manual', whatsapp: 'WhatsApp', store: 'Loja' };
const NEXT = { new: ['paid', 'preparing', 'cancelled'], paid: ['preparing', 'cancelled'], preparing: ['shipped', 'cancelled'], shipped: ['delivered', 'cancelled'], delivered: [], cancelled: [] };
const when = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }); };
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());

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
  const id = `f${++seq}`;
  const input = el(tag, { id, ...props }, ...children);
  return { input, nodes: [...labelNodes(id, label), input] };
}
const options = (map, first) => [...(first ? [el('option', { value: '', text: first })] : []), ...Object.entries(map).map(([v, l]) => el('option', { value: v, text: l }))];
const button = (text, onClick, cls) => {
  const b = el('button', { type: 'button', text, ...(cls ? { class: cls } : {}) });
  b.addEventListener('click', onClick);
  return b;
};
// Desabilita o botão enquanto envia: evita pedido duplicado por clique duplo.
async function once(btn, fn) {
  btn.disabled = true;
  try { await fn(); } finally { btn.disabled = false; }
}

// ---- clientes -----------------------------------------------------------------------------------
function customerForm(ctx, c, done) {
  const name = field('Nome', 'input', { maxlength: '120', autocomplete: 'off' });
  const email = field('E-mail', 'input', { type: 'email', maxlength: '254', autocomplete: 'off' });
  const phone = field('Telefone', 'input', { type: 'tel', maxlength: '20', autocomplete: 'off', placeholder: '(11) 90000-0000' });
  const notes = field('Observações', 'textarea', { maxlength: '1000', rows: '2' });
  name.input.value = c?.name ?? ''; email.input.value = c?.email ?? ''; phone.input.value = c?.phone ?? ''; notes.input.value = c?.notes ?? '';
  const save = button('Salvar cliente', () => once(save, async () => {
    const body = { name: name.input.value, email: email.input.value.trim(), phone: phone.input.value.trim(), notes: notes.input.value };
    const res = await call(ctx, c ? 'PUT' : 'POST', c ? `/api/admin/customers/${encodeURIComponent(c.id)}` : '/api/admin/customers', body);
    if (res) done(res.data.id);
  }));
  return el('div', { class: 'card' }, el('h3', { text: c ? 'Editar cliente' : 'Novo cliente' }), ...name.nodes, ...email.nodes, ...phone.nodes, ...notes.nodes, save);
}

export function customersView(ctx) {
  const search = field('Buscar por nome, e-mail ou telefone', 'input', { type: 'search', maxlength: '60' });
  const list = el('ul', { class: 'items' });
  const form = el('div', {});
  async function load() {
    const q = search.input.value.trim();
    const res = await call(ctx, 'GET', `/api/admin/customers${q ? `?q=${encodeURIComponent(q)}` : ''}`);
    if (!res) return;
    list.replaceChildren(...res.data.customers.map((c) => el('li', {},
      el('span', { text: [c.name, c.phone, c.email].filter(Boolean).join(' · ') }),
      button('Editar', () => edit(c), 'secondary'))));
    if (!res.data.customers.length) list.append(el('li', { class: 'muted', text: 'Nenhum cliente.' }));
  }
  function edit(c) {
    form.replaceChildren(customerForm(ctx, c, () => { form.replaceChildren(); load(); }));
    form.scrollIntoView({ block: 'nearest' });
  }
  load();
  return [el('div', { class: 'row' }, button('Novo cliente', () => edit(null))), ...search.nodes,
    el('div', { class: 'row' }, button('Buscar', load, 'secondary')), form, list];
}

// ---- pedidos ------------------------------------------------------------------------------------
const paymentOptions = (methods = []) => [el('option', { value: '', text: '— não informado —' }),
  ...methods.filter((m) => m.active).map((m) => el('option', { value: m.id, text: m.name }))];

export function ordersView(ctx) {
  const box = el('div', {});
  const filters = { status: '', from: '', to: '', returns: '' };

  function listScreen() {
    const status = field('Situação', 'select', {}, ...options(STATUS, 'Todas'));
    const from = field('De', 'input', { type: 'date' });
    const to = field('Até', 'input', { type: 'date' });
    status.input.value = filters.status; from.input.value = filters.from; to.input.value = filters.to;
    const list = el('ul', { class: 'items' });
    let onlyReturns = filters.returns === 'open';
    async function load() {
      Object.assign(filters, { status: status.input.value, from: from.input.value, to: to.input.value, returns: onlyReturns ? 'open' : '' });
      const query = new URLSearchParams(Object.entries(filters).filter(([, v]) => v)).toString();
      const res = await call(ctx, 'GET', `/api/admin/orders${query ? `?${query}` : ''}`);
      if (!res) return;
      const rows = onlyReturns ? res.data.orders.filter(isOpenReturn) : res.data.orders;
      list.replaceChildren(...rows.map((o) => el('li', {},
        el('span', { text: `#${o.number} · ${when(o.createdAt)} · ${o.customerName ?? '—'} · ${brl(o.totalCents)}` }),
        ...(isOpenReturn(o) ? [el('span', { class: 'status s-return', text: o.return.kind === 'cancel' ? 'Pediu cancelamento' : 'Devolução' })] : []),
        el('span', { class: `status s-${o.status}`, text: statusText(o) }),
        button('Abrir', () => detailScreen(o.id), 'secondary'))));
      for (const p of pills.children) p.setAttribute('aria-pressed', String(p.dataset.status === (onlyReturns ? 'returns' : filters.status)));
      if (!rows.length) list.append(el('li', { class: 'muted', text: 'Nenhum pedido.' }));
      if (res.data.truncated) list.append(el('li', { class: 'muted', text: 'Mostrando os 500 mais recentes. Filtre por data para ver os demais.' }));
    }
    // Atalhos de situação: o mesmo filtro do campo "Situação", com um clique.
    const pills = el('div', { class: 'row pills', role: 'group', 'aria-label': 'Filtrar por situação' },
      ...[['', 'Todos'], ['new', 'Novos'], ['paid', 'Pagos'], ['preparing', 'Em separação'], ['shipped', 'Enviados'], ['delivered', 'Entregues'], ['cancelled', 'Cancelados'], ['returns', 'Devoluções']].map(([value, text]) => {
        const p = el('button', { type: 'button', class: 'pill', 'data-status': value, text });
        p.addEventListener('click', () => { onlyReturns = value === 'returns'; status.input.value = onlyReturns ? '' : value; load(); });
        return p;
      }));
    box.replaceChildren(el('div', { class: 'row' }, button('Novo pedido', newScreen)), pills,
      el('div', { class: 'inline' }, ...[status, from, to].map((f) => el('div', {}, ...f.nodes)), button('Filtrar', () => { onlyReturns = false; load(); }, 'secondary')), list);
    load();
  }

  async function newScreen() {
    const [cu, pr, pay] = await Promise.all([call(ctx, 'GET', '/api/admin/customers'), call(ctx, 'GET', '/api/admin/products'), call(ctx, 'GET', '/api/admin/payments/methods')]);
    if (!cu || !pr) return;
    const payment = field('Forma de pagamento', 'select', {}, ...paymentOptions(pay?.data.methods));
    const items = [];
    const itemList = el('ul', { class: 'items' });
    const customer = field('Cliente', 'select', {});
    const fillCustomers = (rows, selected) => {
      customer.input.replaceChildren(el('option', { value: '', text: '— escolha —' }),
        ...rows.map((c) => el('option', { value: c.id, text: c.phone ? `${c.name} · ${c.phone}` : c.name })));
      customer.input.value = selected ?? '';
    };
    fillCustomers(cu.data.customers);
    const newCustomer = el('div', {});
    const addCustomer = button('Cadastrar cliente novo', () => newCustomer.replaceChildren(customerForm(ctx, null, async (id) => {
      const res = await call(ctx, 'GET', '/api/admin/customers');
      if (res) fillCustomers(res.data.customers, id);
      newCustomer.replaceChildren();
    })), 'secondary');
    const channel = field('Origem', 'select', {}, ...options({ whatsapp: CHANNEL.whatsapp, manual: CHANNEL.manual }));

    const product = field('Produto', 'select', {}, el('option', { value: '', text: '— escolha —' }),
      ...pr.data.products.filter((p) => p.status !== 'archived').map((p) => el('option', { value: p.id, text: p.name ?? p.slug })));
    const variant = field('Cor e tamanho', 'select', {});
    const qty = field('Quantidade', 'input', { type: 'number', min: '1', max: '100', value: '1' });
    const price = field('Preço unitário (R$)', 'input', { inputmode: 'decimal', placeholder: 'preço do catálogo' });
    let variants = [];
    product.input.addEventListener('change', async () => {
      variant.input.replaceChildren(); variants = [];
      if (!product.input.value) return;
      const res = await call(ctx, 'GET', `/api/admin/products/${encodeURIComponent(product.input.value)}`);
      if (!res) return;
      variants = res.data.variants.filter((v) => v.active);
      variant.input.append(...variants.map((v) => el('option', { value: v.id, text: `${v.colorName} · ${v.size} · estoque ${v.stockQuantity ?? 0} · ${brl(v.priceCents)}` })));
    });

    const shipping = field('Frete (R$)', 'input', { inputmode: 'decimal', placeholder: '0,00' });
    const address = field('Endereço de entrega', 'textarea', { maxlength: '500', rows: '2' });
    const notes = field('Observações', 'textarea', { maxlength: '1000', rows: '2' });
    const total = el('p', {});
    function refresh() {
      itemList.replaceChildren(...items.map((it, i) => el('li', {},
        el('span', { text: `${it.quantity} × ${it.label} · ${brl(it.unit)}` }),
        button('Remover', () => { items.splice(i, 1); refresh(); }, 'secondary'))));
      const ship = parseMoney(shipping.input.value) || 0;
      total.textContent = `Total: ${brl(items.reduce((s, it) => s + it.unit * it.quantity, ship))}`;
    }
    shipping.input.addEventListener('input', refresh);
    const quoteBox = orderQuote(ctx, () => items, (cents) => {
      shipping.input.value = (cents / 100).toFixed(2).replace('.', ',');
      refresh();
    });
    const add = button('Adicionar item', () => {
      ctx.error.textContent = '';
      const v = variants.find((x) => x.id === variant.input.value);
      const quantity = Number(qty.input.value);
      const typed = parseMoney(price.input.value);
      const unit = typed ?? v?.priceCents ?? null;
      if (!v || !Number.isInteger(quantity) || quantity < 1 || quantity > 100 || Number.isNaN(typed)) { ctx.error.textContent = MESSAGES.invalid_request; return; }
      if (unit == null) { ctx.error.textContent = MESSAGES.price_required; return; }
      items.push({ variantId: v.id, quantity, unitPriceCents: typed, unit, label: `${product.input.selectedOptions[0].textContent} · ${v.colorName} · ${v.size}` });
      price.input.value = ''; qty.input.value = '1';
      refresh();
    }, 'secondary');

    const save = button('Registrar pedido', () => once(save, async () => {
      const ship = parseMoney(shipping.input.value);
      if (!customer.input.value || !items.length || Number.isNaN(ship)) { ctx.error.textContent = 'Escolha o cliente, inclua ao menos um item e confira o frete.'; return; }
      const res = await call(ctx, 'POST', '/api/admin/orders', {
        customerId: customer.input.value, channel: channel.input.value,
        items: items.map(({ variantId, quantity, unitPriceCents }) => ({ variantId, quantity, unitPriceCents })),
        shippingCents: ship ?? 0, shippingAddress: address.input.value, notes: notes.input.value,
      });
      if (!res) return;
      // O pedido já existe; se só o pagamento falhar, o erro aparece e dá para escolher de novo no pedido.
      if (payment.input.value) await call(ctx, 'PUT', `/api/admin/orders/${res.data.id}/payment`, { methodId: payment.input.value });
      detailScreen(res.data.id);
    }));
    refresh();
    box.replaceChildren(el('div', { class: 'row' }, button('Voltar', listScreen, 'secondary')),
      el('div', { class: 'card' }, el('h3', { text: 'Novo pedido' }), ...customer.nodes, addCustomer, newCustomer, ...channel.nodes),
      el('div', { class: 'card' }, el('h3', { text: 'Itens' }), ...product.nodes, ...variant.nodes, ...qty.nodes, ...price.nodes, add, itemList),
      el('div', { class: 'card' }, el('h3', { text: 'Pagamento e entrega' }), ...payment.nodes, quoteBox, ...shipping.nodes, ...address.nodes, ...notes.nodes, total,
        el('p', { class: 'muted', text: 'Ao registrar, as peças saem do estoque.' }), save));
  }

  async function detailScreen(id) {
    const [res, pay] = await Promise.all([call(ctx, 'GET', `/api/admin/orders/${encodeURIComponent(id)}`), call(ctx, 'GET', '/api/admin/payments/methods')]);
    if (!res) return;
    const { order, customer, items, history } = res.data;
    const tracking = field('Código de rastreio', 'input', { maxlength: '30' });
    tracking.input.value = order.trackingCode ?? '';
    const saveTracking = button('Salvar rastreio', () => once(saveTracking, async () => {
      if (await call(ctx, 'PUT', `/api/admin/orders/${order.id}/tracking`, { trackingCode: tracking.input.value.trim() })) detailScreen(id);
    }), 'secondary');
    const payment = field('Trocar a forma de pagamento', 'select', {}, ...paymentOptions(pay?.data.methods));
    const savePayment = button('Salvar pagamento', () => once(savePayment, async () => {
      if (await call(ctx, 'PUT', `/api/admin/orders/${order.id}/payment`, { methodId: payment.input.value || null })) detailScreen(id);
    }), 'secondary');
    // Pago pelo Mercado Pago: cancelar sempre devolve o dinheiro; depois do envio, só com a peça de volta.
    const paidOnline = order.paymentStatus === 'approved';
    const reload = () => detailScreen(id);
    const next = NEXT[order.status].filter((s) => s !== 'cancelled' || !paidOnline);
    const actions = el('div', { class: 'row' }, ...next.map((status) => {
      const b = button(status === 'cancelled' ? 'Cancelar pedido' : `Marcar como ${STATUS[status].toLowerCase()}`, () => once(b, async () => {
        if (status === 'cancelled' && !window.confirm(order.status === 'shipped'
          ? 'Cancelar o pedido? Como já foi enviado, o estoque NÃO volta sozinho.'
          : 'Cancelar o pedido? As peças voltam ao estoque.')) return;
        if (await call(ctx, 'PUT', `/api/admin/orders/${order.id}/status`, { status })) detailScreen(id);
      }), status === 'cancelled' ? 'secondary' : undefined);
      return b;
    }), ...(paidOnline && !isOpenReturn(order) && ['paid', 'preparing', 'cancelled'].includes(order.status) ? [refundButton(ctx, call, order, reload)] : []));
    box.replaceChildren(el('div', { class: 'row' }, button('Voltar', listScreen, 'secondary')),
      ...returnCard(ctx, call, order, reload),
      el('div', { class: 'card' },
        el('h3', { text: `Pedido #${order.number}` }),
        el('span', { class: `status s-${order.status}`, text: statusText(order) }),
        el('p', { text: `${when(order.createdAt)} · ${CHANNEL[order.channel]}` }),
        el('p', { text: `Cliente: ${[customer?.name, customer?.phone, customer?.email].filter(Boolean).join(' · ')}` }),
        el('p', { text: `Entrega: ${order.shippingAddress ?? '—'}` }),
        el('p', { class: 'muted', text: order.notes ?? '' }),
        el('ul', { class: 'items' }, ...items.map((i) => el('li', {},
          el('span', { text: `${i.quantity} × ${i.productName} · ${i.colorName} · ${i.size} (${i.sku})` }),
          el('strong', { text: brl(i.unitPriceCents * i.quantity) })))),
        el('p', { text: `Produtos ${brl(order.subtotalCents)} · Frete ${brl(order.shippingCents)}${order.discountCents ? ` · Desconto −${brl(order.discountCents)}${[order.couponCode ? `cupom ${order.couponCode}` : '', order.pixDiscountCents ? `Pix ${brl(order.pixDiscountCents)}` : ''].filter(Boolean).map((x) => ` (${x})`).join('')}` : ''} · Total ${brl(order.totalCents)}` }),
        actions),
      el('div', { class: 'card' }, el('p', { text: `Pagamento: ${order.paymentMethod ?? 'não informado'}${order.paymentStatus === 'approved' ? ` · APROVADO em ${when(order.paidAt)}` : order.paymentStatus === 'refunded' ? ` · DEVOLVIDO ao cliente em ${when(order.refundedAt)}` : order.paymentStatus === 'pending' ? ' · aguardando pagamento no Mercado Pago' : ''}` }), ...payment.nodes, savePayment),
      labelCard(ctx, res.data, () => detailScreen(id)),
      el('div', { class: 'card' }, ...tracking.nodes, saveTracking,
        ...(order.trackingCode ? [el('p', {}, el('a', { href: 'https://rastreamento.correios.com.br/app/index.php', target: '_blank', rel: 'noopener noreferrer', text: 'Abrir o rastreamento dos Correios' }))] : [])),
      el('div', { class: 'card' }, el('h3', { text: 'Histórico' }),
        el('ul', { class: 'items' }, ...history.map((h) => el('li', {}, el('span', { text: `${when(h.at)} · ${STATUS[h.to]}${h.note ? ` · ${h.note}` : ''}` }))))));
  }

  listScreen();
  return [box];
}

// ---- relatórios ---------------------------------------------------------------------------------
export function reportsView(ctx) {
  const from = field('De', 'input', { type: 'date' });
  const to = field('Até', 'input', { type: 'date' });
  from.input.value = `${today().slice(0, 8)}01`;
  to.input.value = today();
  const out = el('div', {});
  const range = () => new URLSearchParams({ from: from.input.value, to: to.input.value }).toString();
  async function load() {
    out.replaceChildren();
    const res = await call(ctx, 'GET', `/api/admin/reports/orders?${range()}`);
    if (!res) return;
    const r = res.data;
    out.append(
      el('div', { class: 'card' },
        el('p', { text: `Pedidos: ${r.orders} · Cancelados: ${r.cancelled}` }),
        el('p', { text: `Produtos ${brl(r.productsCents)} · Frete ${brl(r.shippingCents)} · Total ${brl(r.totalCents)}` }),
        el('p', { class: 'muted', text: Object.entries(r.byStatus).map(([k, n]) => `${STATUS[k] ?? k}: ${n}`).join(' · ') || 'Sem pedidos no período.' }),
        el('p', { class: 'muted', text: 'Totais sem os cancelados. Pedido "Novo" ainda não significa pagamento recebido.' })),
      el('div', { class: 'card' }, el('h3', { text: 'Mais vendidos' }),
        el('ul', { class: 'items' }, ...r.topItems.map((i) => el('li', {}, el('span', { text: `${i.quantity} × ${i.name} (${i.sku})` }), el('strong', { text: brl(i.cents) }))))));
  }
  const csv = button('Baixar planilha (CSV)', () => once(csv, async () => {
    const res = await call(ctx, 'GET', `/api/admin/orders?${range()}`);
    if (!res) return;
    if (res.data.truncated) { ctx.error.textContent = 'Há mais de 500 pedidos no período. Reduza o intervalo para exportar tudo.'; return; }
    const money = (c) => (c / 100).toFixed(2).replace('.', ',');
    const rows = [['Pedido', 'Data', 'Cliente', 'Situação', 'Origem', 'Produtos', 'Frete', 'Total', 'Rastreio', 'Pagamento'],
      ...res.data.orders.map((o) => [o.number, when(o.createdAt), o.customerName, STATUS[o.status], CHANNEL[o.channel], money(o.subtotalCents), money(o.shippingCents), money(o.totalCents), o.trackingCode, o.paymentMethod])];
    const url = URL.createObjectURL(new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' }));
    const a = el('a', { href: url, download: `pedidos-${from.input.value}-a-${to.input.value}.csv` });
    a.click();
    URL.revokeObjectURL(url);
  }), 'secondary');
  load();
  return [el('div', { class: 'inline' }, el('div', {}, ...from.nodes), el('div', {}, ...to.nodes), button('Gerar', load), csv), out];
}
