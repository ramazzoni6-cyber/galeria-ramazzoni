import { labelNodes } from './help.js';
import { api } from './api.js';
import { ROLES, photoPicker } from './photos.js';
import { MESSAGES, el, messageFor } from './ui.js';

// Fotos do produto (Fase 5). A imagem chega ao navegador SEMPRE pelo BFF (miniatura/prévia privadas);
// nenhuma URL do Storage é exposta. Aprovar/despublicar só aparece para administrador (o servidor e o
// banco decidem de fato).

const roleName = (role) => ROLES.find(([v]) => v === role)?.[1] ?? role;

// colors: [{ id, name }]
export function mediaSection({ productId, productName, colors, isAdmin, guard, error }) {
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
    const waiting = images.filter((x) => !x.published).length;
    approveAll.hidden = !isAdmin || waiting < 2;
    approveAll.textContent = `Aprovar e publicar as ${waiting} fotos novas`;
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

    const problem = el('p', { class: 'error', role: 'alert' });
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
      const del = el('button', { type: 'button', class: 'secondary danger', text: 'Excluir foto' });
      del.addEventListener('click', async () => {
        if (!window.confirm(`Excluir esta foto (${img.alt})?${img.published ? ' Ela também sai da loja.' : ''} Não dá para desfazer.`)) return;
        error.textContent = ''; note.textContent = ''; problem.textContent = '';
        del.disabled = true;
        const res = await api('DELETE', `/api/admin/images/${encodeURIComponent(img.id)}`).catch(() => null);
        del.disabled = false;
        if (!res?.ok) {
          if (!res || !guard(res)) problem.textContent = res ? messageFor(res) : MESSAGES.upstream_unavailable;
          return;
        }
        note.textContent = 'Foto excluída.';
        load();
      });
      actions.append(b, del);
    }
    return el('div', { class: 'photo' }, pic,
      el('div', { class: 'photo-body' },
        el('p', { class: 'muted', text: `${colors.find((c) => c.id === img.colorId)?.name ?? img.colorId} · ${roleName(img.role)} · ${img.width}×${img.height}` }), status,
        ...labelNodes(`alt-${img.id}`, 'Texto alternativo'), altIn, save, actions, problem));
  }

  // ---- aprovar todas ----
  const approveAll = el('button', { type: 'button', text: '', hidden: '' });
  approveAll.addEventListener('click', async () => {
    error.textContent = '';
    const todo = images.filter((x) => !x.published);
    approveAll.disabled = true;
    let done = 0;
    let bad = null;
    for (const img of todo) {
      note.textContent = `Publicando foto ${done + 1} de ${todo.length}…`;
      const res = await api('POST', `/api/admin/images/${encodeURIComponent(img.id)}/approve`, {}).catch(() => null);
      if (!res?.ok) { bad = { res }; break; }
      done += 1;
    }
    approveAll.disabled = false;
    note.textContent = `${done} de ${todo.length} fotos publicadas.`;
    if (bad) { if (bad.res) fail(bad.res); else error.textContent = MESSAGES.upstream_unavailable; }
    load();
  });

  // ---- envio ----
  const colorSel = el('select', { id: 'photo-color' }, ...colors.map((c) => el('option', { value: c.id, text: c.name })));
  const send = el('button', { type: 'submit', text: 'Enviar fotos', hidden: '' });
  const warn = el('p', { class: 'error', role: 'alert' });
  const picker = photoPicker({
    id: 'photo-file',
    onError: (text) => { warn.textContent = text; },
    subject: () => [productName, colorSel.selectedOptions[0]?.textContent].filter(Boolean).join(' — '),
    hasMain: () => images.some((x) => x.colorId === colorSel.value && x.role === 'exposicao'),
    onChange: () => { send.hidden = !picker.size; send.textContent = picker.size > 1 ? `Enviar ${picker.size} fotos` : 'Enviar foto'; },
  });
  colorSel.addEventListener('change', picker.refresh);
  const form = el('form', { novalidate: '' },
    el('label', { for: 'photo-color', text: 'Cor das fotos' }), colorSel, ...picker.nodes, warn, send);
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    note.textContent = '';
    warn.textContent = picker.problem();
    if (warn.textContent) return;
    send.disabled = true;
    const r = await picker.send(`/api/admin/products/${encodeURIComponent(productId)}`, colorSel.value, (n, total) => { note.textContent = `Enviando foto ${n} de ${total}…`; });
    send.disabled = false;
    if (r.res && guard(r.res)) return;
    note.textContent = [`${r.sent} de ${r.total} ${r.total === 1 ? 'foto enviada' : 'fotos enviadas'}.`,
      r.sent && isAdmin ? 'Aprove abaixo para aparecer na loja.' : '', r.warned ? `Atenção: ${r.warned} fora da proporção 3:4 (nada foi cortado).` : ''].filter(Boolean).join(' ');
    if (r.failed) warn.textContent = `Faltou enviar ${r.failed}: ${r.error} Clique em enviar para tentar de novo.`;
    if (r.sent) load();
  });

  if (!colors.length) {
    wrap.append(el('p', { class: 'muted', text: 'Crie ao menos um tamanho e cor antes de enviar fotos.' }));
  } else {
    wrap.append(form);
  }
  wrap.append(note, el('div', { class: 'row' }, approveAll), grid);
  load();
  return wrap;
}
