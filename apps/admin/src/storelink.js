import { el } from './ui.js';

// Link direto do produto na loja (abre a peça já aberta). Só createElement/textContent.
export const STORE_ORIGIN = 'https://ramazzoni.com.br';
export const productUrl = (slug) => `${STORE_ORIGIN}/?produto=${encodeURIComponent(slug)}`;

export function storeLinkCard(product) {
  if (product.status !== 'published') {
    return el('section', { class: 'card store-link' }, el('h3', { text: 'Link na loja' }),
      el('p', { class: 'muted', text: 'O link para ver este produto direto na loja aparece aqui depois de publicar.' }));
  }
  const url = productUrl(product.slug);
  const open = el('a', { href: url, target: '_blank', rel: 'noopener noreferrer', class: 'button-link', text: 'Ver na loja' });
  const note = el('span', { class: 'muted', role: 'status' });
  const copy = el('button', { type: 'button', class: 'secondary', text: 'Copiar link' });
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(url);
      note.textContent = 'Link copiado. Cole no WhatsApp, Instagram ou onde quiser.';
    } catch {
      note.textContent = 'Não deu para copiar sozinho: selecione o link acima e copie.';
    }
  });
  return el('section', { class: 'card store-link' }, el('h3', { text: 'Link na loja' }),
    el('p', { class: 'muted', text: 'Quem abrir este link cai direto nesta peça, na loja.' }),
    el('p', { class: 'store-link-url' }, el('a', { href: url, target: '_blank', rel: 'noopener noreferrer', text: url })),
    el('div', { class: 'store-link-actions' }, open, copy, note));
}
