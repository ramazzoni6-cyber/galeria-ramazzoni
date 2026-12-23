// Link direto de um produto: https://ramazzoni.com.br/?produto=<slug>.
// Abrir uma peça põe o link no endereço (para compartilhar); fechar tira.
const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const PARAM = 'produto';

export function slugFromSearch(search) {
  const v = new URLSearchParams(search).get(PARAM);
  return v && v.length <= 100 && SLUG_RE.test(v) ? v : null;
}

// Devolve o novo "?…" com o produto posto (slug) ou tirado (null), mantendo os outros parâmetros.
export function searchWithProduct(search, slug) {
  const params = new URLSearchParams(search);
  if (slug && SLUG_RE.test(slug)) params.set(PARAM, slug);
  else params.delete(PARAM);
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}
