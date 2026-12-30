import { api } from './api.js';
import { brl } from './format.js';
import { colorTools } from './colors.js';
import { helpRow } from './help.js';
import { mediaSection } from './media.js';
import { MESSAGES, el, messageFor } from './ui.js';
import { variantCard } from './variants.js';

// Variações do produto em lista: uma linha por cor, fechada. Ao clicar, abre os tamanhos (preço, estoque,
// situação), a cor (nome e amostra) e as fotos daquela cor, tudo no mesmo lugar. Só createElement/textContent.

const opened = new Map(); // productId -> Set de cores abertas (continua aberta depois de salvar)
const openSet = (productId) => opened.get(productId) ?? opened.set(productId, new Set()).get(productId);

// Resumo de uma cor para a linha fechada. Puro, para testar.
export function summarize(colorId, variants, images = null) {
  const list = variants.filter((v) => v.colorId === colorId);
  const prices = list.map((v) => v.priceCents).filter((p) => p != null);
  const min = prices.length ? Math.min(...prices) : null;
  const max = prices.length ? Math.max(...prices) : null;
  const photos = images ? images.filter((x) => x.colorId === colorId) : null;
  return {
    sizes: list.map((v) => v.size),
    stock: list.reduce((s, v) => s + (v.stockQuantity ?? 0), 0),
    price: min == null ? 'Sem preço' : min === max ? brl(min) : `${brl(min)} a ${brl(max)}`,
    photos: photos ? photos.length : null,
    waiting: photos ? photos.filter((x) => !x.published).length : 0,
    hasMain: photos ? photos.some((x) => x.role === 'exposicao' && x.published) : null,
  };
}
// Cor que a loja mostra primeiro: a escolhida (se ainda existir) ou, sem escolha, a primeira em ordem alfabética
// (mesma regra do banco). Puro, para testar.
export function effectiveFeatured(colorIds, featuredColorId) {
  if (featuredColorId && colorIds.includes(featuredColorId)) return { id: featuredColorId, auto: false };
  const first = [...colorIds].sort()[0];
  return first ? { id: first, auto: true } : null;
}

export function photoText(s) {
  if (s.photos == null) return 'Fotos: carregando…';
  if (!s.photos) return 'Sem fotos';
  return `${s.photos} ${s.photos === 1 ? 'foto' : 'fotos'}${s.waiting ? ` · ${s.waiting} a aprovar` : ''}`;
}

export function variationsSection({ productId, slug, productName, variants, featuredColorId = null, published, isAdmin, guard, error, reload, saved, onSaved }) {
  const tools = colorTools({ productId, slug, variants, isAdmin, guard, error, reload });
  const activeIds = [...new Set(variants.filter((v) => v.active !== false).map((v) => v.colorId))];
  const featured = effectiveFeatured(activeIds, featuredColorId);
  // A cor principal vem primeiro na lista, como na loja.
  const colors = [...tools.colors].sort((a, b) => (b.id === featured?.id) - (a.id === featured?.id));

  async function setFeatured(colorId, button) {
    button.disabled = true;
    error.textContent = '';
    try {
      const res = await api('PUT', `/api/admin/products/${encodeURIComponent(productId)}/featured-color`, { colorId }).catch(() => null);
      if (!res) { error.textContent = MESSAGES.upstream_unavailable; return; }
      if (guard(res)) return;
      if (!res.ok) { error.textContent = messageFor(res); return; }
      reload();
    } finally {
      button.disabled = false;
    }
  }
  const open = openSet(productId);
  if (saved) {
    const c = variants.find((v) => v.id === saved.id)?.colorId;
    if (c) open.add(c);
  }
  const allColors = colors.map((c) => ({ id: c.id, name: c.name }));
  const rows = [];
  let images = null;

  const row = (c) => {
    const details = el('details', { class: 'variation' });
    const dot = el('span', { class: 'swatch-dot', 'aria-hidden': 'true' });
    dot.style.setProperty('background', c.swatch ?? '#8a8174');
    const sizesCell = el('span', { class: 'variation-sizes' });
    const stockCell = el('span', { class: 'variation-cell' });
    const priceCell = el('span', { class: 'variation-cell' });
    const photoCell = el('span', { class: 'variation-cell' });
    const summary = el('summary', { class: 'variation-row' },
      el('span', { class: 'variation-color' }, dot, el('strong', { text: c.name }),
        ...(featured?.id === c.id ? [el('span', { class: 'featured-badge', title: featured.auto ? 'Automática: nenhuma cor foi marcada, então vale a primeira em ordem alfabética.' : 'Cor em destaque na loja.', text: featured.auto ? '★ Principal (automática)' : '★ Principal' })] : [])),
      sizesCell, priceCell, stockCell, photoCell,
      el('span', { class: 'variation-chevron', 'aria-hidden': 'true', text: '›' }));
    const paint = () => {
      const s = summarize(c.id, variants, images);
      sizesCell.replaceChildren(...s.sizes.map((z) => el('span', { class: 'size-pill', text: z })));
      priceCell.textContent = s.price;
      stockCell.textContent = `${s.stock} ${s.stock === 1 ? 'peça' : 'peças'}`;
      stockCell.classList.toggle('is-warn', s.stock === 0);
      photoCell.textContent = photoText(s);
      photoCell.classList.toggle('is-warn', s.photos === 0 || s.waiting > 0 || s.hasMain === false);
      photoCell.title = s.hasMain === false ? 'Falta uma foto Principal aprovada: sem ela a cor não aparece na loja.' : '';
    };
    paint();

    const body = el('div', { class: 'variation-body' });
    let built = false;
    const build = () => {
      if (built) return;
      built = true;
      const list = variants.filter((v) => v.colorId === c.id);
      const isMain = featured?.id === c.id;
      const mainBox = el('div', { class: 'featured-box' });
      if (isMain && !featured.auto) {
        const undo = el('button', { type: 'button', class: 'secondary', text: 'Voltar ao automático' });
        undo.addEventListener('click', () => setFeatured(null, undo));
        mainBox.append(el('p', { text: '★ Esta é a cor principal: a loja mostra esta cor primeiro (catálogo, galeria 3D e página do produto).' }), undo);
      } else {
        const make = el('button', { type: 'button', text: '★ Tornar esta a cor principal' });
        make.addEventListener('click', () => setFeatured(c.id, make));
        mainBox.append(el('p', { class: 'muted', text: isMain
          ? 'Hoje esta cor aparece primeiro só porque vem antes em ordem alfabética. Marque para fixar, ou abra outra cor e marque ela.'
          : 'Marque para a loja mostrar esta cor primeiro (catálogo, galeria 3D e página do produto).' }), make);
      }
      body.append(
        mainBox,
        el('h4', { text: 'Cor' }), tools.existingRow(c.id),
        el('h4', { text: `Tamanhos (${list.length})` }),
        ...list.map((v) => variantCard(v, { isAdmin, guard, published, notice: saved?.id === v.id ? saved.text : '', onSaved })),
        tools.addSizeForm(c),
        mediaSection({ productId, productName, colors: allColors, onlyColor: c.id, isAdmin, guard, error,
          onChange: (imgs) => { images = imgs; rows.forEach((r) => r.paint()); } }));
    };
    details.addEventListener('toggle', () => {
      if (details.open) { open.add(c.id); build(); } else open.delete(c.id);
    });
    details.append(summary, body);
    if (open.has(c.id)) { details.open = true; build(); }
    return { node: details, paint };
  };
  rows.push(...colors.map(row));

  // Uma consulta só para o resumo das fotos de todas as cores.
  api('GET', `/api/admin/products/${encodeURIComponent(productId)}/images`).then((res) => {
    if (res?.ok && images == null) { images = res.data.images; rows.forEach((r) => r.paint()); }
  }).catch(() => {});

  const expand = el('button', { type: 'button', class: 'secondary', text: 'Abrir todas' });
  expand.addEventListener('click', () => {
    const all = rows.every((r) => r.node.open);
    rows.forEach((r) => { r.node.open = !all; });
    expand.textContent = all ? 'Abrir todas' : 'Fechar todas';
  });

  // helpRow devolve [linha do título com o "?", texto de ajuda escondido].
  const [titleRow, helpText] = helpRow(el('h3', { text: `Variações (${colors.length} ${colors.length === 1 ? 'cor' : 'cores'})` }), 'Variações',
    'Cada linha é uma cor. Clique para abrir e editar os tamanhos (preço, estoque e situação), o nome e a amostra da cor e as fotos dela. Cada quadro tem o seu botão: salve um de cada vez.');
  return [
    el('div', { class: 'bar' }, titleRow, ...(colors.length > 1 ? [expand] : [])),
    helpText,
    el('div', { class: 'variation-list' },
      el('div', { class: 'variation-head', 'aria-hidden': 'true' },
        el('span', { text: 'Cor' }), el('span', { text: 'Tamanhos' }), el('span', { text: 'Preço' }), el('span', { text: 'Estoque' }), el('span', { text: 'Fotos' }), el('span', {})),
      ...(colors.length ? rows.map((r) => r.node) : [el('p', { class: 'muted', text: 'Nenhuma variação cadastrada.' })])),
    tools.addColorCard(),
  ];
}
