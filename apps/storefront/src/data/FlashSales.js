// Ofertas relâmpago (migração 22): a loja lê só as ofertas no ar (store_flash_sales, chave publicável).
// O desconto vira o preço exibido; o preço cheio fica riscado. Quem cobra é o banco, que aplica a mesma oferta.

const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export function parseFlashSales(list, now = Date.now()) {
  if (!Array.isArray(list)) return [];
  return list.filter((s) => s && SLUG_RE.test(s.slug) && Number.isInteger(s.percent) && s.percent >= 1 && s.percent <= 90
    && typeof s.endsAt === 'string' && Date.parse(s.endsAt) > now)
    .map((s) => ({ slug: s.slug, percent: s.percent, endsAt: new Date(s.endsAt).toISOString() }));
}

// Mesma conta do banco: round(preço × (100 − %) / 100).
export const salePrice = (cents, percent) => Math.round((cents * (100 - percent)) / 100);

// Troca, na própria lista, cada peça em oferta por uma cópia com o preço da oferta (as peças são congeladas).
// Devolve quantos produtos entraram em oferta.
export function applyFlashSales(products, sales) {
  let n = 0;
  products.forEach((p, i) => {
    const sale = sales.find((s) => s.slug === p?.slug);
    if (!sale || p.flashSale || !Array.isArray(p.variants)) return;
    const variants = p.variants.map((v) => (Number.isInteger(v.priceCents)
      ? { ...v, compareAtPriceCents: v.priceCents, priceCents: salePrice(v.priceCents, sale.percent) } : { ...v }));
    const prices = variants.map((v) => v.priceCents).filter(Number.isInteger);
    products[i] = Object.freeze({
      ...p, variants,
      ...(prices.length ? { compareAtPriceCents: p.priceCents, priceCents: Math.min(...prices) } : {}),
      flashSale: { percent: sale.percent, endsAt: sale.endsAt },
    });
    n += 1;
  });
  return n;
}

// "2d 03:15:09" / "03:15:09"; null quando acabou.
export function countdown(endsAt, now = Date.now()) {
  const ms = Date.parse(endsAt) - now;
  if (!(ms > 0)) return null;
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const pad = (x) => String(x).padStart(2, '0');
  const hms = `${pad(Math.floor((s % 86400) / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
  return d ? `${d}d ${hms}` : hms;
}

// Texto vivo do relógio: atualiza a cada segundo enquanto o elemento estiver na página.
export function startCountdown(node, endsAt, prefix = 'Termina em ') {
  const tick = () => {
    const left = countdown(endsAt);
    node.textContent = left ? `${prefix}${left}` : 'Oferta encerrada';
    if (!left || !node.isConnected) { clearInterval(timer); return false; }
    return true;
  };
  const timer = setInterval(tick, 1000);
  node.textContent = `${prefix}${countdown(endsAt) ?? ''}`;
  return timer;
}

export async function loadFlashSales({ supabaseUrl, publishableKey, fetchImpl = fetch, timeoutMs = 2500 }) {
  const origin = String(supabaseUrl ?? '').replace(/\/+$/, '');
  if (!/^https?:\/\/[^\s/]+$/.test(origin) || !publishableKey) return [];
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`${origin}/rest/v1/rpc/store_flash_sales`, {
      method: 'POST',
      headers: { apikey: publishableKey, Authorization: `Bearer ${publishableKey}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: '{}', signal: ctl.signal, cache: 'no-store', credentials: 'omit',
    });
    return res.ok ? parseFlashSales(await res.json()) : [];
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}
