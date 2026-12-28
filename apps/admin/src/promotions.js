import { api } from './api.js';
import { brl, parseMoney } from './format.js';
import { MESSAGES, el, messageFor } from './ui.js';

// Promoções (somente administrador): cupons e ofertas relâmpago. Só createElement/textContent.
// Quem calcula o desconto de verdade é o banco, na hora do pedido.

export const KINDS = {
  percent: 'Desconto em % nos produtos',
  fixed: 'Desconto em R$ nos produtos',
  free_shipping: 'Frete grátis',
  shipping_percent: 'Desconto em % no frete',
  shipping_fixed: 'Desconto em R$ no frete',
};
const isMoney = (kind) => kind === 'fixed' || kind === 'shipping_fixed';
const forProducts = (kind) => kind === 'percent' || kind === 'fixed';

export function couponLabel(c) {
  if (c.kind === 'percent') return `${c.value}% nos produtos`;
  if (c.kind === 'fixed') return `${brl(c.value)} nos produtos`;
  if (c.kind === 'free_shipping') return 'Frete grátis';
  if (c.kind === 'shipping_percent') return c.value === 100 ? 'Frete grátis' : `${c.value}% do frete`;
  return `${brl(c.value)} no frete`;
}

// off = desativado · scheduled = ainda vai começar · live = valendo · ended = acabou.
export function statusOf(item, now = Date.now()) {
  if (!item.active) return 'off';
  if (item.startsAt && Date.parse(item.startsAt) > now) return 'scheduled';
  if (item.endsAt && Date.parse(item.endsAt) <= now) return 'ended';
  return 'live';
}
const STATUS = { off: ['Desativado', 's-cancelled'], scheduled: ['Agendado', 's-new'], live: ['Valendo', 's-paid'], ended: ['Encerrado', 's-cancelled'] };

const pad = (n) => String(n).padStart(2, '0');
// ISO → valor de <input type="datetime-local"> no horário do computador (e volta).
export function toLocalInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
export function fromLocalInput(v) {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}
const when = (iso) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
export function randomCode(rand = Math.random) {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return `RAMA${Array.from({ length: 6 }, () => abc[Math.floor(rand() * abc.length)]).join('')}`;
}

let seq = 0;
function field(label, tag, props = {}, ...children) {
  const id = `pr${++seq}`;
  const input = el(tag, { id, ...props }, ...children);
  return { input, box: el('div', { class: 'field' }, el('label', { for: id, text: label }), input) };
}
function button(text, onClick, cls) {
  const b = el('button', { type: 'button', text, ...(cls ? { class: cls } : {}) });
  b.addEventListener('click', async () => {
    b.disabled = true;
    try { await onClick(); } finally { b.disabled = false; }
  });
  return b;
}
const moneyText = (cents) => (cents ? (cents / 100).toFixed(2).replace('.', ',') : '');

export function promotionsView(ctx) {
  const box = el('div', { class: 'promos' }, el('p', { class: 'muted', text: 'Carregando…' }));
  const call = async (method, path, body) => {
    ctx.error.textContent = '';
    const res = await api(method, path, body).catch(() => null);
    if (!res) { ctx.error.textContent = MESSAGES.upstream_unavailable; return null; }
    if (ctx.guard(res)) return null;
    if (!res.ok) { ctx.error.textContent = messageFor(res); return null; }
    return res;
  };

  async function load() {
    const [promo, prod] = await Promise.all([call('GET', '/api/admin/promotions'), call('GET', '/api/admin/products')]);
    if (!promo || !prod) { box.replaceChildren(); return; }
    const products = prod.data.products.map((p) => ({ id: p.id, name: p.name ?? p.slug, published: p.status === 'published' }));
    const nameOf = (id) => products.find((p) => p.id === id)?.name ?? 'Produto excluído';
    const { coupons, flashSales } = promo.data;

    // ---------- cupons
    const couponForm = el('div', {});
    function couponEditor(c) {
      const code = field('Código que o cliente digita', 'input', { maxlength: '30', placeholder: 'BEMVINDO10', autocomplete: 'off' });
      code.input.value = c?.code ?? '';
      code.input.addEventListener('input', () => { code.input.value = code.input.value.toUpperCase().replace(/\s/g, ''); });
      const gen = button('Gerar código', () => { code.input.value = randomCode(); }, 'secondary');
      const kind = field('Tipo de cupom', 'select', {}, ...Object.entries(KINDS).map(([value, text]) => el('option', { value, text })));
      kind.input.value = c?.kind ?? 'percent';
      const value = field('Valor', 'input', { inputmode: 'decimal' });
      value.input.value = c ? (isMoney(c.kind) ? moneyText(c.value) : String(c.value || '')) : '';
      const min = field('Compra mínima em produtos (R$), opcional', 'input', { inputmode: 'decimal', placeholder: 'sem mínimo' });
      min.input.value = moneyText(c?.minSubtotalCents);
      const starts = field('Começa em (opcional)', 'input', { type: 'datetime-local' });
      starts.input.value = toLocalInput(c?.startsAt);
      const ends = field('Termina em (opcional)', 'input', { type: 'datetime-local' });
      ends.input.value = toLocalInput(c?.endsAt);
      const maxUses = field('Limite total de usos (opcional)', 'input', { type: 'number', min: '1', placeholder: 'sem limite' });
      maxUses.input.value = c?.maxUses ?? '';
      const perCustomer = field('Usos por cliente (opcional)', 'input', { type: 'number', min: '1', placeholder: 'sem limite' });
      perCustomer.input.value = c ? (c.maxUsesPerCustomer ?? '') : '1';
      const note = field('Anotação interna (opcional)', 'input', { maxlength: '200', placeholder: 'Ex.: campanha Instagram' });
      note.input.value = c?.note ?? '';
      const active = el('input', { type: 'checkbox' });
      active.checked = c ? c.active : true;

      const chosen = new Set(c?.productIds ?? []);
      const productBoxes = products.map((p) => {
        const b = el('input', { type: 'checkbox', value: p.id });
        b.checked = chosen.has(p.id);
        b.addEventListener('change', () => (b.checked ? chosen.add(p.id) : chosen.delete(p.id)));
        return el('label', { class: 'check' }, b, el('span', { text: p.published ? p.name : `${p.name} (rascunho)` }));
      });
      const productsBox = el('div', { class: 'promo-products' },
        el('p', { class: 'muted', text: 'Só alguns produtos? Marque quais. Sem marcar nenhum, vale para a loja toda.' }),
        el('div', { class: 'uf-list' }, ...productBoxes));
      const hint = el('p', { class: 'muted' });
      const sync = () => {
        const k = kind.input.value;
        value.box.hidden = k === 'free_shipping';
        value.input.placeholder = isMoney(k) ? 'Ex.: 20,00' : 'Ex.: 10';
        value.box.querySelector('label').textContent = isMoney(k) ? 'Valor do desconto (R$)' : 'Desconto (%)';
        productsBox.hidden = !forProducts(k);
        hint.textContent = {
          percent: 'Ex.: 10 = 10% de desconto nas peças (até 95%).',
          fixed: 'Ex.: 20,00 = R$ 20 de desconto nas peças.',
          free_shipping: 'O cliente não paga o frete escolhido.',
          shipping_percent: 'Ex.: 50 = metade do frete.',
          shipping_fixed: 'Ex.: 10,00 = R$ 10 a menos no frete.',
        }[k];
      };
      kind.input.addEventListener('change', sync);
      sync();

      const save = button('Salvar cupom', async () => {
        const k = kind.input.value;
        let v = 0;
        if (k !== 'free_shipping') {
          v = isMoney(k) ? parseMoney(value.input.value) : Number(value.input.value);
          const [lo, hi] = k === 'percent' ? [1, 95] : k === 'shipping_percent' ? [1, 100] : [1, 100_000_000];
          if (!Number.isInteger(v) || v < lo || v > hi) { ctx.error.textContent = k === 'percent' ? 'Desconto entre 1% e 95%.' : 'Confira o valor do desconto.'; return; }
        }
        const minCents = min.input.value.trim() ? parseMoney(min.input.value) : 0;
        if (!Number.isInteger(minCents) || minCents < 0) { ctx.error.textContent = 'Confira a compra mínima. Ex.: 150,00'; return; }
        const s = fromLocalInput(starts.input.value);
        const e = fromLocalInput(ends.input.value);
        if (s === undefined || e === undefined || (s && e && e <= s)) { ctx.error.textContent = 'Confira as datas: o fim precisa ser depois do começo.'; return; }
        const int = (x) => (x.input.value.trim() ? Number(x.input.value) : null);
        const res = await call(c ? 'PUT' : 'POST', `/api/admin/coupons${c ? `/${c.id}` : ''}`, {
          code: code.input.value.trim(), kind: k, value: v, minSubtotalCents: minCents,
          productIds: forProducts(k) ? [...chosen] : [], startsAt: s, endsAt: e,
          maxUses: int(maxUses), maxUsesPerCustomer: int(perCustomer), active: active.checked, note: note.input.value.trim(),
        });
        if (res) load();
      });
      return el('div', { class: 'card form-card' },
        el('h3', { text: c ? `Editar cupom ${c.code}` : 'Novo cupom' }),
        el('div', { class: 'promo-code' }, code.box, gen),
        kind.box, value.box, hint, productsBox, min.box,
        el('div', { class: 'inline' }, starts.box, ends.box),
        el('div', { class: 'inline' }, maxUses.box, perCustomer.box),
        note.box,
        el('label', { class: 'check' }, active, el('span', { text: 'Cupom ativo' })),
        el('div', { class: 'row' }, save, button('Cancelar', () => couponForm.replaceChildren(), 'secondary')));
    }
    const couponRows = coupons.map((c) => {
      const [label, cls] = STATUS[statusOf(c)];
      const rules = [
        couponLabel(c),
        c.minSubtotalCents ? `compras a partir de ${brl(c.minSubtotalCents)}` : '',
        c.productIds.length ? `${c.productIds.length} produto(s): ${c.productIds.slice(0, 3).map(nameOf).join(', ')}${c.productIds.length > 3 ? '…' : ''}` : '',
        c.endsAt ? `até ${when(c.endsAt)}` : '',
        `usado ${c.uses}${c.maxUses ? ` de ${c.maxUses}` : ''} vez(es)`,
        c.maxUsesPerCustomer ? `${c.maxUsesPerCustomer} por cliente` : '',
      ].filter(Boolean).join(' · ');
      return el('div', { class: 'method-row' },
        el('span', { class: 'method-tag', 'aria-hidden': 'true', text: c.kind.startsWith('shipping') || c.kind === 'free_shipping' ? 'FR' : '%' }),
        el('div', { class: 'method-info' }, el('strong', { class: 'coupon-code', text: c.code }), el('span', { class: 'muted', text: rules }),
          ...(c.note ? [el('span', { class: 'muted', text: c.note })] : [])),
        el('span', { class: `status ${cls}`, text: label }),
        el('div', { class: 'row' },
          button('Editar', () => { couponForm.replaceChildren(couponEditor(c)); couponForm.scrollIntoView({ block: 'nearest' }); }, 'secondary'),
          button('Excluir', async () => {
            if (window.confirm(`Excluir o cupom ${c.code}? Pedidos que já usaram continuam com o desconto.`) && await call('DELETE', `/api/admin/coupons/${c.id}`)) load();
          }, 'secondary')));
    });
    if (!coupons.length) couponRows.push(el('p', { class: 'muted', text: 'Nenhum cupom ainda.' }));

    // ---------- ofertas relâmpago
    const saleForm = el('div', {});
    function saleEditor(s) {
      const product = field('Produto', 'select', {}, ...products.map((p) => el('option', { value: p.id, text: p.published ? p.name : `${p.name} (rascunho)` })));
      if (s) product.input.value = s.productId;
      const percent = field('Desconto (%)', 'input', { type: 'number', min: '1', max: '90', placeholder: 'Ex.: 20' });
      percent.input.value = s?.percent ?? '';
      const now = new Date();
      const starts = field('Começa em', 'input', { type: 'datetime-local' });
      starts.input.value = toLocalInput(s?.startsAt ?? now.toISOString());
      const ends = field('Termina em', 'input', { type: 'datetime-local' });
      ends.input.value = toLocalInput(s?.endsAt ?? new Date(now.getTime() + 24 * 3_600_000).toISOString());
      const quick = el('div', { class: 'row' }, ...[[6, '6 horas'], [24, '24 horas'], [72, '3 dias'], [168, '7 dias']].map(([h, text]) => {
        const b = el('button', { type: 'button', class: 'chip', text });
        b.addEventListener('click', () => {
          const start = fromLocalInput(starts.input.value) ?? new Date().toISOString();
          ends.input.value = toLocalInput(new Date(Date.parse(start) + h * 3_600_000).toISOString());
        });
        return b;
      }));
      const active = el('input', { type: 'checkbox' });
      active.checked = s ? s.active : true;
      const save = button('Salvar oferta', async () => {
        const p = Number(percent.input.value);
        if (!Number.isInteger(p) || p < 1 || p > 90) { ctx.error.textContent = 'Desconto da oferta entre 1% e 90%.'; return; }
        const a = fromLocalInput(starts.input.value);
        const b = fromLocalInput(ends.input.value);
        if (!a || !b || b <= a) { ctx.error.textContent = 'Confira as datas: o fim precisa ser depois do começo.'; return; }
        if (Date.parse(b) - Date.parse(a) > 31 * 86_400_000) { ctx.error.textContent = 'Uma oferta relâmpago dura no máximo 31 dias.'; return; }
        const res = await call(s ? 'PUT' : 'POST', `/api/admin/flash-sales${s ? `/${s.id}` : ''}`, {
          productId: product.input.value, percent: p, startsAt: a, endsAt: b, active: active.checked,
        });
        if (res) load();
      });
      return el('div', { class: 'card form-card' },
        el('h3', { text: s ? 'Editar oferta relâmpago' : 'Nova oferta relâmpago' }),
        product.box, percent.box, el('div', { class: 'inline' }, starts.box, ends.box),
        el('p', { class: 'muted', text: 'Duração rápida a partir do começo:' }), quick,
        el('label', { class: 'check' }, active, el('span', { text: 'Oferta ativa' })),
        el('p', { class: 'muted', text: 'Na loja aparece o preço antigo riscado, o novo preço e um relógio contando o tempo que falta.' }),
        el('div', { class: 'row' }, save, button('Cancelar', () => saleForm.replaceChildren(), 'secondary')));
    }
    const saleRows = flashSales.map((s) => {
      const [label, cls] = STATUS[statusOf(s)];
      return el('div', { class: 'method-row' },
        el('span', { class: 'method-tag', 'aria-hidden': 'true', text: '⚡' }),
        el('div', { class: 'method-info' }, el('strong', { text: `${nameOf(s.productId)} · ${s.percent}% OFF` }),
          el('span', { class: 'muted', text: `${when(s.startsAt)} até ${when(s.endsAt)}` })),
        el('span', { class: `status ${cls}`, text: label }),
        el('div', { class: 'row' },
          button('Editar', () => { saleForm.replaceChildren(saleEditor(s)); saleForm.scrollIntoView({ block: 'nearest' }); }, 'secondary'),
          button('Excluir', async () => {
            if (window.confirm('Excluir esta oferta relâmpago?') && await call('DELETE', `/api/admin/flash-sales/${s.id}`)) load();
          }, 'secondary')));
    });
    if (!flashSales.length) saleRows.push(el('p', { class: 'muted', text: 'Nenhuma oferta relâmpago ainda.' }));

    const live = coupons.filter((c) => statusOf(c) === 'live').length;
    const liveSales = flashSales.filter((s) => statusOf(s) === 'live').length;
    const stat = (level, title, text) => el('div', { class: `stat ${level}` }, el('strong', { text: title }), el('span', { text }));
    box.replaceChildren(
      el('div', { class: 'stats' },
        stat(live ? 'ok' : 'off', 'Cupons valendo', `${live} de ${coupons.length}`),
        stat(liveSales ? 'ok' : 'off', 'Ofertas relâmpago no ar', String(liveSales)),
        stat('off', 'Frete grátis por região', 'Configure em Envio.')),
      el('section', { class: 'card' },
        el('div', { class: 'bar' }, el('h3', { text: 'Cupons de desconto' }), button('+ Novo cupom', () => couponForm.replaceChildren(couponEditor(null)))),
        el('p', { class: 'muted', text: 'O cliente digita o código no pagamento. Vale um cupom por pedido.' }),
        couponForm, ...couponRows),
      el('section', { class: 'card' },
        el('div', { class: 'bar' }, el('h3', { text: 'Ofertas relâmpago' }), button('+ Nova oferta', () => saleForm.replaceChildren(saleEditor(null)))),
        el('p', { class: 'muted', text: 'Desconto num produto por tempo limitado. Começa e termina sozinha nos horários escolhidos.' }),
        saleForm, ...saleRows));
  }

  load();
  return [box];
}
