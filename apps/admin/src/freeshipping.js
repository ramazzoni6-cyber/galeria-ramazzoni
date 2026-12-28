import { brl, parseMoney } from './format.js';
import { el } from './ui.js';

// Frete grátis configurado à mão: estados (com atalhos por região), valor mínimo e formas de envio.
// Quem aplica de verdade é o banco, na hora do pedido; a tela só guarda a regra. Só createElement/textContent.

export const REGIONS = {
  Sudeste: ['SP', 'RJ', 'MG', 'ES'],
  Sul: ['PR', 'SC', 'RS'],
  'Centro-Oeste': ['DF', 'GO', 'MT', 'MS'],
  Nordeste: ['BA', 'SE', 'AL', 'PE', 'PB', 'RN', 'CE', 'PI', 'MA'],
  Norte: ['AM', 'PA', 'AC', 'RO', 'RR', 'AP', 'TO'],
};
export const ALL_UFS = Object.values(REGIONS).flat();

// Frase curta da regra, para a tela e o resumo. Pura, para testar.
export function describeFree({ enabled, minCents, ufs }, methodNames = []) {
  if (!enabled) return 'Desligado: todo pedido paga o frete normal.';
  const set = new Set(ufs);
  const whole = Object.entries(REGIONS).filter(([, list]) => list.every((u) => set.has(u)));
  const covered = new Set(whole.flatMap(([, list]) => list));
  const where = set.size === ALL_UFS.length ? 'todo o Brasil'
    : [...whole.map(([name]) => name), ...ufs.filter((u) => !covered.has(u))].join(', ');
  const from = minCents > 0 ? `compras a partir de ${brl(minCents)}` : 'qualquer compra';
  const how = methodNames.length ? ` (${methodNames.join(', ')})` : '';
  return `Frete grátis${how} para ${where}, em ${from}.`;
}

export function freeShippingCard({ free, methods, save }) {
  const state = { enabled: Boolean(free?.enabled), ufs: new Set(free?.ufs ?? []), methodIds: new Set(free?.methodIds ?? []) };
  const eligible = methods.filter((m) => m.kind !== 'pickup');
  const summary = el('p', { class: 'free-summary', role: 'status' });
  const note = el('p', { class: 'muted', role: 'status' });

  const onOff = el('input', { type: 'checkbox', id: 'free-on' });
  onOff.checked = state.enabled;
  const body = el('div', { class: 'free-body' });

  const min = el('input', { id: 'free-min', inputmode: 'decimal', placeholder: '299,00' });
  min.value = free?.minCents ? (free.minCents / 100).toFixed(2).replace('.', ',') : '';

  const ufBoxes = new Map();
  const regionButtons = [];
  const refresh = () => {
    body.hidden = !state.enabled;
    for (const [uf, box] of ufBoxes) box.checked = state.ufs.has(uf);
    for (const [b, list] of regionButtons) b.setAttribute('aria-pressed', String(list.every((u) => state.ufs.has(u))));
    const cents = parseMoney(min.value);
    const names = eligible.filter((m) => state.methodIds.has(m.id)).map((m) => m.name);
    summary.textContent = describeFree({ enabled: state.enabled, minCents: Number.isFinite(cents) ? cents : 0, ufs: ALL_UFS.filter((u) => state.ufs.has(u)) }, names);
  };

  const regionRows = Object.entries(REGIONS).map(([name, list]) => {
    const b = el('button', { type: 'button', class: 'chip', text: name });
    b.addEventListener('click', () => {
      const all = list.every((u) => state.ufs.has(u));
      for (const u of list) (all ? state.ufs.delete(u) : state.ufs.add(u));
      refresh();
    });
    regionButtons.push([b, list]);
    const boxes = list.map((uf) => {
      const box = el('input', { type: 'checkbox', value: uf });
      box.addEventListener('change', () => { (box.checked ? state.ufs.add(uf) : state.ufs.delete(uf)); refresh(); });
      ufBoxes.set(uf, box);
      return el('label', { class: 'check' }, box, el('span', { text: uf }));
    });
    return el('div', { class: 'free-region' }, b, el('div', { class: 'uf-list' }, ...boxes));
  });
  const allBtn = el('button', { type: 'button', class: 'secondary', text: 'Marcar todo o Brasil' });
  allBtn.addEventListener('click', () => { for (const u of ALL_UFS) state.ufs.add(u); refresh(); });
  const noneBtn = el('button', { type: 'button', class: 'secondary', text: 'Limpar estados' });
  noneBtn.addEventListener('click', () => { state.ufs.clear(); refresh(); });

  const methodBoxes = eligible.map((m) => {
    const box = el('input', { type: 'checkbox', value: m.id });
    box.checked = state.methodIds.has(m.id);
    box.addEventListener('change', () => { (box.checked ? state.methodIds.add(m.id) : state.methodIds.delete(m.id)); refresh(); });
    return el('label', { class: 'check' }, box, el('span', { text: m.active ? m.name : `${m.name} (desativado)` }));
  });

  onOff.addEventListener('change', () => { state.enabled = onOff.checked; refresh(); });
  min.addEventListener('input', refresh);

  const saveBtn = el('button', { type: 'button', text: 'Salvar frete grátis' });
  saveBtn.addEventListener('click', async () => {
    note.textContent = '';
    const cents = min.value.trim() === '' ? 0 : parseMoney(min.value);
    if (cents == null || !Number.isFinite(cents) || cents < 0) { note.textContent = 'Valor mínimo inválido. Ex.: 299,00 (deixe vazio para qualquer valor).'; return; }
    if (state.enabled && !state.ufs.size) { note.textContent = 'Escolha pelo menos um estado.'; return; }
    if (state.enabled && !state.methodIds.size) { note.textContent = 'Escolha pelo menos uma forma de envio que fica grátis.'; return; }
    saveBtn.disabled = true;
    try {
      const ok = await save({
        enabled: state.enabled, minCents: cents,
        ufs: ALL_UFS.filter((u) => state.ufs.has(u)), methodIds: eligible.filter((m) => state.methodIds.has(m.id)).map((m) => m.id),
      });
      if (ok) note.textContent = 'Frete grátis salvo. Já vale na loja.';
    } finally {
      saveBtn.disabled = false;
    }
  });

  body.append(
    el('label', { for: 'free-min', text: 'Valor mínimo da compra (R$), sem contar o frete' }), min,
    el('p', { class: 'muted', text: 'Deixe vazio para frete grátis em qualquer valor.' }),
    el('h4', { text: 'Regiões e estados com frete grátis' }),
    el('p', { class: 'muted', text: 'Clique numa região para marcar todos os estados dela, ou marque estado por estado. O estado é descoberto pelo CEP do cliente.' }),
    el('div', { class: 'row' }, allBtn, noneBtn),
    ...regionRows,
    el('h4', { text: 'Formas de envio que ficam grátis' }),
    ...(methodBoxes.length ? [el('div', { class: 'uf-list' }, ...methodBoxes)] : [el('p', { class: 'muted', text: 'Cadastre uma forma de entrega primeiro.' })]),
    el('p', { class: 'muted', text: 'As outras formas (ex.: SEDEX) continuam cobradas. A retirada na loja já é grátis.' }));

  refresh();
  return el('section', { class: 'card free-card' },
    el('h3', { text: 'Frete grátis' }),
    el('label', { class: 'check' }, onOff, el('span', { text: 'Oferecer frete grátis' })),
    summary, body, saveBtn, note);
}
