import { api } from './api.js';
import { brl } from './format.js';
import { statusText } from './orders.js';
import { isOpenReturn } from './returns.js';
import { MESSAGES, el, messageFor } from './ui.js';

// Início: resumo do dia com dados reais (pedidos, produtos e envio). Só createElement/textContent.
// O que o perfil não pode ver (pedidos e envio são de administrador) simplesmente não aparece.

const PAID = new Set(['paid', 'preparing', 'shipped', 'delivered']);
const dayOf = (iso) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(iso));
const shortDay = (ymd) => `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}`;
const when = (iso) => new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// Dias (AAAA-MM-DD, horário de Brasília) dos últimos n dias, do mais antigo ao de hoje.
export function lastDays(n, now = new Date()) {
  return Array.from({ length: n }, (_, i) => dayOf(new Date(now.getTime() - (n - 1 - i) * 86_400_000)));
}

// Números do painel a partir das listas. Puro, para poder testar.
export function summarize({ orders = [], products = [], shipping = null, returns = [], today = dayOf(new Date()) }) {
  const live = orders.filter((o) => o.status !== 'cancelled');
  const month = today.slice(0, 7);
  const kpis = {
    ordersToday: live.filter((o) => dayOf(o.createdAt) === today).length,
    paidMonthCents: live.filter((o) => PAID.has(o.status) && dayOf(o.createdAt).startsWith(month)).reduce((s, o) => s + o.totalCents, 0),
    published: products.filter((p) => p.status === 'published').length,
    toShip: orders.filter((o) => o.status === 'paid' || o.status === 'preparing').length,
  };
  const alerts = [];
  const asked = returns.filter(isOpenReturn).length;
  if (asked) alerts.push({ level: 'warn', title: plural(asked, 'devolução para resolver', 'devoluções para resolver'), text: 'Clientes pediram cancelamento ou devolução.', go: 'Pedidos' });
  if (kpis.toShip) alerts.push({ level: 'warn', title: plural(kpis.toShip, 'pedido para enviar', 'pedidos para enviar'), text: 'Pagos e ainda sem envio.', go: 'Pedidos' });
  const waiting = orders.filter((o) => o.status === 'new' && o.paymentStatus === 'pending').length;
  if (waiting) alerts.push({ level: 'info', title: plural(waiting, 'pedido aguardando pagamento', 'pedidos aguardando pagamento'), text: 'O cliente ainda não concluiu no Mercado Pago.', go: 'Pedidos' });
  const drafts = products.filter((p) => p.status === 'draft').length;
  if (drafts) alerts.push({ level: 'info', title: plural(drafts, 'produto em rascunho', 'produtos em rascunho'), text: 'Ainda não aparecem na loja.', go: 'Produtos' });
  const soldOut = products.filter((p) => p.status === 'published' && p.stock === 0).length;
  if (soldOut) alerts.push({ level: 'warn', title: plural(soldOut, 'produto esgotado', 'produtos esgotados'), text: 'Publicados, mas sem estoque.', go: 'Produtos' });
  if (shipping) {
    const active = (shipping.methods ?? []).filter((m) => m.active);
    if (!shipping.originCep) alerts.push({ level: 'warn', title: 'CEP de origem vazio', text: 'Sem ele os Correios não calculam o frete.', go: 'Envio' });
    if (!active.some((m) => m.kind === 'fixed' || m.kind === 'pickup' || shipping.correiosConfigured)) alerts.push({ level: 'warn', title: 'Nenhum frete pagável no site', text: 'Cadastre uma forma de envio.', go: 'Envio' });
    if (active.some((m) => m.kind === 'correios') && !shipping.correiosConfigured) alerts.push({ level: 'warn', title: 'Correios sem credenciais', text: 'PAC e SEDEX não aparecem para o cliente.', go: 'Envio' });
  }
  return { kpis, alerts };
}

// Pedidos (sem cancelados) por dia, para o gráfico.
export function perDay(orders, days) {
  const count = Object.fromEntries(days.map((d) => [d, 0]));
  for (const o of orders) if (o.status !== 'cancelled' && dayOf(o.createdAt) in count) count[dayOf(o.createdAt)] += 1;
  return days.map((d) => ({ day: d, n: count[d] }));
}

export function dashboardView({ error, guard, isAdmin, go }) {
  const box = el('div', { class: 'dash' }, el('p', { class: 'muted', text: 'Carregando…' }));
  const get = async (path) => {
    const res = await api('GET', path).catch(() => null);
    if (!res) { error.textContent = MESSAGES.upstream_unavailable; return null; }
    if (guard(res)) return null;
    if (!res.ok) { error.textContent = messageFor(res); return null; }
    return res.data;
  };
  const link = (text, target, cls = 'secondary') => {
    const b = el('button', { type: 'button', class: cls, text });
    b.addEventListener('click', () => go(target));
    return b;
  };

  (async () => {
    const since = lastDays(30)[0];
    const [p, o, s, r] = await Promise.all([
      get('/api/admin/products'),
      isAdmin ? get(`/api/admin/orders?from=${since}`) : null,
      isAdmin ? get('/api/admin/shipping') : null,
      isAdmin ? get('/api/admin/orders?returns=open') : null,
    ]);
    if (!p) { box.replaceChildren(); return; }
    const orders = o?.orders ?? [];
    const { kpis, alerts } = summarize({ orders, products: p.products, shipping: s, returns: r?.orders ?? [] });

    const kpi = (label, value, hint) => el('div', { class: 'kpi' }, el('span', { class: 'kpi-label', text: label }), el('strong', { class: 'kpi-value', text: value }), el('span', { class: 'kpi-hint', text: hint }));
    const cards = [
      ...(isAdmin ? [kpi('Pedidos hoje', String(kpis.ordersToday), 'sem os cancelados'), kpi('Recebido no mês', brl(kpis.paidMonthCents), 'pedidos pagos')] : []),
      kpi('Produtos publicados', String(kpis.published), `${p.products.length} no total`),
      ...(isAdmin ? [kpi('Aguardando envio', String(kpis.toShip), 'pagos e sem envio')] : []),
    ];

    const attention = el('section', { class: 'card attention' }, el('h3', { text: 'Precisa da sua atenção' }));
    if (!alerts.length) attention.append(el('p', { class: 'alert ok', text: 'Tudo em dia.' }));
    for (const a of alerts) {
      const b = el('button', { type: 'button', class: `alert ${a.level}` }, el('strong', { text: a.title }), el('span', { text: a.text }));
      b.addEventListener('click', () => go(a.go));
      attention.append(b);
    }

    const parts = [el('div', { class: 'dash-head' },
      el('p', { class: 'eyebrow', text: new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'long', day: 'numeric', month: 'long' }) }),
      el('div', { class: 'row' }, ...(isAdmin ? [link('Ver pedidos', 'Pedidos')] : []), link('+ Novo produto', 'Produtos', ''))),
      el('div', { class: 'kpis' }, ...cards)];

    const middle = el('div', { class: 'dash-grid' });
    if (isAdmin) {
      const chart = el('div', { class: 'chart', role: 'img' });
      const toggles = el('div', { class: 'row', role: 'group', 'aria-label': 'Período' });
      const draw = (n) => {
        const data = perDay(orders, lastDays(n));
        const max = Math.max(1, ...data.map((d) => d.n));
        const total = data.reduce((sum, d) => sum + d.n, 0);
        chart.setAttribute('aria-label', `${plural(total, 'pedido', 'pedidos')} nos últimos ${n} dias`);
        chart.replaceChildren(...data.map((d, i) => {
          const bar = el('span', { class: `bar-fill${i === data.length - 1 ? ' today' : ''}` });
          bar.style.height = `${Math.max(2, (d.n / max) * 100)}%`;
          return el('div', { class: 'bar-col', title: `${shortDay(d.day)}: ${plural(d.n, 'pedido', 'pedidos')}` },
            el('span', { class: 'bar-n', text: d.n ? String(d.n) : '' }), bar,
            el('span', { class: 'bar-day', text: n <= 7 || i % 5 === 4 || i === data.length - 1 ? shortDay(d.day) : '' }));
        }));
        for (const b of toggles.children) b.setAttribute('aria-pressed', String(b.dataset.days === String(n)));
      };
      for (const n of [7, 30]) {
        const b = el('button', { type: 'button', class: 'pill', 'data-days': String(n), text: `${n} dias` });
        b.addEventListener('click', () => draw(n));
        toggles.append(b);
      }
      middle.append(el('section', { class: 'card' }, el('div', { class: 'bar' }, el('h3', { text: 'Pedidos por dia' }), toggles), chart));
      draw(7);
    }
    middle.append(attention);
    parts.push(middle);

    if (isAdmin) {
      const recent = el('ul', { class: 'items' }, ...orders.slice(0, 5).map((x) => el('li', {},
        el('span', { text: `#${x.number} · ${when(x.createdAt)} · ${x.customerName ?? '—'} · ${brl(x.totalCents)}` }),
        el('span', { class: `status s-${x.status}`, text: statusText(x) }))));
      if (!orders.length) recent.append(el('li', { class: 'muted', text: 'Nenhum pedido nos últimos 30 dias.' }));
      parts.push(el('section', { class: 'card' }, el('h3', { text: 'Pedidos recentes' }), recent));
    }
    box.replaceChildren(...parts);
  })();
  return [box];
}
