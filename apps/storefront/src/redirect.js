// Endereço antigo da loja → domínio próprio. Mantém caminho, parâmetros e o "#" (links dos e-mails
// de confirmação e a volta do Mercado Pago continuam funcionando). Só o endereço de produção antigo
// é levado; as versões de prévia (*-fancy-sound...) e o computador local ficam como estão.
export const OLD_HOST = 'fancy-sound-d983.dherikjcamargo.workers.dev';
export const NEW_ORIGIN = 'https://ramazzoni.com.br';

export function redirectTarget(loc) {
  if (!loc || loc.hostname !== OLD_HOST) return null;
  return `${NEW_ORIGIN}${loc.pathname}${loc.search}${loc.hash}`;
}

if (typeof window !== 'undefined') {
  const target = redirectTarget(window.location);
  if (target) window.location.replace(target);
}
