import { api } from './api.js';
import { MESSAGES, el, messageFor } from './ui.js';
import { photoPicker } from './photos.js';

// Variação de cor: no cadastro (várias cores, cada uma com amostra e fotos) e na tela do produto
// (mudar a amostra/nome de uma cor, acrescentar cor ou tamanho). Só createElement/textContent.

export const MAX_COLORS = 8;
const slugify = (text) => String(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

// Sugestão de amostra pelo nome da cor (a pessoa pode trocar no seletor).
const KNOWN = [
  ['off-white', '#f3efe6'], ['branco', '#f5f5f2'], ['preto', '#111111'], ['chumbo', '#3d3d3f'], ['grafite', '#4a4a4d'],
  ['cinza', '#8c8c8c'], ['mescla', '#a7a7a2'], ['marinho', '#1f2a44'], ['azul', '#2f5a9e'], ['vermelho', '#b3261e'],
  ['vinho', '#5e1a26'], ['bordo', '#6d1f2c'], ['rosa', '#e5a3b4'], ['verde', '#3f6b45'], ['oliva', '#6b6b3a'],
  ['musgo', '#4f5a33'], ['bege', '#d8c3a5'], ['areia', '#d9c7a7'], ['nude', '#d6b8a0'], ['caramelo', '#a8672f'],
  ['marrom', '#5c3b28'], ['cafe', '#4b3324'], ['amarelo', '#e3b62d'], ['mostarda', '#c79a2a'], ['laranja', '#d9692b'],
  ['terracota', '#b5573a'], ['lilas', '#b49ac8'], ['roxo', '#5b3a7a'], ['creme', '#efe4cc'], ['dourado', '#b08d57'],
];
export function suggestSwatch(name) {
  const key = slugify(name);
  return KNOWN.find(([k]) => key === k || key.startsWith(`${k}-`) || key.includes(k))?.[1] ?? null;
}
export const colorIdOf = (name) => slugify(name).slice(0, 40) || 'unica';

// Erros de uma lista de cores [{ name }] (nome vazio, repetido ou limite).
export function colorProblems(colors) {
  const out = [];
  if (!colors.length) out.push('pelo menos uma cor');
  if (colors.length > MAX_COLORS) out.push(`até ${MAX_COLORS} cores`);
  if (colors.some((c) => !c.name.trim())) out.push('o nome de cada cor');
  const ids = colors.filter((c) => c.name.trim()).map((c) => colorIdOf(c.name));
  if (new Set(ids).size !== ids.length) out.push('cores com nomes diferentes (há uma repetida)');
  return out;
}

// Monta as variantes (cor × tamanho) com códigos (SKU) que não se repetem. Puro, para poder testar.
export function planVariants(slug, colors, sizes, takenSkus = []) {
  const taken = new Set(takenSkus.map((s) => s.toUpperCase()));
  const out = [];
  for (const c of colors) {
    const colorId = c.colorId ?? colorIdOf(c.name);
    for (const size of sizes) {
      const base = `${slug.slice(0, 40)}-${colorId.slice(0, 14)}-${slugify(size) || 'u'}`.slice(0, 60).toUpperCase().replace(/-+$/, '');
      let sku = base;
      for (let n = 2; taken.has(sku); n += 1) sku = `${base}-${n}`;
      taken.add(sku);
      out.push({ sku, colorId, colorName: c.name.trim(), swatch: c.swatch ?? null, size });
    }
  }
  return out;
}

// ---- cadastro: lista de cores, cada uma com nome, amostra e fotos --------------------------------
export function colorEditor({ onError, onChange, productName }) {
  const rows = [];
  let seq = 0;
  const list = el('div', { class: 'color-list' });
  const add = el('button', { type: 'button', class: 'secondary', text: '+ Adicionar outra cor' });

  function addRow() {
    const n = ++seq;
    const name = el('input', { id: `new-color-${n}`, maxlength: '60', placeholder: 'Ex: Preto', 'aria-required': 'true' });
    const swatch = el('input', { id: `new-swatch-${n}`, type: 'color', value: '#8a8174', class: 'swatch-input' });
    const row = { name, swatch, touched: false, node: null, picker: null };
    row.picker = photoPicker({ id: `new-photo-${n}`, onError, onChange,
      subject: () => [productName(), name.value.trim()].filter(Boolean).join(' — ') });
    const title = el('h4', { class: 'color-title' });
    const remove = el('button', { type: 'button', class: 'secondary', text: 'Tirar esta cor' });
    remove.addEventListener('click', () => { rows.splice(rows.indexOf(row), 1); row.node.remove(); sync(); onChange(); });
    name.addEventListener('input', () => {
      const s = suggestSwatch(name.value);
      if (!row.touched && s) swatch.value = s;
      sync();
    });
    swatch.addEventListener('input', () => { row.touched = true; });
    row.title = title;
    row.remove = remove;
    row.node = el('section', { class: 'color-row' },
      el('div', { class: 'color-row-head' }, title, remove),
      el('div', { class: 'color-fields' },
        el('div', {}, el('label', { for: name.id, text: 'Nome da cor' }, el('span', { class: 'req', 'aria-hidden': 'true', text: ' *' })), name),
        el('div', {}, el('label', { for: swatch.id, text: 'Amostra' }), swatch)),
      el('p', { class: 'muted', text: 'Fotos desta cor (a principal aparece no catálogo):' }),
      ...row.picker.nodes);
    rows.push(row);
    list.append(row.node);
    sync();
  }
  function sync() {
    rows.forEach((r, i) => {
      r.title.textContent = `Cor ${i + 1}${r.name.value.trim() ? ` · ${r.name.value.trim()}` : ''}`;
      r.remove.hidden = rows.length === 1;
    });
    add.disabled = rows.length >= MAX_COLORS;
  }
  add.addEventListener('click', () => { addRow(); rows.at(-1).name.focus(); });
  addRow();

  return {
    nodes: [list, add, el('p', { class: 'muted', text: `Até ${MAX_COLORS} cores. Cada cor recebe todos os tamanhos da próxima etapa.` })],
    read: () => rows.map((r) => ({ name: r.name.value.trim(), swatch: r.swatch.value, picker: r.picker })),
    refresh: () => rows.forEach((r) => r.picker.refresh()),
    problem: () => rows.map((r) => r.picker.problem()).find(Boolean) ?? '',
    get cover() { return rows.map((r) => r.picker.cover).find(Boolean) ?? null; },
  };
}

// ---- tela do produto: cores existentes + acrescentar cor ou tamanho -----------------------------
export function colorsCard({ productId, slug, variants, isAdmin, guard, error, reload }) {
  const call = async (method, path, body) => {
    const res = await api(method, path, body).catch(() => null);
    if (!res) throw Object.assign(new Error('api'), { text: MESSAGES.upstream_unavailable });
    if (guard(res)) throw Object.assign(new Error('api'), { quiet: true });
    if (!res.ok) throw Object.assign(new Error('api'), { text: messageFor(res) });
    return res.data;
  };
  const report = (e) => { if (!e.quiet) error.textContent = e.text ?? MESSAGES.upstream_unavailable; };
  const colors = [...new Map(variants.map((v) => [v.colorId, { id: v.colorId, name: v.colorName, swatch: v.swatch }])).values()];
  const sizes = [...new Set(variants.map((v) => v.size))];
  const priceOf = (colorId) => {
    const p = variants.filter((v) => (!colorId || v.colorId === colorId) && v.priceCents != null).map((v) => v.priceCents);
    return p.length ? Math.min(...p) : null;
  };
  const reais = (c) => (c == null ? '' : (c / 100).toFixed(2).replace('.', ','));
  const parse = (t) => { const m = /^(\d{1,7})(?:,(\d{1,2}))?$/.exec(String(t).trim()); return m ? Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0') || 0) : null; };
  let seq = 0;
  const id = (p) => `cc-${p}-${++seq}`;

  // Preço e estoque iniciais de uma variante nova (somente administrador).
  async function setup(variant, priceCents, stock) {
    if (!isAdmin) return;
    const v = `/api/admin/variants/${encodeURIComponent(variant.id)}`;
    if (priceCents != null) await call('PUT', `${v}/price`, { priceCents });
    if (stock > 0) await call('POST', `${v}/stock`, { delta: stock, reason: 'Estoque inicial da cor/tamanho' });
    await call('PUT', `${v}/availability`, { availability: stock > 0 ? 'in_stock' : 'out_of_stock' });
  }

  // Cores existentes: mudar nome e amostra (vale para todos os tamanhos da cor).
  const existing = colors.map((c) => {
    const nameId = id('n');
    const swId = id('s');
    const name = el('input', { id: nameId, maxlength: '60', value: c.name });
    const sw = el('input', { id: swId, type: 'color', class: 'swatch-input', value: c.swatch ?? suggestSwatch(c.name) ?? '#8a8174' });
    const note = el('p', { class: 'muted', role: 'status', text: c.swatch ? '' : 'Amostra ainda não escolhida: a loja mostra cinza.' });
    const save = el('button', { type: 'button', class: 'secondary', text: 'Salvar cor' });
    save.addEventListener('click', async () => {
      error.textContent = '';
      if (!name.value.trim()) { note.textContent = 'Escreva o nome da cor.'; return; }
      save.disabled = true;
      try {
        for (const v of variants.filter((x) => x.colorId === c.id)) {
          await call('PATCH', `/api/admin/variants/${encodeURIComponent(v.id)}`, { colorName: name.value.trim(), swatch: sw.value });
        }
        reload();
      } catch (e) { report(e); save.disabled = false; }
    });
    return el('div', { class: 'color-existing' },
      el('span', { class: 'swatch-dot', 'aria-hidden': 'true' }),
      el('div', {}, el('label', { for: nameId, text: 'Nome' }), name),
      el('div', {}, el('label', { for: swId, text: 'Amostra' }), sw),
      save, note);
  });
  // A bolinha mostra a amostra atual (CSSOM: permitido pela CSP do painel).
  existing.forEach((node, i) => {
    const dot = node.querySelector('.swatch-dot');
    const input = node.querySelector('input[type=color]');
    const paint = () => dot.style.setProperty('background', input.value);
    input.addEventListener('input', paint);
    paint();
  });

  // Acrescentar uma cor nova (com todos os tamanhos escolhidos).
  const nName = el('input', { id: id('nn'), maxlength: '60', placeholder: 'Ex: Off-white' });
  const nSw = el('input', { id: id('ns'), type: 'color', class: 'swatch-input', value: '#8a8174' });
  let nTouched = false;
  nSw.addEventListener('input', () => { nTouched = true; });
  nName.addEventListener('input', () => { const s = suggestSwatch(nName.value); if (!nTouched && s) nSw.value = s; });
  const nSizes = el('input', { id: id('nz'), maxlength: '100', value: sizes.join(', '), placeholder: 'P, M, G, GG' });
  const nPrice = el('input', { id: id('np'), inputmode: 'decimal', value: reais(priceOf()), placeholder: '0,00' });
  const nStock = el('input', { id: id('nq'), inputmode: 'numeric', value: '0' });
  const nNote = el('p', { class: 'muted', role: 'status' });
  const nBtn = el('button', { type: 'button', text: 'Adicionar cor' });
  nBtn.addEventListener('click', async () => {
    error.textContent = '';
    nNote.textContent = '';
    const name = nName.value.trim();
    const list = [...new Set(nSizes.value.split(',').map((x) => x.trim()).filter(Boolean))];
    const problems = colorProblems([...colors.map((c) => ({ name: c.name })), { name }]);
    if (!name) { nNote.textContent = 'Escreva o nome da cor.'; return; }
    if (problems.length) { nNote.textContent = `Confira: ${problems.join(', ')}.`; return; }
    if (colors.some((c) => c.id === colorIdOf(name))) { nNote.textContent = 'Essa cor já existe neste produto.'; return; }
    if (!list.length || list.length > 12 || list.some((x) => x.length > 20)) { nNote.textContent = 'Informe os tamanhos (até 12), separados por vírgula.'; return; }
    const price = isAdmin ? parse(nPrice.value) : null;
    const stock = /^\d{1,5}$/.test(nStock.value.trim()) ? Number(nStock.value) : null;
    if (isAdmin && !(price > 0)) { nNote.textContent = 'Informe o preço.'; return; }
    if (isAdmin && stock === null) { nNote.textContent = 'Informe o estoque por tamanho (0 se ainda não tiver).'; return; }
    nBtn.disabled = true;
    try {
      const plan = planVariants(slug, [{ name, swatch: nSw.value }], list, variants.map((v) => v.sku));
      for (const [i, p] of plan.entries()) {
        nBtn.textContent = `Criando tamanho ${i + 1} de ${plan.length}…`;
        const { variant } = await call('POST', `/api/admin/products/${encodeURIComponent(productId)}/variants`, p);
        await setup(variant, price, stock);
      }
      reload();
    } catch (e) { report(e); nBtn.disabled = false; nBtn.textContent = 'Adicionar cor'; }
  });

  // Acrescentar um tamanho a uma cor que já existe.
  const sColor = el('select', { id: id('sc') }, ...colors.map((c) => el('option', { value: c.id, text: c.name })));
  const sSize = el('input', { id: id('sz'), maxlength: '20', placeholder: 'Ex: XG' });
  const sPrice = el('input', { id: id('sp'), inputmode: 'decimal', value: reais(priceOf(colors[0]?.id)), placeholder: '0,00' });
  const sStock = el('input', { id: id('sq'), inputmode: 'numeric', value: '0' });
  sColor.addEventListener('change', () => { sPrice.value = reais(priceOf(sColor.value)); });
  const sNote = el('p', { class: 'muted', role: 'status' });
  const sBtn = el('button', { type: 'button', text: 'Adicionar tamanho' });
  sBtn.addEventListener('click', async () => {
    error.textContent = '';
    sNote.textContent = '';
    const size = sSize.value.trim();
    const c = colors.find((x) => x.id === sColor.value);
    if (!c) return;
    if (!size || size.length > 20) { sNote.textContent = 'Escreva o tamanho.'; return; }
    if (variants.some((v) => v.colorId === c.id && v.size.toUpperCase() === size.toUpperCase())) { sNote.textContent = `A cor ${c.name} já tem o tamanho ${size}.`; return; }
    const price = isAdmin ? parse(sPrice.value) : null;
    const stock = /^\d{1,5}$/.test(sStock.value.trim()) ? Number(sStock.value) : null;
    if (isAdmin && !(price > 0)) { sNote.textContent = 'Informe o preço.'; return; }
    if (isAdmin && stock === null) { sNote.textContent = 'Informe o estoque (0 se ainda não tiver).'; return; }
    sBtn.disabled = true;
    try {
      const [p] = planVariants(slug, [{ colorId: c.id, name: c.name, swatch: c.swatch }], [size], variants.map((v) => v.sku));
      const { variant } = await call('POST', `/api/admin/products/${encodeURIComponent(productId)}/variants`, p);
      await setup(variant, price, stock);
      reload();
    } catch (e) { report(e); sBtn.disabled = false; }
  });

  const lbl = (input, text) => el('div', {}, el('label', { for: input.id, text }), input);
  const adminPair = (p, q) => (isAdmin ? [el('div', { class: 'pair' }, lbl(p, 'Preço unitário (R$)'), lbl(q, 'Estoque por tamanho'))]
    : [el('p', { class: 'muted', text: 'Preço e estoque são definidos por um administrador.' })]);
  return el('section', { class: 'card colors-card', 'aria-label': 'Cores do produto' },
    el('h3', { text: 'Cores do produto' }),
    el('p', { class: 'muted', text: 'A amostra é a bolinha de cor que o cliente toca na loja para trocar a cor da peça. Depois de mudar, republique o produto.' }),
    ...(existing.length ? existing : [el('p', { class: 'muted', text: 'Nenhuma cor cadastrada.' })]),
    el('h4', { text: 'Adicionar cor' }),
    el('div', { class: 'color-fields' }, lbl(nName, 'Nome da cor'), lbl(nSw, 'Amostra')),
    lbl(nSizes, 'Tamanhos desta cor (separados por vírgula)'),
    ...adminPair(nPrice, nStock),
    el('p', { class: 'muted', text: 'Depois de adicionar, envie as fotos desta cor em "Fotos" (escolha a cor na lista).' }),
    nBtn, nNote,
    ...(colors.length ? [el('h4', { text: 'Adicionar tamanho a uma cor' }),
      el('div', { class: 'color-fields' }, lbl(sColor, 'Cor'), lbl(sSize, 'Tamanho')),
      ...adminPair(sPrice, sStock), sBtn, sNote] : []));
}
