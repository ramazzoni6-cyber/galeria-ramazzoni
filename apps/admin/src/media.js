import { labelNodes } from './help.js';
import { api, apiUpload } from './api.js';
import { MESSAGES, el, messageFor } from './ui.js';

// Fotos do produto (Fase 5). A imagem chega ao navegador SEMPRE pelo BFF (miniatura/prévia privadas);
// nenhuma URL do Storage é exposta. Aprovar/despublicar só aparece para administrador (o servidor e o
// banco decidem de fato).

const ROLES = [
  ['exposicao', 'Exposição (quadro 3D)'], ['modelo-frente', 'Modelo — frente'], ['lifestyle', 'Lifestyle'],
  ['costas', 'Costas'], ['angulo-45', 'Ângulo 45°'], ['macro-tecido', 'Macro do tecido'],
  ['detalhe-gola', 'Detalhe — gola'], ['detalhe-aberto', 'Detalhe — aberto'],
];
export const MAX_FILE_BYTES = 15 * 1024 * 1024;
const ALLOWED = ['image/jpeg', 'image/png', 'image/webp'];

export function mediaSection({ productId, colors, isAdmin, guard, error }) {
  const wrap = el('div', { class: 'card' }, el('h3', { text: 'Fotos' }));
  const grid = el('div', { class: 'photos' });
  const note = el('p', { class: 'muted' });
  let images = [];

  const fail = (res) => { if (!guard(res)) error.textContent = messageFor(res); };

  async function load() {
    const res = await api('GET', `/api/admin/products/${encodeURIComponent(productId)}/images`).catch(() => null);
    if (!res) { error.textContent = MESSAGES.upstream_unavailable; return; }
    if (!res.ok) { fail(res); return; }
    images = res.data.images;
    render();
  }

  function render() {
    grid.replaceChildren();
    if (!images.length) grid.append(el('p', { class: 'muted', text: 'Nenhuma foto enviada.' }));
    images.forEach((img, i) => grid.append(card(img, i)));
  }

  async function move(i, d) {
    const next = [...images];
    const j = i + d;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j], next[i]];
    const res = await api('PUT', `/api/admin/products/${encodeURIComponent(productId)}/images/order`, { ids: next.map((x) => x.id) });
    if (!res.ok) { fail(res); return; }
    load();
  }

  function card(img, i) {
    const pic = el('img', {
      class: 'thumb', alt: img.alt, width: '120', height: '160', loading: 'lazy',
      src: `/api/admin/images/${encodeURIComponent(img.id)}/file?v=thumb`,
    });
    const status = el('span', { class: img.published ? 'badge ok' : 'badge', text: img.published ? 'Publicada' : 'Não publicada' });
    const up = el('button', { type: 'button', class: 'secondary', text: '↑', 'aria-label': 'Mover para cima' });
    const down = el('button', { type: 'button', class: 'secondary', text: '↓', 'aria-label': 'Mover para baixo' });
    up.addEventListener('click', () => move(i, -1));
    down.addEventListener('click', () => move(i, 1));
    up.disabled = i === 0;
    down.disabled = i === images.length - 1;

    const altIn = el('input', { id: `alt-${img.id}`, maxlength: '300', value: img.alt });
    const save = el('button', { type: 'button', text: 'Salvar texto' });
    save.addEventListener('click', async () => {
      error.textContent = '';
      const res = await api('PATCH', `/api/admin/images/${encodeURIComponent(img.id)}`, { alt: altIn.value.trim() });
      if (!res.ok) { fail(res); return; }
      note.textContent = res.data.image.approved ? '' : 'Texto salvo. A aprovação foi retirada; um administrador precisa aprovar de novo.';
      load();
    });

    const actions = el('div', { class: 'row' }, up, down);
    if (isAdmin) {
      const b = el('button', { type: 'button', text: img.published ? 'Despublicar' : 'Aprovar e publicar' });
      b.addEventListener('click', async () => {
        error.textContent = '';
        b.disabled = true;
        const res = await api('POST', `/api/admin/images/${encodeURIComponent(img.id)}/${img.published ? 'unapprove' : 'approve'}`, {}).catch(() => null);
        b.disabled = false;
        if (!res) { error.textContent = MESSAGES.upstream_unavailable; return; }
        if (!res.ok) { fail(res); return; }
        load();
      });
      actions.append(b);
    }
    return el('div', { class: 'photo' }, pic,
      el('div', { class: 'photo-body' },
        el('p', { class: 'muted', text: `${img.colorId} · ${img.role} · ${img.width}×${img.height}` }), status,
        ...labelNodes(`alt-${img.id}`, 'Texto alternativo'), altIn, save, actions));
  }

  // ---- envio ----
  const file = el('input', { id: 'photo-file', type: 'file', accept: ALLOWED.join(',') });
  const colorSel = el('select', { id: 'photo-color' }, ...colors.map((c) => el('option', { value: c, text: c })));
  const roleSel = el('select', { id: 'photo-role' }, ...ROLES.map(([v, l]) => el('option', { value: v, text: l })));
  const alt = el('input', { id: 'photo-alt', maxlength: '300', placeholder: 'Descreva a foto (acessibilidade)' });
  const send = el('button', { type: 'submit', text: 'Enviar foto' });
  const form = el('form', { novalidate: '' },
    el('label', { for: 'photo-file', text: 'Arquivo (JPEG, PNG ou WebP, até 15 MB)' }), file,
    el('label', { for: 'photo-color', text: 'Cor' }), colorSel,
    ...labelNodes('photo-role', 'Finalidade'), roleSel,
    ...labelNodes('photo-alt', 'Texto alternativo'), alt, send);
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    error.textContent = ''; note.textContent = '';
    const f = file.files[0];
    if (!f) { error.textContent = 'Escolha um arquivo.'; return; }
    if (!ALLOWED.includes(f.type)) { error.textContent = 'Formato não aceito. Use JPEG, PNG ou WebP.'; return; }
    if (f.size > MAX_FILE_BYTES) { error.textContent = 'Arquivo acima de 15 MB.'; return; }
    if (!alt.value.trim()) { error.textContent = 'Informe o texto alternativo.'; return; }
    send.disabled = true;
    const qs = new URLSearchParams({ colorId: colorSel.value, role: roleSel.value, alt: alt.value.trim() });
    const res = await apiUpload(`/api/admin/products/${encodeURIComponent(productId)}/images?${qs}`, f).catch(() => null);
    send.disabled = false;
    if (!res) { error.textContent = MESSAGES.upstream_unavailable; return; }
    if (!res.ok) { fail(res); return; }
    file.value = ''; alt.value = '';
    note.textContent = res.data.aspectWarning ? 'Foto enviada. Atenção: a proporção não é 3:4 (nada foi cortado).' : 'Foto enviada.';
    load();
  });

  if (!colors.length) {
    wrap.append(el('p', { class: 'muted', text: 'Crie ao menos um tamanho e cor antes de enviar fotos.' }));
  } else {
    wrap.append(form);
  }
  wrap.append(note, grid);
  load();
  return wrap;
}
