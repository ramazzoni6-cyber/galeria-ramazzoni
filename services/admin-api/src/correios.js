// Cliente das APIs dos Correios (CWS) para contrato: token, preço e prazo nacionais.
// As credenciais vêm do ambiente do servidor e nunca vão para o navegador, o banco ou os logs.
// ponytail: o nome do campo do token e o `pcFinal` não puderam ser conferidos no manual oficial;
// confirmar no primeiro teste com o contrato real.

const TIMEOUT_MS = 8000;
const TOKEN_MS = 50 * 60_000;

export function createCorreios({ url, user, accessCode, postCard }, { fetchImpl = fetch, now = Date.now } = {}) {
  let token = null;
  let expiresAt = 0;

  async function call(path, init) {
    const res = await fetchImpl(`${url}${path}`, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw Object.assign(new Error(`correios_${res.status}`), { status: res.status });
    return data;
  }

  async function bearer() {
    if (token && now() < expiresAt) return token;
    // Prefixo próprio no erro: no log, separa recusa do login (token) de recusa do serviço (preço/prazo).
    const data = await call('/token/v1/autentica/cartaopostagem', {
      method: 'POST',
      headers: { Authorization: `Basic ${Buffer.from(`${user}:${accessCode}`).toString('base64')}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ numero: postCard }),
    }).catch((e) => { throw Object.assign(new Error(`correios_token_${e.status ?? 'fail'}`), { status: e.status }); });
    if (typeof data?.token !== 'string') throw new Error('correios_bad_token');
    token = data.token;
    expiresAt = now() + TOKEN_MS;
    return token;
  }

  async function get(path) {
    try {
      return await call(path, { headers: { Authorization: `Bearer ${await bearer()}` } });
    } catch (e) {
      if (e.status === 401) token = null;
      throw e;
    }
  }

  return {
    // { priceCents, days } de um serviço; lança se os Correios não responderem com um preço.
    async quote(serviceCode, { originCep, destinationCep, weightG, lengthCm, widthCm, heightCm }) {
      const route = { cepOrigem: originCep, cepDestino: destinationCep };
      const price = await get(`/preco/v1/nacional/${serviceCode}?${new URLSearchParams({
        ...route, psObjeto: weightG, tpObjeto: 2, comprimento: lengthCm, largura: widthCm, altura: heightCm,
      })}`);
      const priceCents = Math.round(Number(String(price?.pcFinal ?? '').replace(/\./g, '').replace(',', '.')) * 100);
      if (!Number.isFinite(priceCents) || priceCents <= 0) throw new Error('correios_no_price');
      // Prazo é informação extra: se falhar, o preço continua valendo.
      const term = await get(`/prazo/v1/nacional/${serviceCode}?${new URLSearchParams(route)}`).catch(() => null);
      return { priceCents, days: Number.isInteger(term?.prazoEntrega) ? term.prazoEntrega : null };
    },
  };
}
