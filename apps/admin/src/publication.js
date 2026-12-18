import { api } from './api.js';
import { MESSAGES, el, messageFor } from './ui.js';

// Fase 6 — fluxo de revisão, publicação e arquivamento. Botões de administrador só aparecem para
// administrador (o servidor e o banco decidem de fato: editor recebe 403 mesmo se forçar a chamada).

const REVISION_STATE = { draft: 'Rascunho', in_review: 'Em análise', approved: 'Aprovada (publicada)', superseded: 'Substituída' };
const PROBLEM = {
  nome_obrigatorio: 'Falta o nome do produto.',
  sem_variante_ativa: 'Cadastre ao menos um tamanho ativo.',
  variante_ativa_sem_preco: 'Há tamanho ativo sem preço (somente administrador define preço).',
  revisao_inexistente: 'Revisão não encontrada.',
};
function problemText(code) {
  if (code.startsWith('cor_sem_foto_aprovada:')) return `A cor "${code.split(':')[1]}" não tem foto aprovada e publicada.`;
  return PROBLEM[code] ?? 'Pendência desconhecida.';
}

export function publicationSection({ productId, product, revision, isAdmin, guard, error, reload }) {
  const wrap = el('div', { class: 'card' }, el('h3', { text: 'Publicação' }));
  const problems = el('ul', { class: 'problems', 'aria-live': 'polite' });
  const note = el('p', { class: 'muted' });

  const archived = product.status === 'archived';
  const published = product.status === 'published';
  wrap.append(el('p', { class: 'muted', text: `Produto: ${published ? 'publicado na vitrine' : archived ? 'arquivado' : 'rascunho (não visível na vitrine)'}${revision ? ` · Revisão ${revision.revisionNo}: ${REVISION_STATE[revision.state] ?? revision.state}` : ''}` }));

  async function run(path, okText, button) {
    error.textContent = ''; note.textContent = ''; problems.replaceChildren();
    button.disabled = true;
    const res = await api('POST', path, {}).catch(() => null);
    button.disabled = false;
    if (!res) { error.textContent = MESSAGES.upstream_unavailable; return; }
    if (guard(res)) return;
    if (!res.ok) {
      error.textContent = messageFor(res);
      for (const code of res.data?.fields ?? []) problems.append(el('li', { text: problemText(String(code)) }));
      return;
    }
    note.textContent = okText;
    setTimeout(reload, 600);
  }
  const act = (label, path, okText, cls = '') => {
    const b = el('button', { type: 'button', class: cls, text: label });
    b.addEventListener('click', () => run(path, okText, b));
    return b;
  };
  // Ação irreversível pela interface: pede uma segunda confirmação explícita.
  const confirmed = (label, confirmLabel, path, okText) => {
    const first = el('button', { type: 'button', class: 'secondary', text: label });
    const yes = el('button', { type: 'button', text: confirmLabel, hidden: '' });
    const no = el('button', { type: 'button', class: 'secondary', text: 'Cancelar', hidden: '' });
    const toggle = (open) => { first.hidden = open; yes.hidden = !open; no.hidden = !open; };
    first.addEventListener('click', () => toggle(true));
    no.addEventListener('click', () => toggle(false));
    yes.addEventListener('click', () => { toggle(false); run(path, okText, yes); });
    return [first, yes, no];
  };

  const actions = el('div', { class: 'row' });
  const rid = revision ? encodeURIComponent(revision.id) : null;
  if (!archived && revision) {
    if (revision.state === 'draft') actions.append(act('Enviar para revisão', `/api/admin/revisions/${rid}/submit`, 'Revisão enviada para análise.', 'secondary'));
    if (isAdmin && revision.state === 'in_review') actions.append(act('Devolver a rascunho', `/api/admin/revisions/${rid}/return`, 'Revisão devolvida ao rascunho.', 'secondary'));
    if (isAdmin && revision.state !== 'superseded') {
      const current = product.publishedRevisionId === revision.id;
      actions.append(act(current ? 'Republicar (atualizar vitrine)' : 'Publicar esta revisão', `/api/admin/revisions/${rid}/publish`, 'Publicado. A vitrine já reflete a mudança.'));
    }
  }
  if (isAdmin && !archived) actions.append(...confirmed('Arquivar produto', 'Confirmar arquivamento', `/api/admin/products/${encodeURIComponent(productId)}/archive`, 'Produto arquivado e removido da vitrine.'));
  if (!isAdmin) wrap.append(el('p', { class: 'muted', text: 'Somente administradores publicam, devolvem ou arquivam.' }));
  if (isAdmin && published) wrap.append(el('p', { class: 'muted', text: 'Mudou preço ou situação? Clique em "Republicar (atualizar vitrine)" para aparecer na loja. O estoque vale na hora.' }));
  wrap.append(actions, note, problems);
  return wrap;
}
