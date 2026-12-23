import { api } from './api.js';
import { dashboardView } from './dashboard.js';
import { publishChecklist } from './checklist.js';
import { mediaSection } from './media.js';
import { auditView, stationsView, usersView } from './operations.js';
import { customersView, ordersView, reportsView } from './orders.js';
import { paymentsView } from './payments.js';
import { bannersView } from './banners.js';
import { productsView } from './products.js';
import { productShippingCard, shippingView } from './shipping.js';
import { publicationSection } from './publication.js';
import { labelNodes } from './help.js';
import { variantCard, variantsTitle } from './variants.js';
import { MESSAGES, el, icon, messageFor } from './ui.js';

// Catálogo (Fase 4): lista, rascunho, variantes e — somente para administrador — preço, disponibilidade e
// estoque. A interface esconde o que o papel não pode fazer, mas quem decide é o servidor e o banco.

const app = document.getElementById('app');
const STATUS = { draft: 'Rascunho', published: 'Publicado', archived: 'Arquivado' };
function field(id, label, attrs = {}, tag = 'input') {
  return [...labelNodes(id, label), el(tag, { id, name: id, ...attrs })];
}

export function showCatalog({ role, onLogout, onSessionLost }) {
  app.classList.add('wide', 'shell');
  const isAdmin = role === 'admin';

  const guard = (res) => {
    if (res.status === 401 || res.status === 403 && res.data?.error === 'forbidden') { onSessionLost(); return true; }
    return false;
  };
  // Menu do painel: um item por seção. Só o que o perfil pode usar aparece (o servidor confere de novo).
  let current = 'Início';
  const groups = () => [
    ['', [['Início', home]]],
    ['Catálogo', [['Produtos', list], ['Estações', stations], ...(isAdmin ? [['Banners', banners]] : [])]],
    ...(isAdmin ? [
      ['Vendas', [['Pedidos', orders], ['Clientes', customers], ['Relatórios', reports], ['Envio', shipping], ['Pagamento', payments]]],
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
      ...groups().flatMap(([title, items]) => [...(title ? [el('p', { class: 'menu-group', text: title })] : []),
        ...items.map(([label, fn]) => {
          const b = button('', fn, { class: 'menu-item', ...(label === current ? { 'aria-current': 'page' } : {}) });
          b.append(icon(label), el('span', { text: label }));
          return b;
        })]),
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
  function home() {
    const targets = { Pedidos: orders, Produtos: list, Envio: shipping };
    section('Início', (ctx) => dashboardView({ ...ctx, go: (name) => (targets[name] ?? list)() }), home);
  }
  function payments() { section('Pagamento', paymentsView, payments); }
  function banners() { section('Banners', bannersView, banners); }
  function shipping() { section('Envio', shippingView, shipping); }
  function customers() { section('Clientes', customersView, customers); }
  function reports() { section('Relatórios', reportsView, reports); }
  function stations() { section('Estações da galeria', stationsView, stations, 'Estações'); }
  function users() { section('Usuários', usersView, users); }
  function audit() { section('Auditoria', auditView, audit); }

  function list() {
    current = 'Produtos';
    const error = el('p', { class: 'error', role: 'alert' });
    frame(header('Produtos'), error, productsView({ isAdmin, guard, error, open: detail, reload: list }));
  }

  async function detail(id, message = '', saved = null) {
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

    const nodes = [header(`${revision?.name ?? product.slug} · ${STATUS[product.status] ?? product.status}`, back),
      ...(message ? [el('p', { class: 'error', role: 'alert', text: message })] : []), error]; // separado: os cartões limpam `error` ao carregar
    nodes.push(publishChecklist({ productId: id, product, revision, variants, isAdmin }));
    nodes.push(publicationSection({ productId: id, product, revision, isAdmin, guard, error, reload }));
    nodes.push(revision && revision.state === 'draft' ? revisionForm(id, revision, error) : newRevisionBox(id, revision, error, reload));
    nodes.push(...variantsTitle());
    if (!variants.length) nodes.push(el('p', { class: 'muted', text: 'Nenhum tamanho cadastrado.' }));
    for (const v of variants) {
      nodes.push(variantCard(v, { isAdmin, guard, published: product.status === 'published', notice: saved?.id === v.id ? saved.text : '',
        onSaved: async (variantId, text) => { // recarrega sem tirar a pessoa do lugar
          const y = window.scrollY;
          await detail(id, '', { id: variantId, text });
          window.scrollTo(0, y);
        } }));
    }
    nodes.push(variantForm(id, error, reload));
    if (isAdmin) nodes.push(productShippingCard({ error, guard }, id));
    nodes.push(mediaSection({ productId: id, productName: revision?.name ?? '', colors: [...new Map(variants.map((v) => [v.colorId, { id: v.colorId, name: v.colorName }])).values()], isAdmin, guard, error }));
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

  function variantForm(id, error, reload) {
    const btn = el('button', { type: 'submit', text: 'Adicionar tamanho' });
    const form = el('form', { novalidate: '', class: 'card' },
      el('h3', { text: 'Adicionar tamanho ou cor' }),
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

  home();
}
