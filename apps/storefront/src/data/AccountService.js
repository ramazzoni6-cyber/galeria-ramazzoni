/**
 * Conta do cliente (Fase 11): Supabase Auth + RPCs `account_*`, com a chave PUBLICÁVEL.
 * O cliente nunca acessa tabelas; cada RPC filtra pelo próprio usuário no banco.
 * Só o refresh token fica no navegador (localStorage); o access token vive em memória.
 * A CSP sem scripts externos e a interface sem innerHTML são o que protege esse token.
 */

const STORE_KEY = 'rmz_account';
const OAUTH_KEY = 'rmz_oauth';
const OAUTH_MAX_MS = 15 * 60_000;
const FRESH_LOGIN_MS = 10 * 60_000; // excluir a conta pelo Google exige ter entrado há pouco
const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export function accountConfig(env) {
  const url = String(env.VITE_SUPABASE_URL ?? '').replace(/\/+$/, '');
  const key = String(env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '');
  const privacyUrl = String(env.VITE_PRIVACY_URL ?? '');
  // Sem política de privacidade publicada a conta não liga: a loja passa a guardar dados pessoais.
  if (!/^https?:\/\/[^\s/]+$/.test(url) || !key || !/^(https:\/\/[^\s]+|\/[^\s/][^\s]*)$/.test(privacyUrl)) return null;
  return { url, key, privacyUrl };
}

export class AccountError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

/** Lê o retorno dos links de e-mail (#access_token=...&type=...). */
export function parseAuthHash(hash) {
  const p = new URLSearchParams(String(hash ?? '').replace(/^#/, ''));
  if (p.get('error') || p.get('error_code')) return { type: 'error' };
  const accessToken = p.get('access_token');
  const type = p.get('type');
  if (!accessToken || !['signup', 'recovery'].includes(type)) return null;
  return { type, accessToken };
}

/**
 * Volta do login com Google (fluxo PKCE: ?code=...). Só vale se ESTE navegador começou o login
 * (pending), o que impede alguém de mandar um link que conecte a pessoa na conta de outro.
 */
export function parseOAuthReturn(search, hash, pending) {
  if (!pending) return null;
  const q = new URLSearchParams(String(search ?? ''));
  const h = new URLSearchParams(String(hash ?? '').replace(/^#/, ''));
  if (q.get('error') || h.get('error')) return { error: true };
  const code = q.get('code');
  return code && /^[\w-]{8,200}$/.test(code) ? { code } : null;
}

/** Como a pessoa pode confirmar a exclusão: com a senha (conta com e-mail) e/ou entrando de novo com o Google. */
export function deleteOptions(user, now = Date.now()) {
  const providers = Array.isArray(user?.app_metadata?.providers) ? user.app_metadata.providers : [];
  const google = providers.includes('google');
  const last = Date.parse(user?.last_sign_in_at ?? '');
  return {
    password: providers.includes('email') || !providers.length,
    google,
    googleFresh: google && Number.isFinite(last) && now - last >= 0 && now - last < FRESH_LOGIN_MS,
  };
}

export class AccountService {
  constructor({ url, key }, { fetchImpl, storage, session, redirectTo } = {}) {
    this.url = url;
    this.key = key;
    this.fetch = fetchImpl ?? ((...a) => fetch(...a));
    this.storage = storage ?? window.localStorage;
    this.session = session ?? globalThis.sessionStorage ?? null; // só o login com Google usa
    this.redirectTo = redirectTo ?? '';
    this.accessToken = null;
    this.expiresAt = 0;
  }

  async request(path, { method = 'POST', body, token } = {}) {
    let res;
    try {
      res = await this.fetch(`${this.url}${path}`, {
        method,
        headers: { apikey: this.key, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new AccountError('network');
    }
    const data = await res.json().catch(() => null);
    if (res.ok) return data;
    if (res.status === 429) throw new AccountError('rate_limited');
    const code = data?.error_code ?? data?.message ?? data?.error ?? '';
    throw new AccountError(typeof code === 'string' && code ? code : `http_${res.status}`);
  }

  hasSession() {
    return Boolean(this.storage.getItem(STORE_KEY));
  }

  setSession(data) {
    this.accessToken = data.access_token;
    this.expiresAt = Date.now() + (Number(data.expires_in) || 0) * 1000;
    this.storage.setItem(STORE_KEY, data.refresh_token);
  }

  clearSession() {
    this.accessToken = null;
    this.expiresAt = 0;
    this.storage.removeItem(STORE_KEY);
  }

  async token() {
    if (this.accessToken && Date.now() < this.expiresAt - 30_000) return this.accessToken;
    const refresh = this.storage.getItem(STORE_KEY);
    if (!refresh) throw new AccountError('signed_out');
    try {
      this.setSession(await this.request('/auth/v1/token?grant_type=refresh_token', { body: { refresh_token: refresh } }));
    } catch (e) {
      if (e.code === 'network' || e.code === 'rate_limited') throw e;
      this.clearSession();
      throw new AccountError('signed_out');
    }
    return this.accessToken;
  }

  query() {
    return this.redirectTo ? `?redirect_to=${encodeURIComponent(this.redirectTo)}` : '';
  }

  signUp(email, password) {
    return this.request(`/auth/v1/signup${this.query()}`, { body: { email, password } });
  }

  async signIn(email, password) {
    this.setSession(await this.request('/auth/v1/token?grant_type=password', { body: { email, password } }));
  }

  requestPasswordReset(email) {
    return this.request(`/auth/v1/recover${this.query()}`, { body: { email } });
  }

  // Usa o token do link de recuperação sem abrir sessão: depois a pessoa entra com a senha nova.
  setPasswordFromRecovery(recoveryToken, password) {
    return this.request('/auth/v1/user', { method: 'PUT', body: { password }, token: recoveryToken });
  }

  // O botão do Google só aparece depois que o login com Google for ligado no Supabase.
  googleEnabled() {
    this.googleCheck ??= this.request('/auth/v1/settings', { method: 'GET' })
      .then((s) => s?.external?.google === true, () => { this.googleCheck = null; return false; });
    return this.googleCheck;
  }

  hasPendingGoogle() {
    return Boolean(this.session?.getItem(OAUTH_KEY));
  }

  cancelGoogle() {
    this.session.removeItem(OAUTH_KEY);
  }

  // Leva ao Google. O segredo (verifier) fica só nesta aba; o Supabase recebe apenas o resumo dele.
  // after: o que fazer na volta (ex.: 'delete' = continuar a exclusão da conta).
  async startGoogle(go = (u) => window.location.assign(u), after = '') {
    const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
    const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    this.session.setItem(OAUTH_KEY, JSON.stringify({ verifier, at: Date.now(), after: after === 'delete' ? 'delete' : '' }));
    const q = new URLSearchParams({ provider: 'google', code_challenge: challenge, code_challenge_method: 's256' });
    if (this.redirectTo) q.set('redirect_to', this.redirectTo);
    go(`${this.url}/auth/v1/authorize?${q}`);
  }

  async finishGoogle(code) {
    let pending = null;
    try { pending = JSON.parse(this.session.getItem(OAUTH_KEY)); } catch { pending = null; }
    this.cancelGoogle(); // cada código vale uma vez
    if (!pending?.verifier || !(Date.now() - pending.at < OAUTH_MAX_MS)) throw new AccountError('oauth_expired');
    this.setSession(await this.request('/auth/v1/token?grant_type=pkce', { body: { auth_code: code, code_verifier: pending.verifier } }));
    return pending.after ?? '';
  }

  async getUser() {
    return this.request('/auth/v1/user', { method: 'GET', token: await this.token() });
  }

  async signOut() {
    try {
      await this.request('/auth/v1/logout?scope=local', { token: await this.token() });
    } catch {
      // Sair sempre funciona neste aparelho, mesmo sem rede.
    }
    this.clearSession();
  }

  async rpc(name, args = {}) {
    return this.request(`/rest/v1/rpc/${name}`, { body: args, token: await this.token() });
  }

  load() {
    return this.rpc('account_get');
  }

  saveProfile({ name, phone, acceptPrivacy }) {
    return this.rpc('account_save_profile', { p_name: name, p_phone: phone, p_accept_privacy: Boolean(acceptPrivacy) });
  }

  saveAddress(a) {
    return this.rpc('account_save_address', {
      p_id: a.id ?? null, p_recipient: a.recipient, p_cep: a.cep.replace(/\D/g, ''), p_street: a.street, p_number: a.number,
      p_complement: a.complement, p_district: a.district, p_city: a.city, p_state: a.state,
    });
  }

  deleteAddress(id) {
    return this.rpc('account_delete_address', { p_id: id });
  }

  // Pede o cancelamento (antes do envio) ou a devolução (até 7 dias da entrega). Quem decide o tipo é o banco.
  requestReturn(number, reason) {
    return this.rpc('account_request_return', { p_number: number, p_reason: reason });
  }

  async deleteAccount() {
    await this.rpc('account_delete');
    this.clearSession();
  }
}
