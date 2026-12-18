import { api } from './api.js';
import { el } from './ui.js';

// Checklist "Falta para publicar" na tela do produto. Só orienta: quem decide se pode publicar é o servidor.

// Itens a partir dos dados do produto. Puro, para poder testar.
export function checklistItems({ product, revision, variants = [], images = [], shipping, isAdmin }) {
  const active = variants.filter((v) => v.active);
  const colors = [...new Set(active.map((v) => v.colorId))];
  const withPhoto = new Set(images.filter((i) => i.published).map((i) => i.colorId));
  const missingPhoto = colors.filter((c) => !withPhoto.has(c));
  const items = [
    { ok: Boolean(revision?.name), label: 'Nome do produto', hint: 'Preencha na revisão em rascunho, abaixo.' },
    { ok: active.length > 0, label: 'Ao menos um tamanho ativo', hint: 'Adicione em "Tamanhos e cores", abaixo.' },
    { ok: active.length > 0 && active.every((v) => v.priceCents != null), label: 'Preço em todos os tamanhos', hint: 'Informe o preço em cada tamanho.' },
    { ok: colors.length > 0 && !missingPhoto.length, label: 'Foto aprovada de cada cor', hint: missingPhoto.length ? `Aprove e publique a foto da cor ${missingPhoto.join(', ')} em "Fotos", abaixo.` : 'Envie e aprove uma foto em "Fotos", abaixo.' },
  ];
  if (isAdmin) {
    items.push({ ok: active.some((v) => (v.stockQuantity ?? 0) > 0), label: 'Estoque', hint: 'Sem estoque, o produto aparece como esgotado.', optional: true });
    items.push({ ok: Boolean(shipping), label: 'Peso e medidas', hint: 'Preencha em "Envio (peça já embalada)", abaixo. Sem isso os Correios não calculam o frete.', optional: true });
  }
  items.push({ ok: product.status === 'published', label: 'Publicado na vitrine', hint: 'Depois dos itens acima, clique em "Publicar esta revisão" em "Publicação".' });
  return items;
}

export function publishChecklist({ productId, product, revision, variants, isAdmin }) {
  const list = el('ul', { class: 'checklist' });
  const done = el('p', { class: 'muted' });
  const box = el('section', { class: 'card checklist-card', 'aria-label': 'Falta para publicar' }, el('h3', { text: 'Falta para publicar' }), done, list);
  const id = encodeURIComponent(productId);
  (async () => {
    const get = (path) => api('GET', path).then((r) => (r.ok ? r.data : null)).catch(() => null);
    const [img, ship] = await Promise.all([get(`/api/admin/products/${id}/images`), isAdmin ? get(`/api/admin/products/${id}/shipping`) : null]);
    const items = checklistItems({ product, revision, variants, images: img?.images ?? [], shipping: ship?.shipping ?? null, isAdmin });
    const left = items.filter((i) => !i.ok && !i.optional).length;
    done.textContent = product.status === 'published' ? 'Este produto está na vitrine.' : left ? `${left} ${left === 1 ? 'item obrigatório' : 'itens obrigatórios'} antes de publicar.` : 'Tudo pronto: publique em "Publicação".';
    list.replaceChildren(...items.map((i) => el('li', { class: i.ok ? 'ok' : i.optional ? 'opt' : 'todo' },
      el('span', { class: 'check-mark', 'aria-hidden': 'true', text: i.ok ? '✓' : i.optional ? '!' : '' }),
      el('span', {}, el('strong', { text: `${i.label}${i.optional && !i.ok ? ' (recomendado)' : ''}` }), ...(i.ok ? [] : [el('small', { text: i.hint })])),
      el('span', { class: 'sr-only', text: i.ok ? 'feito' : 'pendente' }))));
  })();
  return box;
}
