/**
 * Busca o endereço pelo CEP no ViaCEP (serviço público e gratuito). Só o CEP sai do navegador.
 * Devolve { street, district, city, state }, ou null se o CEP não existir.
 * Erro de rede/tempo vira AccountError-like { code: 'network' } para a tela avisar sem travar o cadastro.
 */
const clip = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export async function lookupCep(cep, fetchImpl = (...a) => fetch(...a), timeoutMs = 6000) {
  const digits = String(cep ?? '').replace(/\D/g, '');
  if (digits.length !== 8) return null;
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  let data;
  try {
    const res = await fetchImpl(`https://viacep.com.br/ws/${digits}/json/`, { signal: ctrl?.signal, headers: { Accept: 'application/json' } });
    if (res.status === 400) return null;
    if (!res.ok) throw new Error('http');
    data = await res.json();
  } catch {
    throw Object.assign(new Error('network'), { code: 'network' });
  } finally {
    if (timer) clearTimeout(timer);
  }
  if (!data || typeof data !== 'object' || data.erro) return null;
  const state = clip(data.uf, 2).toUpperCase();
  const city = clip(data.localidade, 80);
  if (!/^[A-Z]{2}$/.test(state) || !city) return null;
  return { street: clip(data.logradouro, 120), district: clip(data.bairro, 80), city, state };
}

export const formatCep = (v) => {
  const d = String(v ?? '').replace(/\D/g, '').slice(0, 8);
  return d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d;
};
