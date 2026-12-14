import { api } from './api.js';
import { mediaSection } from './media.js';
import { auditView, stationsView, usersView } from './operations.js';
import { customersView, ordersView, reportsView } from './orders.js';
import { productShippingCard, shippingView } from './shipping.js';
import { publicationSection } from './publication.js';
import { MESSAGES, el, messageFor } from './ui.js';

// Catálogo (Fase 4): lista, rascunho, variantes e — somente para administrador — preço, disponibilidade e
// estoque. A interface esconde o que o papel não pode fazer, mas quem decide é o servidor e o banco.

const app = document.getElementById('app');
const STATUS = { draft: 'Rascunho', published: 'Publicado', archived: 'Arquivado' };
const AVAIL = { unknown: 'Não informado', in_stock: 'Em estoque', low_stock: 'Poucas unidades', out_of_stock: 'Esgotado' };
const brl = (cents) => (cents == null ? '—' : (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));

// "199,90" -> 19990 (sem ponto flutuante). null se inválido.
export function parseReais(text) {
  const m = /^(\d{1,7})(?:,(\d{1,2}))?$/.exec(String(text).trim());
  return m ? Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0') || 0) : null;
}

function field(id, label, attrs = {}, tag = 'input') {
  return [el('label', { for: id, text: label }), el(tag, { id, name: id, ...attrs })];
}

export function showCatalog({ role, onLogout, onSessionLost }) {
  app.classList.add('wide', 'shell');
  const isAdmin = role === 'admin';

  const guard = (res) => {
    if (res.status === 401 || res.status === 403 && res.data?.error === 'forbidden') { onSessionLost(); return true; }
    return false;
  };
  // Menu do painel: um item por seção. Só o que o perfil pode usar aparece (o servidor confere de novo).
  let current = 'Produtos';
  const groups = () => [
    ['Catálogo', [['Produtos', list], ['Estações', stations]]],
    ...(isAdmin ? [
      ['Vendas', [['Pedidos', orders], ['Clientes', customers], ['Relatórios', reports], ['Envio', shipping]]],
      ['Sistema', [['Usuários', users], ['Auditoria', audit]]],
    ] : []),
  ];
  const button = (text, onClick, props = {}) => {
    const b = el('button', { type: 'button', text, ...props });
    b.addEventListener('click', onClick);
    return b;
  };
  const sidebar = () => {
    const menu = el('nav', { id: 'admin-menu', class: 'menu', 'aria-label': 'Seções do painel' },
      ...groups().flatMap(([title, items]) => [el('p', { class: 'menu-group', text: title }),
        ...items.map(([label, fn]) => button(label, fn, { class: 'menu-item', ...(label === current ? { 'aria-current': 'page' } : {}) }))]),
      el('p', { class: 'menu-group', text: isAdmin ? 'Administrador' : 'Editor' }),
      button('Sair', onLogout, { class: 'menu-item' }));
    // Só no celular: o menu abre e fecha.
    const toggle = button('Menu', () => {
      const open = menu.classList.toggle('open');
      toggle.setAttribute('aria-expanded', String(open));
    }, { class: 'menu-toggle secondary', 'aria-controls': 'admin-menu', 'aria-expanded': 'false' });
    return el('aside', { class: 'sidebar' },
      el('div', { class: 'sidebar-top' }, el('h1', { class: 'brand', text: 'RAMAZZONI ' }, el('span', { text: 'Administração' })), toggle),
      menu);
  };
  const header = (title, ...extra) => el('div', { class: 'bar' }, el('h2', { text: title }), ...extra);
  const frame = (...nodes) => app.replaceChildren(sidebar(), el('div', { class: 'content' }, ...nodes));

  const section = (title, view, reload, item = title) => {
    current = item;
    const error = el('p', { class: 'error', role: 'alert' });
    frame(header(title), error, ...view({ error, guard, isAdmin, reload }));
  };
  function orders() { section('Pedidos', ordersView, orders); }
  function shipping() { section('Envio', shippingView, shipping); }
  function customers() { section('Clientes', customersView, customers); }
  function reports() { section('Relatórios', reportsView, reports); }
  function stations() { section('Estações da galeria', stationsView, stations, 'Estações'); }
  function users() { section('Usuários', usersView, users); }
  function audit() { section('Auditoria', auditView, audit); }

  async function list() {
    const error = el('p', { class: 'error', role: 'alert' });
    const status = el('p', { class: 'muted', role: 'status', text: 'Carregando produtos… (a primeira vez pode levar até 1 minuto)' });
    const ul = el('ul', { class: 'items' });
    const retry = button('Tentar de novo', list, { class: 'secondary' });
    retry.hidden = true;
    current = 'Produtos';
    frame(header('Produtos'), error, el('h3', { text: 'Produtos cadastrados' }), status, retry, ul, createForm(error));
    const res = await api('GET', '/api/admin/products').catch(() => null);
    if (res && guard(res)) return;
    if (!res?.ok) {
      status.textContent = '';
      error.textContent = res ? messageFor(res) : MESSAGES.upstream_unavailable;
      retry.hidden = false;
      return;
    }
    const { products } = res.data;
    status.textContent = products.length
      ? `${products.length} produto(s).`
      : 'Nenhum produto cadastrado ainda. As peças que aparecem na loja são uma vitrine de demonstração e não estão no banco de dados.';
    for (const p of products) {
      ul.append(el('li', {}, el('span', { text: `${p.name ?? '(sem nome)'} · ${p.slug} · ${STATUS[p.status] ?? p.status}` }),
        button('Abrir', () => detail(p.id), { class: 'secondary' })));
    }
  }

  function createForm(error) {
    const btn = el('button', { type: 'submit', text: 'Criar rascunho' });
    const form = el('form', { novalidate: '', class: 'card' },
      el('h3', { text: 'Novo produto' }),
      ...field('slug', 'Identificador (slug)', { maxlength: '80', required: '', pattern: '[a-z0-9]+(-[a-z0-9]+)*', placeholder: 'camisa-linho' }),
      ...field('name', 'Nome', { maxlength: '160' }), btn);
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      error.textContent = '';
      btn.disabled = true;
      const body = { slug: form.slug.value.trim() };
      if (form.name.value.trim()) body.name = form.name.value.trim();
      const res = await api('POST', '/api/admin/products', body).catch(() => null);
      btn.disabled = false;
      if (!res) { error.textContent = MESSAGES.upstream_unavailable; return; }
      if (guard(res)) return;
      if (!res.ok) { error.textContent = messageFor(res); return; }
      detail(res.data.product.id);
    });
    return form;
  }

  async function detail(id) {
    current = 'Produtos';
    const error = el('p', { class: 'error', role: 'alert' });
    const res = await api('GET', `/api/admin/products/${encodeURIComponent(id)}`).catch(() => null);
    if (!res) { frame(el('p', { class: 'error', text: MESSAGES.upstream_unavailable })); return; }
    if (guard(res)) return;
    if (!res.ok) { frame(header('Produto'), el('p', { class: 'error', text: messageFor(res) })); return; }
    const { product, revision, variants } = res.data;
    const back = el('button', { type: 'button', class: 'secondary', text: 'Voltar' });
    back.addEventListener('click', list);
    const reload = () => detail(id);

    const nodes = [header(`${product.slug} · ${STATUS[product.status] ?? product.status}`, back), error];
    nodes.push(publicationSection({ productId: id, product, revision, isAdmin, guard, error, reload }));
    nodes.push(revision && revision.state === 'draft' ? revisionForm(id, revision, error) : newRevisionBox(id, revision, error, reload));
    nodes.push(el('h3', { text: 'Variantes' }));
    if (!variants.length) nodes.push(el('p', { class: 'muted', text: 'Sem variantes.' }));
    for (const v of variants) nodes.push(variantCard(v, error, reload));
    nodes.push(variantForm(id, error, reload));
    if (isAdmin) nodes.push(productShippingCard({ error, guard }, id));
    nodes.push(mediaSection({ productId: id, colors: [...new Set(variants.map((v) => v.colorId))], isAdmin, guard, error }));
    frame(...nodes);
  }

  function newRevisionBox(id, revision, error, reload) {
    const b = el('button', { type: 'button', text: 'Criar nova revisão em rascunho' });
    b.addEventListener('click', async () => {
      const r = await api('POST', `/api/admin/products/${encodeURIComponent(id)}/revisions`, {});
      if (guard(r)) return;
      if (!r.ok) { error.textContent = messageFor(r); return; }
      reload();
    });
    return el('div', { class: 'card' }, el('p', { class: 'muted', text: revision ? `Revisão ${revision.revisionNo} está "${revision.state}": não editável.` : 'Sem revisão.' }), b);
  }

  function revisionForm(id, rev, error) {
    const btn = el('button', { type: 'submit', text: 'Salvar rascunho' });
    const ok = el('span', { class: 'muted' });
    const form = el('form', { novalidate: '', class: 'card' },
      el('h3', { text: `Revisão ${rev.revisionNo} (rascunho)` }),
      ...field('name', 'Nome', { maxlength: '160', value: rev.name ?? '' }),
      ...field('shortDescription', 'Descrição curta', { maxlength: '300', value: rev.shortDescription ?? '' }),
      ...field('description', 'Descrição', { maxlength: '5000', rows: '4' }, 'textarea'),
      ...field('composition', 'Composição', { maxlength: '500', value: rev.composition ?? '' }),
      ...field('origin', 'Origem', { maxlength: '200', value: rev.origin ?? '' }),
      ...field('care', 'Cuidados (um por linha)', { rows: '3' }, 'textarea'),
      btn, ok);
    form.description.value = rev.description ?? '';
    form.care.value = (rev.care ?? []).join('\n');
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      error.textContent = ''; ok.textContent = '';
      btn.disabled = true;
      const orNull = (s) => (s.trim() === '' ? null : s);
      const r = await api('PATCH', `/api/admin/products/${encodeURIComponent(id)}/revision`, {
        name: orNull(form.name.value), shortDescription: orNull(form.shortDescription.value),
        description: orNull(form.description.value), composition: orNull(form.composition.value),
        origin: orNull(form.origin.value), care: form.care.value.split('\n').map((s) => s.trim()).filter(Boolean),
      }).catch(() => null);
      btn.disabled = false;
      if (!r) { error.textContent = MESSAGES.upstream_unavailable; return; }
      if (guard(r)) return;
      if (!r.ok) { error.textContent = messageFor(r); return; }
      ok.textContent = 'Salvo.';
    });
    return form;
  }

  function variantCard(v, error, reload) {
    const lines = [
      el('strong', { text: `${v.sku} · ${v.colorName} · ${v.size}${v.active ? '' : ' (inativa)'}` }),
      el('p', { class: 'muted', text: `Preço: ${brl(v.priceCents)} · ${AVAIL[v.availability] ?? v.availability}${isAdmin ? ` · Estoque: ${v.stockQuantity ?? 0}` : ''}` }),
    ];
    const card = el('div', { class: 'card' }, ...lines);
    if (!isAdmin) return card;

    const act = async (method, path, body) => {
      error.textContent = '';
      const r = await api(method, path, body).catch(() => null);
      if (!r) { error.textContent = MESSAGES.upstream_unavailable; return; }
      if (guard(r)) return;
      if (!r.ok) { error.textContent = messageFor(r); return; }
      reload();
    };
    const base = `/api/admin/variants/${encodeURIComponent(v.id)}`;

    const price = el('form', { novalidate: '', class: 'inline' },
      ...field(`p-${v.id}`, 'Preço (R$)', { inputmode: 'decimal', placeholder: '199,90', value: v.priceCents == null ? '' : (v.priceCents / 100).toFixed(2).replace('.', ',') }),
      ...field(`c-${v.id}`, 'Preço "de" (opcional)', { inputmode: 'decimal', value: v.compareAtPriceCents == null ? '' : (v.compareAtPriceCents / 100).toFixed(2).replace('.', ',') }),
      el('button', { type: 'submit', text: 'Salvar preço' }));
    price.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const p = parseReais(price.elements[0].value);
      const raw = price.elements[1].value.trim();
      const c = raw === '' ? null : parseReais(raw);
      if (p == null || (raw !== '' && c == null)) { error.textContent = MESSAGES.invalid_request; return; }
      act('PUT', `${base}/price`, { priceCents: p, compareAtPriceCents: c });
    });

    const sel = el('select', { id: `a-${v.id}` }, ...Object.entries(AVAIL).map(([k, label]) => { const o = el('option', { value: k, text: label }); if (k === v.availability) o.selected = true; return o; }));
    const avail = el('form', { novalidate: '', class: 'inline' }, el('label', { for: `a-${v.id}`, text: 'Disponibilidade' }), sel, el('button', { type: 'submit', text: 'Salvar' }));
    avail.addEventListener('submit', (ev) => { ev.preventDefault(); act('PUT', `${base}/availability`, { availability: sel.value }); });

    const stock = el('form', { novalidate: '', class: 'inline' },
      ...field(`d-${v.id}`, 'Ajuste de estoque (+/−)', { inputmode: 'numeric', placeholder: '10 ou -2' }),
      ...field(`r-${v.id}`, 'Motivo', { maxlength: '300' }),
      el('button', { type: 'submit', text: 'Ajustar' }));
    stock.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const raw = stock.elements[0].value.trim();
      const delta = /^-?\d{1,6}$/.test(raw) ? Number(raw) : NaN;
      if (!Number.isInteger(delta) || delta === 0) { error.textContent = MESSAGES.invalid_request; return; }
      act('POST', `${base}/stock`, { delta, reason: stock.elements[1].value });
    });
    card.append(price, avail, stock);
    return card;
  }

  function variantForm(id, error, reload) {
    const btn = el('button', { type: 'submit', text: 'Adicionar variante' });
    const form = el('form', { novalidate: '', class: 'card' },
      el('h3', { text: 'Nova variante' }),
      ...field('sku', 'SKU', { maxlength: '64', required: '' }),
      ...field('colorId', 'Cor (identificador)', { maxlength: '40', required: '', placeholder: 'preto' }),
      ...field('colorName', 'Cor (nome)', { maxlength: '60', required: '' }),
      ...field('size', 'Tamanho', { maxlength: '20', required: '' }),
      el('p', { class: 'muted', text: isAdmin ? 'Preço e estoque são definidos depois de criar.' : 'Preço, disponibilidade e estoque são definidos por um administrador.' }),
      btn);
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      error.textContent = '';
      btn.disabled = true;
      const r = await api('POST', `/api/admin/products/${encodeURIComponent(id)}/variants`, {
        sku: form.sku.value.trim(), colorId: form.colorId.value.trim(), colorName: form.colorName.value.trim(), size: form.size.value.trim(),
      }).catch(() => null);
      btn.disabled = false;
      if (!r) { error.textContent = MESSAGES.upstream_unavailable; return; }
      if (guard(r)) return;
      if (!r.ok) { error.textContent = messageFor(r); return; }
      reload();
    });
    return form;
  }

  list();
}
