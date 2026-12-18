import { apiUpload } from './api.js';
import { labelNodes } from './help.js';
import { MESSAGES, el, icon, messageFor } from './ui.js';

// Escolher várias fotos de uma vez (cadastro e tela do produto) e enviar uma a uma, na ordem da lista.

export const ROLES = [
  ['exposicao', 'Principal (catálogo e quadro 3D)'], ['modelo-frente', 'Modelo — frente'], ['lifestyle', 'Lifestyle'],
  ['costas', 'Costas'], ['angulo-45', 'Ângulo 45°'], ['macro-tecido', 'Macro do tecido'],
  ['detalhe-gola', 'Detalhe — gola'], ['detalhe-aberto', 'Detalhe — aberto'],
];
const ALT = { exposicao: 'frente', 'modelo-frente': 'modelo vestindo, de frente', lifestyle: 'modelo em ambiente', costas: 'costas', 'angulo-45': 'em ângulo', 'macro-tecido': 'detalhe do tecido', 'detalhe-gola': 'detalhe da gola', 'detalhe-aberto': 'aberto' };
const MAX_FILE_BYTES = 15 * 1024 * 1024;
export const MAX_BATCH = 20;
const ALLOWED = ['image/jpeg', 'image/png', 'image/webp'];

// Separa os arquivos que podem ir dos que não podem, com o motivo. Puro, para poder testar.
export function sortFiles(files, already = 0) {
  const good = [];
  const bad = [];
  for (const f of files) {
    if (!ALLOWED.includes(f.type)) bad.push(`${f.name}: formato não aceito (use JPG, PNG ou WebP)`);
    else if (f.size > MAX_FILE_BYTES) bad.push(`${f.name}: acima de 15 MB`);
    else if (already + good.length >= MAX_BATCH) bad.push(`${f.name}: só ${MAX_BATCH} fotos por vez`);
    else good.push(f);
  }
  return { good, bad };
}
const altFor = (what, role) => [what, ALT[role]].filter(Boolean).join(', ').slice(0, 300);

// Miniatura pequena em <canvas>: não pesa na memória e não depende de endereço de arquivo.
async function drawThumb(canvas, file) {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 320 / Math.max(bmp.width, bmp.height));
  canvas.width = Math.max(1, Math.round(bmp.width * scale));
  canvas.height = Math.max(1, Math.round(bmp.height * scale));
  canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
}

// subject(): "Moletom — Preto" para sugerir a descrição; hasMain(): a cor já tem foto principal?
export function photoPicker({ id, onError, subject, hasMain = () => false, onChange = () => {} }) {
  let items = [];
  let seq = 0;
  const input = el('input', { id, type: 'file', multiple: '', accept: ALLOWED.join(','), class: 'drop-input' });
  const zone = el('label', { class: 'drop', for: id }, el('span', { class: 'drop-hint' }, icon('Enviar', 'icon big'),
    el('span', { text: 'Clique ou arraste uma ou várias fotos' }), el('small', { text: `JPG, PNG ou WebP até 15 MB cada, ${MAX_BATCH} por vez` })));
  const list = el('ul', { class: 'picks' });
  const count = el('p', { class: 'muted', role: 'status' });

  const changed = () => {
    count.textContent = items.length ? `${items.length} ${items.length === 1 ? 'foto escolhida' : 'fotos escolhidas'}.` : '';
    onChange();
  };
  const drop = (it) => { items = items.filter((x) => x !== it); it.node.remove(); changed(); };
  const suggest = (it) => { if (!it.edited) it.alt.value = altFor(subject(), it.role.value); };

  function add(file) {
    const key = `${id}-${++seq}`;
    const main = !hasMain() && !items.some((x) => x.role.value === 'exposicao');
    const canvas = el('canvas', { class: 'pick-thumb', 'aria-hidden': 'true' });
    const role = el('select', { id: `${key}-r` }, el('option', { value: '', text: '— escolha —' }), ...ROLES.map(([v, l]) => el('option', { value: v, text: l })));
    role.value = main ? 'exposicao' : '';
    const alt = el('input', { id: `${key}-a`, maxlength: '300' });
    const state = el('p', { class: 'pick-state', role: 'status' });
    const remove = el('button', { type: 'button', class: 'secondary', text: 'Tirar', 'aria-label': `Tirar ${file.name}` });
    const node = el('li', {}, canvas, el('div', { class: 'pick-body' },
      el('div', { class: 'pick-top' }, el('span', { class: 'muted', text: file.name }), remove),
      ...labelNodes(role.id, 'Finalidade'), role, ...labelNodes(alt.id, 'Texto alternativo'), alt, state));
    const it = { file, role, alt, state, node, canvas, edited: false };
    alt.addEventListener('input', () => { it.edited = alt.value.trim() !== ''; });
    role.addEventListener('change', () => { suggest(it); state.textContent = ''; });
    remove.addEventListener('click', () => drop(it));
    suggest(it);
    items.push(it);
    list.append(node);
    drawThumb(canvas, file).then(onChange, () => { state.textContent = MESSAGES.invalid_image; });
  }
  function take(files) {
    const { good, bad } = sortFiles([...files], items.length);
    onError(bad.length ? `Não entraram: ${bad.join('; ')}.` : '');
    good.forEach(add);
    changed();
  }
  input.addEventListener('change', () => { take(input.files); input.value = ''; });
  for (const type of ['dragover', 'dragleave', 'drop']) {
    zone.addEventListener(type, (ev) => {
      ev.preventDefault();
      zone.classList.toggle('over', type === 'dragover');
      if (type === 'drop') take(ev.dataTransfer.files);
    });
  }

  return {
    nodes: [input, zone, count, list],
    get size() { return items.length; },
    get cover() { const it = items.find((x) => x.role.value === 'exposicao') ?? items[0]; return it?.canvas.width && it.canvas.height ? it.canvas : null; },
    refresh: () => items.forEach(suggest),
    // Texto do que falta em alguma foto, ou '' se está tudo pronto.
    problem() {
      if (!items.length) return 'Escolha ao menos uma foto.';
      const no = items.findIndex((x) => !x.role.value);
      if (no >= 0) return `Escolha a finalidade da foto ${no + 1} (${items[no].file.name}).`;
      const na = items.findIndex((x) => !x.alt.value.trim());
      return na >= 0 ? `Escreva o texto alternativo da foto ${na + 1} (${items[na].file.name}).` : '';
    },
    // Envia em sequência (a ordem da lista vira a ordem na loja). As que falham ficam na lista.
    async send(productPath, colorId, onProgress = () => {}) {
      const total = items.length;
      let sent = 0;
      let warned = 0;
      let last = null;
      for (const it of [...items]) {
        onProgress(sent + 1, total);
        it.state.textContent = 'Enviando…';
        const qs = new URLSearchParams({ colorId, role: it.role.value, alt: it.alt.value.trim() });
        const res = await apiUpload(`${productPath}/images?${qs}`, it.file).catch(() => null);
        if (res?.ok) {
          sent += 1;
          if (res.data?.aspectWarning) warned += 1;
          drop(it);
          continue;
        }
        last = res;
        it.state.textContent = res ? messageFor(res) : MESSAGES.upstream_unavailable;
        if (!res || [401, 403, 429].includes(res.status)) break; // as próximas falhariam igual
      }
      return { sent, total, warned, failed: items.length, res: last, error: items.length ? (last ? messageFor(last) : MESSAGES.upstream_unavailable) : '' };
    },
  };
}
