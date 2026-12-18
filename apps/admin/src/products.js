import { api, apiUpload } from './api.js';
import { brl, parseMoney } from './format.js';
import { MESSAGES, el, messageFor } from './ui.js';
import { MAX_FILE_BYTES } from './media.js';
import { labelNodes } from './help.js';

// Cadastro de produtos: um cartão (foto, nome, descrição, preço, estoque) e o catálogo ao lado.
// O produto nasce como rascunho; publicar continua sendo feito na tela do produto.

const ALLOWED = ['image/jpeg', 'image/png', 'image/webp'];
const STATUS = { draft: 'Rascunho', published: 'Publicado', archived: 'Arquivado' };

export const slugify = (text) => String(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

// Ícones desenhados por elementos SVG (sem innerHTML).
const ICONS = {
  box: ['M21 8l-9-5-9 5v8l9 5 9-5V8z', 'M3 8l9 5 9-5', 'M12 13v8'],
  upload: ['M12 16V4', 'M7 9l5-5 5 5', 'M4 16v4h16v-4'],
};
function icon(name, cls = 'icon') {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.7', 'aria-hidden': 'true', class: cls })) svg.setAttribute(k, v);
  for (const d of ICONS[name]) {
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

function field(id, label, { tag = 'input', required = true, ...attrs } = {}) {
  const input = el(tag, { id, name: id, ...attrs, ...(required ? { 'aria-required': 'true' } : {}) });
  const star = required ? [el('span', { class: 'req', 'aria-hidden': 'true', text: ' *' })] : [];
  return { input, node: el('div', {}, ...labelNodes(id, label, ...star), input) };
}

function dropzone(onError) {
  const input = el('input', { id: 'new-photo', type: 'file', accept: ALLOWED.join(','), class: 'drop-input' });
  const preview = el('img', { class: 'drop-preview', alt: 'Prévia da foto escolhida' });
  const hint = el('span', { class: 'drop-hint' }, icon('upload', 'icon big'),
    el('span', { text: 'Clique ou arraste uma imagem aqui' }), el('small', { text: 'PNG, JPG ou WebP até 15 MB' }));
  const zone = el('label', { class: 'drop', for: 'new-photo' }, hint, preview);
  let file = null;
  const api_ = { onChange: null };
  const set = (f) => {
    onError('');
    if (f && (!ALLOWED.includes(f.type) || f.size > MAX_FILE_BYTES)) { onError(!ALLOWED.includes(f.type) ? MESSAGES.unsupported_image_type : MESSAGES.payload_too_large); f = null; }
    file = f ?? null;
    preview.hidden = !file;
    hint.hidden = Boolean(file);
    if (!file) { preview.removeAttribute('src'); api_.onChange?.(); return; }
    const reader = new FileReader(); // data: é permitido pela CSP do painel
    reader.onload = () => { preview.src = reader.result; api_.onChange?.(); };
    reader.readAsDataURL(file);
  };
  set(null);
  input.addEventListener('change', () => set(input.files[0]));
  for (const type of ['dragover', 'dragleave', 'drop']) {
    zone.addEventListener(type, (ev) => {
      ev.preventDefault();
      zone.classList.toggle('over', type === 'dragover');
      if (type === 'drop') set(ev.dataTransfer.files[0]);
    });
  }
  return { node: el('div', {}, el('span', { class: 'label', text: 'Foto do produto' }, el('span', { class: 'req', 'aria-hidden': 'true', text: ' *' })), input, zone), get file() { return file; }, get src() { return file ? preview.getAttribute('src') : null; }, set onChange(fn) { api_.onChange = fn; } };
}

// Cria o produto em etapas. Se uma etapa falhar depois de o produto existir, devolve onde parou.
async function createProduct(data, isAdmin) {
  const call = async (method, path, body) => {
    const res = await api(method, path, body).catch(() => null);
    if (!res?.ok) throw Object.assign(new Error('api'), { res });
    return res.data;
  };
  const base = slugify(data.name).slice(0, 70) || 'peca';
  let product;
  for (let n = 1; !product; n += 1) {
    const slug = n === 1 ? base : `${base}-${n}`;
    try {
      ({ product } = await call('POST', '/api/admin/products', { slug, name: data.name }));
      product.slug = slug;
    } catch (e) {
      if (e.res?.status !== 409 || n >= 20) throw e;
    }
  }
  const at = `/api/admin/products/${encodeURIComponent(product.id)}`;
  let step = 'a descrição';
  try {
    await call('PATCH', `${at}/revision`, { description: data.description });
    const colorId = slugify(data.color).slice(0, 40) || 'unica';
    for (const size of data.sizes) {
      step = `o tamanho ${size}`;
      const sku = `${product.slug.slice(0, 40)}-${colorId.slice(0, 14)}-${slugify(size) || 'u'}`.slice(0, 64).toUpperCase();
      const { variant } = await call('POST', `${at}/variants`, { sku, colorId, colorName: data.color, size });
      if (!isAdmin) continue;
      const v = `/api/admin/variants/${encodeURIComponent(variant.id)}`;
      step = `o preço do tamanho ${size}`;
      await call('PUT', `${v}/price`, { priceCents: data.priceCents });
      step = `o estoque do tamanho ${size}`;
      if (data.stock > 0) await call('POST', `${v}/stock`, { delta: data.stock, reason: 'Estoque inicial do cadastro' });
      await call('PUT', `${v}/availability`, { availability: data.stock > 0 ? 'in_stock' : 'out_of_stock' });
    }
    const m = data.measures ?? {};
    if (isAdmin && m.weightG) {
      step = 'as medidas';
      await call('PUT', `${at}/shipping`, { weightG: Number(m.weightG), lengthCm: Number(m.lengthCm), widthCm: Number(m.widthCm), heightCm: Number(m.heightCm) });
    }
    step = 'a foto';
    const qs = new URLSearchParams({ colorId, role: 'exposicao', alt: `${data.name} — ${data.color}`.slice(0, 300) });
    const res = await apiUpload(`${at}/images?${qs}`, data.file).catch(() => null);
    if (!res?.ok) throw Object.assign(new Error('api'), { res });
  } catch (e) {
    return { id: product.id, failed: `O produto foi criado como rascunho, mas faltou salvar ${step}: ${e.res ? messageFor(e.res) : MESSAGES.upstream_unavailable} Complete abaixo.` };
  }
  return { id: product.id };
}

export function productsView({ isAdmin, guard, error, open, reload }) {
  const fail = (text) => { error.textContent = text; };

  // ---- formulário em etapas ----
  // Etapas só na tela: o produto é criado de uma vez no fim, como antes (rascunho).
  const photo = dropzone(fail);
  const name = field('new-name', 'Nome do produto', { maxlength: '160', placeholder: 'Ex: Moletom Gola' });
  const description = field('new-desc', 'Descrição do produto', { tag: 'textarea', maxlength: '5000', rows: '4', placeholder: 'Descreva o tecido, o caimento, os detalhes…' });
  const color = field('new-color', 'Cor', { maxlength: '60', placeholder: 'Ex: Preto' });
  const sizes = field('new-sizes', 'Tamanhos (separados por vírgula)', { maxlength: '100', placeholder: 'P, M, G, GG' });
  const price = field('new-price', 'Preço unitário (R$)', { inputmode: 'decimal', placeholder: '0,00' });
  const stock = field('new-stock', 'Estoque por tamanho', { inputmode: 'numeric', placeholder: '0' });
  const measures = [['weightG', 'Peso (gramas)', '600'], ['lengthCm', 'Comprimento (cm)', '30'], ['widthCm', 'Largura (cm)', '25'], ['heightCm', 'Altura (cm)', '10']]
    .map(([key, label, ph]) => [key, field(`new-${key}`, label, { inputmode: 'numeric', placeholder: `Ex: ${ph}`, required: false })]);

  const read = () => ({
    file: photo.file,
    name: name.input.value.trim(),
    description: description.input.value.trim(),
    color: color.input.value.trim(),
    sizes: [...new Set(sizes.input.value.split(',').map((x) => x.trim()).filter(Boolean))],
    priceCents: parseMoney(price.input.value),
    stock: /^\d{1,5}$/.test(stock.input.value.trim()) ? Number(stock.input.value) : null,
    measures: Object.fromEntries(measures.map(([k, f]) => [k, f.input.value.trim()])),
  });
  const measuresOk = (m) => {
    const vals = Object.values(m);
    if (vals.every((v) => v === '')) return true; // pode preencher depois, na tela do produto
    return /^\d{1,5}$/.test(m.weightG) && Number(m.weightG) >= 1 && Number(m.weightG) <= 30000
      && ['lengthCm', 'widthCm', 'heightCm'].every((k) => /^\d{1,3}$/.test(m[k]) && Number(m[k]) >= 1 && Number(m[k]) <= 100);
  };
  const steps = [
    { title: 'Dados', help: 'Como o cliente vai ver o produto na galeria.', nodes: [name.node, description.node, color.node],
      missing: (d) => [!d.name && 'nome', !d.description && 'descrição', !d.color && 'cor'] },
    { title: 'Foto', help: 'A foto principal da cor. Depois de cadastrar, aprove a foto na tela do produto.', nodes: [photo.node],
      missing: (d) => [!d.file && 'foto'] },
    { title: isAdmin ? 'Preço e estoque' : 'Tamanhos', help: isAdmin ? 'Um preço e um estoque iguais para cada tamanho. Dá para ajustar por tamanho depois.' : 'Preço e estoque são definidos por um administrador.',
      nodes: [sizes.node, ...(isAdmin ? [el('div', { class: 'pair' }, price.node, stock.node)] : [])],
      missing: (d) => [(!d.sizes.length || d.sizes.length > 12 || d.sizes.some((x) => x.length > 20)) && 'tamanhos (até 12, separados por vírgula)',
        isAdmin && !(d.priceCents > 0) && 'preço', isAdmin && d.stock === null && 'estoque'] },
    ...(isAdmin ? [{ title: 'Medidas', help: 'Peso e medidas da peça já embalada, em números inteiros. Usados para calcular o frete dos Correios. Se não souber agora, deixe em branco.',
      nodes: [el('div', { class: 'pair' }, ...measures.map(([, f]) => f.node))],
      missing: (d) => [!measuresOk(d.measures) && 'medidas (peso de 1 a 30000 g; lados de 1 a 100 cm; os quatro campos)'] }] : []),
  ];

  let at = 0;
  let reached = 0;
  const stepNav = el('ol', { class: 'steps', 'aria-label': 'Etapas do cadastro' });
  const stepHead = el('div', { class: 'step-head' });
  const stepBody = el('div', { class: 'step-body' });
  const back = el('button', { type: 'button', class: 'secondary', text: 'Voltar' });
  const submit = el('button', { type: 'submit', class: 'wide-button' }, icon('box'), el('span', { text: 'Continuar' }));
  const pv = { img: el('img', { class: 'pv-photo', alt: '' }), none: el('span', { class: 'pv-photo pv-empty', text: 'Foto do produto' }),
    name: el('strong', { class: 'pv-name' }), facts: el('span', { class: 'pv-facts' }) };
  const previewBox = el('aside', { class: 'pv', 'aria-label': 'Prévia na loja' }, el('span', { class: 'pv-label', text: 'Prévia na loja' }), pv.img, pv.none, pv.name, pv.facts);
  const updatePreview = () => {
    const d = read();
    pv.name.textContent = d.name || 'Nome do produto';
    pv.facts.textContent = [d.color, d.sizes.join(', '), isAdmin && d.priceCents > 0 ? brl(d.priceCents) : ''].filter(Boolean).join(' · ') || 'Cor · tamanhos · preço';
    const src = photo.src;
    pv.img.hidden = !src; pv.none.hidden = Boolean(src);
    if (src) pv.img.src = src;
  };

  function show(i) {
    at = i; reached = Math.max(reached, i);
    const st = steps[i];
    stepNav.replaceChildren(...steps.map((x, n) => {
      const b = el('button', { type: 'button', class: `step${n === i ? ' current' : ''}${n < reached || (n < i) ? ' done' : ''}`, ...(n === i ? { 'aria-current': 'step' } : {}) },
        el('span', { class: 'step-n', text: n < i ? '✓' : String(n + 1) }), el('span', { text: x.title }));
      b.disabled = n > reached;
      b.addEventListener('click', () => show(n));
      return el('li', {}, b);
    }));
    stepHead.replaceChildren(el('p', { class: 'eyebrow', text: `Etapa ${i + 1} de ${steps.length}` }), el('h3', { text: st.title }), el('p', { class: 'muted', text: st.help }));
    stepBody.replaceChildren(...st.nodes);
    back.hidden = i === 0;
    submit.lastChild.textContent = i === steps.length - 1 ? 'Cadastrar produto' : 'Continuar';
    updatePreview();
  }

  const form = el('form', { novalidate: '', class: 'product-card wizard' },
    el('div', { class: 'product-card-head' }, el('span', { class: 'head-icon' }, icon('box')),
      el('div', {}, el('h3', { text: 'Novo produto' }), el('p', { class: 'muted', text: 'Cadastro em etapas. A peça é salva como rascunho.' }))),
    stepNav, stepHead, stepBody, previewBox,
    el('div', { class: 'wizard-actions' }, back, submit));
  form.addEventListener('input', updatePreview);
  photo.onChange = updatePreview;
  back.addEventListener('click', () => show(Math.max(0, at - 1)));

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    error.textContent = '';
    const data = read();
    const missing = steps[at].missing(data).filter(Boolean);
    if (missing.length) { fail(`Preencha: ${missing.join(', ')}.`); error.scrollIntoView({ block: 'center' }); return; }
    if (at < steps.length - 1) { show(at + 1); return; }
    submit.disabled = true;
    submit.lastChild.textContent = 'Cadastrando…';
    try {
      const done = await createProduct(data, isAdmin);
      open(done.id, done.failed ?? '');
    } catch (e) {
      if (e.res && guard(e.res)) return;
      fail(e.res ? messageFor(e.res) : MESSAGES.upstream_unavailable);
      error.scrollIntoView({ block: 'center' });
      submit.disabled = false;
      submit.lastChild.textContent = 'Cadastrar produto';
    }
  });
  show(0);

  // ---- catálogo ----
  const count = el('p', { class: 'muted', role: 'status', text: 'Carregando produtos… (a primeira vez pode levar até 1 minuto)' });
  const grid = el('div', { class: 'catalog' });
  const retry = el('button', { type: 'button', class: 'secondary', text: 'Tentar de novo' });
  retry.hidden = true;
  retry.addEventListener('click', reload);

  (async () => {
    const res = await api('GET', '/api/admin/products').catch(() => null);
    if (res && guard(res)) return;
    if (!res?.ok) { count.textContent = ''; fail(res ? messageFor(res) : MESSAGES.upstream_unavailable); retry.hidden = false; return; }
    const { products } = res.data;
    count.textContent = `${products.length} produto(s) cadastrado(s)`;
    if (!products.length) {
      grid.append(el('div', { class: 'empty' }, icon('box', 'icon huge'),
        el('strong', { text: 'Nenhum produto cadastrado' }),
        el('p', { class: 'muted', text: 'As peças que aparecem na loja são uma vitrine de demonstração. Cadastre aqui usando o formulário.' })));
    }
    for (const p of products) {
      const button = el('button', { type: 'button', class: 'secondary', text: 'Abrir' });
      button.addEventListener('click', () => open(p.id));
      const thumb = p.imageId
        ? el('img', { class: 'catalog-photo', alt: '', loading: 'lazy', src: `/api/admin/images/${encodeURIComponent(p.imageId)}/file?v=thumb` })
        : el('span', { class: 'catalog-photo' }, icon('box', 'icon big'));
      const facts = [p.priceCents == null ? 'Sem preço' : brl(p.priceCents), p.stock == null ? '' : `Estoque: ${p.stock}`, STATUS[p.status] ?? p.status];
      grid.append(el('article', { class: 'catalog-item' }, thumb,
        el('div', {}, el('strong', { text: p.name ?? '(sem nome)' }),
          el('p', { class: 'muted', text: facts.filter(Boolean).join(' · ') })),
        button));
    }
  })();

  return el('div', { class: 'product-page' }, form,
    el('section', { 'aria-label': 'Catálogo de produtos' }, el('h3', { text: 'Catálogo de produtos' }), count, retry, grid));
}
