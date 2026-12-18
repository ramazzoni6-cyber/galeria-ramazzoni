import { api } from './api.js';
import { labelNodes } from './help.js';
import { MESSAGES, el, messageFor } from './ui.js';

// Fase 7 — estações da galeria, usuários e auditoria. Só createElement/textContent (nunca innerHTML).
// A tela esconde o que o papel não pode fazer; o servidor e o banco decidem de fato.

const ROLE = { admin: 'Administrador', editor: 'Editor' };
const ACTION = {
  publish_revision: 'Publicou revisão', archive_product: 'Arquivou produto', submit_revision: 'Enviou para revisão',
  return_revision_to_draft: 'Devolveu a rascunho', set_exhibition: 'Configurou estação', set_user_role: 'Alterou perfil de usuário',
  publish_image: 'Publicou foto', unpublish_image: 'Despublicou foto', set_variant_price: 'Alterou preço',
  set_variant_availability: 'Alterou disponibilidade', adjust_stock: 'Ajustou estoque',
  save_customer: 'Salvou cliente', create_order: 'Registrou pedido', set_order_status: 'Mudou situação de pedido', set_order_tracking: 'Informou rastreio',
};
const when = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('pt-BR'); };

async function call(ctx, method, path, body) {
  const res = await api(method, path, body).catch(() => null);
  if (!res) { ctx.error.textContent = MESSAGES.upstream_unavailable; return null; }
  if (ctx.guard(res)) return null;
  if (!res.ok) { ctx.error.textContent = messageFor(res); return null; }
  return res;
}

const SAMPLE = { 1: 'Moletom Gola', 2: 'Vestido feminino', 3: 'Conjunto estilo linho', 4: 'Calça Legging' };

export function stationsView(ctx) {
  const box = el('div', {});
  (async () => {
    const [st, pr] = await Promise.all([call(ctx, 'GET', '/api/admin/stations'), call(ctx, 'GET', '/api/admin/products')]);
    if (!st || !pr) return;
    const products = pr.data.products.filter((p) => p.status !== 'archived');
    for (const s of st.data.stations) box.append(stationCard(ctx, s, products));
  })();
  return [el('p', { class: 'muted', text: 'A estação só aparece na galeria quando o produto está publicado e a cor tem foto aprovada.' }), box];
}

function stationCard(ctx, s, products) {
  const state = el('span', { class: s.visible ? 'badge ok' : 'badge', text: s.visible ? 'Visível na loja' : s.active ? 'Ativa, mas ainda não visível' : 'Inativa' });
  const card = el('div', { class: 'card' }, el('h3', { text: `Estação ${s.station}` }), state,
    ...(s.visible ? [] : [el('p', { class: 'muted', text: SAMPLE[s.station] ? `Enquanto isso, a loja mostra a peça de exemplo: ${SAMPLE[s.station]}.` : 'Enquanto isso, esta estação não aparece na loja.' })]));
  if (!ctx.isAdmin) {
    card.append(el('p', { class: 'muted', text: s.productSlug ? `${s.productSlug} · cor ${s.colorId}` : 'Sem produto atribuído.' }));
    return card;
  }
  const prod = el('select', { id: `st-p-${s.station}` }, el('option', { value: '', text: '— nenhum —' }),
    ...products.map((p) => el('option', { value: p.id, text: `${p.name ?? '(sem nome)'} · ${p.slug}` })));
  const color = el('select', { id: `st-c-${s.station}` });
  const active = el('input', { id: `st-a-${s.station}`, type: 'checkbox' });
  const save = el('button', { type: 'button', text: 'Salvar estação' });
  prod.value = s.productId ?? '';
  active.checked = s.active;

  async function loadColors(selected) {
    color.replaceChildren();
    if (!prod.value) return;
    const res = await call(ctx, 'GET', `/api/admin/products/${encodeURIComponent(prod.value)}`);
    if (!res) return;
    const ids = [...new Set(res.data.variants.filter((v) => v.active).map((v) => v.colorId))];
    for (const id of ids) color.append(el('option', { value: id, text: id }));
    if (selected && ids.includes(selected)) color.value = selected;
  }
  prod.addEventListener('change', () => loadColors(null));
  loadColors(s.colorId);

  save.addEventListener('click', async () => {
    ctx.error.textContent = '';
    save.disabled = true;
    const res = await call(ctx, 'PUT', `/api/admin/stations/${s.station}`, {
      productId: prod.value || null, colorId: prod.value ? color.value || null : null, active: active.checked,
    });
    save.disabled = false;
    if (res) ctx.reload();
  });
  card.append(
    el('label', { for: prod.id, text: 'Produto' }), prod,
    ...labelNodes(color.id, 'Cor exibida'), color,
    ...labelNodes(active.id, 'Estação ativa'), active, save);
  return card;
}

export function usersView(ctx) {
  const ul = el('div', { class: 'people' });
  (async () => {
    const res = await call(ctx, 'GET', '/api/admin/users');
    if (!res) return;
    for (const u of res.data.users) {
      const role = el('select', { 'aria-label': `Perfil de ${u.email}` }, ...Object.entries(ROLE).map(([v, l]) => el('option', { value: v, text: l })));
      const active = el('input', { type: 'checkbox', 'aria-label': `Ativo: ${u.email}` });
      const save = el('button', { type: 'button', class: 'secondary', text: 'Salvar' });
      role.value = u.role; active.checked = u.active;
      save.addEventListener('click', async () => {
        ctx.error.textContent = '';
        save.disabled = true;
        const r = await call(ctx, 'PUT', `/api/admin/users/${encodeURIComponent(u.id)}/role`, { role: role.value, active: active.checked });
        save.disabled = false;
        if (r) ctx.reload();
      });
      ul.append(el('div', { class: 'method-row person' },
        el('span', { class: 'avatar', 'aria-hidden': 'true', text: (u.email ?? '?').slice(0, 1).toUpperCase() }),
        el('div', { class: 'method-info' }, el('strong', { text: u.email }), el('span', { class: 'muted', text: `Último acesso: ${u.lastSignInAt ? when(u.lastSignInAt) : 'nunca'}` })),
        el('span', { class: `status ${u.active ? 's-paid' : 's-cancelled'}`, text: u.active ? 'Ativo' : 'Bloqueado' }),
        el('div', { class: 'person-edit' }, role, el('label', { class: 'check' }, active, el('span', { text: 'Ativo' })), save)));
    }
  })();
  return [el('div', { class: 'two-col' },
    el('section', { class: 'card' }, el('h3', { text: 'Pessoas com acesso' }), ul),
    el('div', { class: 'side' },
      el('section', { class: 'card' }, el('h3', { text: 'O que cada perfil pode fazer' }),
        el('p', {}, el('strong', { text: 'Administrador: ' }), el('span', { text: 'tudo, inclusive publicar, pedidos, envio, pagamento e usuários.' })),
        el('p', {}, el('strong', { text: 'Editor: ' }), el('span', { text: 'cadastra produtos e fotos e envia para revisão.' }))),
      el('section', { class: 'card dark' }, el('h3', { text: 'Segurança' }),
        el('p', { text: 'Todos entram com senha e código do aplicativo autenticador. As ações ficam registradas em Auditoria.' }),
        el('p', { text: 'Você não pode alterar o próprio perfil. Contas novas são criadas fora do painel (Supabase Auth); aqui se define o perfil e o bloqueio.' }))))];
}

export function auditView(ctx) {
  const ul = el('ul', { class: 'items' });
  const more = el('button', { type: 'button', class: 'secondary', text: 'Carregar mais', hidden: '' });
  let cursor = null;
  async function load() {
    const res = await call(ctx, 'GET', `/api/admin/audit?limit=30${cursor ? `&before=${cursor}` : ''}`);
    if (!res) return;
    for (const e of res.data.entries) {
      ul.append(el('li', {}, el('span', { text: `${when(e.at)} · ${ACTION[e.action] ?? e.action} · ${e.targetType}${e.targetId ? ` ${String(e.targetId).slice(0, 8)}` : ''} · ${e.result} · ator ${e.actor ? e.actor.slice(0, 8) : '—'}` })));
    }
    if (!res.data.entries.length && !cursor) ul.append(el('li', { class: 'muted', text: 'Nenhum registro.' }));
    cursor = res.data.nextBefore;
    more.hidden = !cursor;
  }
  more.addEventListener('click', load);
  load();
  return [ul, more];
}
