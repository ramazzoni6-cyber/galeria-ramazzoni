import { api, apiUpload } from './api.js';
import { MESSAGES, el, icon, messageFor } from './ui.js';

// Banners do topo do catálogo da loja (somente administrador). Só createElement/textContent.

const MAX_BYTES = 15 * 1024 * 1024;
export const BANNER_TYPES = ['image/png', 'image/jpeg', 'image/svg+xml'];
export const MAX_BANNERS = 10;
// Mesma regra do servidor: caminho da loja (/...) ou endereço https.
export const LINK_RE = /^(\/([^/\\\s][^\\\s]*)?|https:\/\/[^/\\\s]+[^\\\s]*)$/;

// Confere o arquivo antes de enviar. Puro, para poder testar.
export function checkBannerFile(f) {
  const type = f.type || (/\.svg$/i.test(f.name) ? 'image/svg+xml' : '');
  if (!BANNER_TYPES.includes(type)) return 'Formato não aceito. Use PNG, JPEG ou SVG.';
  if (f.size > MAX_BYTES) return 'Arquivo acima de 15 MB.';
  if (type === 'image/svg+xml' && f.size > 2 * 1024 * 1024) return 'SVG acima de 2 MB.';
  return '';
}
export function normalizeLink(raw) {
  let v = String(raw ?? '').trim();
  if (!v) return '';
  if (/^ramazzoni\.com\.br/i.test(v) || /^www\./i.test(v)) v = `https://${v}`;
  return v;
}

let seq = 0;
function field(label, tag, props = {}, ...children) {
  const id = `bn${++seq}`;
  const input = el(tag, { id, ...props }, ...children);
  return { input, nodes: [el('label', { for: id, text: label }), input] };
}
function button(text, onClick, cls) {
  const b = el('button', { type: 'button', text, ...(cls ? { class: cls } : {}) });
  b.addEventListener('click', async () => {
    b.disabled = true;
    try { await onClick(); } finally { b.disabled = false; }
  });
  return b;
}

export function bannersView(ctx) {
  const box = el('div', {});
  const call = async (method, path, body) => {
    ctx.error.textContent = '';
    const res = await api(method, path, body).catch(() => null);
    if (!res) { ctx.error.textContent = MESSAGES.upstream_unavailable; return null; }
    if (ctx.guard(res)) return null;
    if (!res.ok) { ctx.error.textContent = messageFor(res); return null; }
    return res;
  };

  function uploadCard(count) {
    const file = field('Arquivo do banner (PNG, JPEG ou SVG)', 'input', { type: 'file', accept: '.png,.jpg,.jpeg,.svg,image/png,image/jpeg,image/svg+xml' });
    const alt = field('Descrição do banner (para quem não vê a imagem)', 'input', { maxlength: '200', placeholder: 'Ex.: Coleção de inverno, moletons a partir de R$ 159' });
    const link = field('Link ao clicar (opcional)', 'input', { maxlength: '500', placeholder: 'Ex.: /?mode=3d ou https://instagram.com/…' });
    const note = el('p', { class: 'muted', role: 'status' });
    const full = count >= MAX_BANNERS;
    const send = button('Enviar banner', async () => {
      note.textContent = '';
      const f = file.input.files?.[0];
      if (!f) { note.textContent = 'Escolha o arquivo do banner.'; return; }
      const bad = checkBannerFile(f);
      if (bad) { note.textContent = bad; return; }
      const text = alt.input.value.trim();
      if (text.length < 2) { note.textContent = 'Escreva a descrição do banner.'; alt.input.focus(); return; }
      const href = normalizeLink(link.input.value);
      if (href && !LINK_RE.test(href)) { note.textContent = 'Link inválido. Use um endereço que comece com / ou https://'; link.input.focus(); return; }
      note.textContent = 'Enviando…';
      const q = new URLSearchParams({ alt: text, ...(href ? { link: href } : {}) });
      const type = f.type || 'image/svg+xml';
      const res = await apiUpload(`/api/admin/banners?${q}`, f.type ? f : new File([f], f.name, { type })).catch(() => null);
      if (!res) { note.textContent = MESSAGES.upstream_unavailable; return; }
      if (ctx.guard(res)) return;
      if (!res.ok) { note.textContent = messageFor(res); return; }
      ctx.reload();
    });
    send.prepend(icon('Enviar'));
    if (full) send.disabled = true;
    return el('div', { class: 'card form-card' },
      el('h3', { text: 'Novo banner' }),
      el('p', { class: 'muted', text: 'Aparece no topo do catálogo da loja. Tamanho sugerido: 2400 × 800 px (no mínimo 800 px de largura). Com mais de um banner, eles passam sozinhos.' }),
      ...(full ? [el('p', { class: 'muted', text: `Limite de ${MAX_BANNERS} banners. Exclua um para enviar outro.` })] : []),
      ...file.nodes, ...alt.nodes, ...link.nodes, send, note);
  }

  function bannerCard(b, i, all) {
    const img = el('img', { src: `/api/admin/banners/${b.id}/file`, alt: b.alt, class: 'banner-preview', loading: 'lazy' });
    const alt = field('Descrição', 'input', { maxlength: '200' });
    const link = field('Link ao clicar (opcional)', 'input', { maxlength: '500' });
    const active = field('Aparece na loja', 'select', {}, el('option', { value: '1', text: 'Sim' }), el('option', { value: '', text: 'Não (escondido)' }));
    alt.input.value = b.alt;
    link.input.value = b.link;
    active.input.value = b.active ? '1' : '';
    const save = (sortOrder = b.sortOrder) => {
      const href = normalizeLink(link.input.value);
      if (href && !LINK_RE.test(href)) { ctx.error.textContent = 'Link inválido. Use um endereço que comece com / ou https://'; return null; }
      return call('PUT', `/api/admin/banners/${b.id}`, { alt: alt.input.value.trim(), link: href, sortOrder, active: Boolean(active.input.value) });
    };
    const move = (dir) => async () => {
      const other = all[i + dir];
      if (!other) return;
      // Troca as posições dos dois banners e renumera para não haver empate.
      const order = all.map((x) => x.id);
      [order[i], order[i + dir]] = [order[i + dir], order[i]];
      for (const [pos, id] of order.entries()) {
        const x = all.find((y) => y.id === id);
        if (x.sortOrder === pos && x.id !== b.id) continue;
        const ok = x.id === b.id ? await save(pos) : await call('PUT', `/api/admin/banners/${x.id}`, { alt: x.alt, link: x.link, sortOrder: pos, active: x.active });
        if (!ok) return;
      }
      ctx.reload();
    };
    const type = { png: 'PNG', jpeg: 'JPEG', svg: 'SVG' }[b.sourceType] ?? b.sourceType;
    return el('div', { class: 'card banner-card' },
      img,
      el('p', { class: 'muted', text: `${i + 1}º · ${type} · ${b.width} × ${b.height} px${b.active ? '' : ' · escondido'}` }),
      ...alt.nodes, ...link.nodes, ...active.nodes,
      el('div', { class: 'actions' },
        button('Salvar', async () => { if (await save()) ctx.reload(); }),
        ...(i > 0 ? [button('Subir', move(-1), 'secondary')] : []),
        ...(i < all.length - 1 ? [button('Descer', move(1), 'secondary')] : []),
        button('Excluir banner', async () => {
          if (!window.confirm('Excluir este banner da loja? Não dá para desfazer.')) return;
          if (await call('DELETE', `/api/admin/banners/${b.id}`)) ctx.reload();
        }, 'danger')));
  }

  (async () => {
    box.replaceChildren(el('p', { class: 'muted', text: 'Carregando…' }));
    const res = await call('GET', '/api/admin/banners');
    if (!res) { box.replaceChildren(); return; }
    const list = res.data?.banners ?? [];
    box.replaceChildren(uploadCard(list.length),
      ...(list.length ? list.map((b, i) => bannerCard(b, i, list)) : [el('p', { class: 'muted', text: 'Nenhum banner ainda. O catálogo abre sem banner.' })]));
  })();
  return [el('p', { class: 'muted', text: 'Imagens grandes no topo do catálogo, para promoções e coleções. A loja mostra só os que estão marcados para aparecer, na ordem desta lista.' }), box];
}
