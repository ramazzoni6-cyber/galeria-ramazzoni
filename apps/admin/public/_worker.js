// Cloudflare Pages (modo "advanced"): serve o painel estático e repassa /api/* ao servidor (BFF).
// Faz o navegador enxergar UMA origem só, o que permite o cookie de sessão __Host- / SameSite=Strict
// sem domínio próprio. Configure em Pages → Settings → Variables: BFF_URL = https://<servidor> (sem barra final).
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) {
      const asset = await env.ASSETS.fetch(request);
      const res = new Response(asset.body, asset);
      // O painel não pode ser embutido em outra página nem indexado.
      // Mesma política da página (meta), agora no cabeçalho: vale antes de o HTML ser lido e inclui frame-ancestors.
      res.headers.set('content-security-policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
      res.headers.set('x-frame-options', 'DENY');
      res.headers.set('referrer-policy', 'no-referrer');
      res.headers.set('x-robots-tag', 'noindex, nofollow');
      res.headers.set('strict-transport-security', 'max-age=31536000; includeSubDomains');
      res.headers.set('x-content-type-options', 'nosniff');
      res.headers.set('permissions-policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
      res.headers.set('cross-origin-opener-policy', 'same-origin');
      // Arquivos do build têm nome único (muda quando o conteúdo muda): podem ficar guardados por 1 ano.
      if (url.pathname.startsWith('/assets/') && asset.ok) res.headers.set('cache-control', 'public, max-age=31536000, immutable');
      return res;
    }

    if (!env.BFF_URL || !/^https:\/\/[^/]+$/.test(env.BFF_URL)) {
      return new Response(JSON.stringify({ error: 'bff_not_configured' }), {
        status: 503,
        headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
      });
    }

    const headers = new Headers(request.headers);
    // O IP real do visitante vem do Cloudflare; sobrescreve qualquer X-Forwarded-For enviado pelo cliente.
    headers.set('x-forwarded-for', request.headers.get('cf-connecting-ip') ?? '');
    headers.delete('cf-connecting-ip');
    headers.delete('host');

    const upstream = new Request(env.BFF_URL + url.pathname + url.search, {
      method: request.method,
      headers,
      body: request.method === 'GET' || request.method === 'HEAD' ? undefined : request.body,
      redirect: 'manual',
    });
    return fetch(upstream);
  },
};
