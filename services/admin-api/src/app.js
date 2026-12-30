import {
  HttpError, clearCookie, parseCookies, readJsonBody, safeEqual, send, sessionCookie,
} from './http.js';
import { UpstreamError } from './gotrue.js';
import { SessionStore, randomToken } from './sessions.js';
import { RateLimiter } from './ratelimit.js';
import { shortHash } from './log.js';
import { registerCatalogRoutes } from './catalog.js';
import { registerOperationsRoutes } from './operations.js';
import { registerOrderRoutes } from './orders.js';
import { registerReturnRoutes } from './returns.js';
import { registerShippingRoutes } from './shipping.js';
import { createCorreios } from './correios.js';
import { registerPaymentRoutes } from './payments.js';
import { registerCheckoutRoutes } from './checkout.js';
import { createMercadoPago } from './mercadopago.js';
import { registerLabelRoutes } from './labels.js';
import { createMeusCorreios } from './meuscorreios.js';
import { registerPublicationRoutes } from './publication.js';
import { registerMediaRoutes } from './media.js';
import { registerBannerRoutes } from './banners.js';
import { registerPromotionRoutes } from './promotions.js';
import { registerSiteRoutes } from './site.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const EMAIL_MAX = 254;
const PASSWORD_MAX = 256;
const CODE_RE = /^\d{6}$/;
const PASSWORD_MIN = 12;
const TOKEN_RE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

function clientIp(req, config) {
  if (config.trustProxy) {
    const fwd = String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim();
    if (fwd) return fwd;
  }
  return req.socket?.remoteAddress ?? 'unknown';
}

// Defesa CSRF em camadas: Origin/Referer exato + Sec-Fetch-Site + Content-Type JSON (bloqueia form POST)
// + token sincronizado por sessão (rotas autenticadas) + cookie SameSite=Strict.
function originAllowed(req, config) {
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin') return false;
  const origin = req.headers.origin;
  if (origin) return origin === config.adminOrigin;
  const referer = req.headers.referer;
  if (referer) {
    try {
      return new URL(referer).origin === config.adminOrigin;
    } catch {
      return false;
    }
  }
  return false;
}

export function createApp({ config, gotrue, log, now = Date.now, sessions, limiter, correios }) {
  const carrier = correios !== undefined ? correios : config.correios ? createCorreios(config.correios, { now }) : null;
  const store = sessions ?? new SessionStore({ idleMs: config.idleMs, maxMs: config.maxMs, key: config.sessionKey, now });
  const rl = limiter ?? new RateLimiter({ now });

  const ok = (status, body, extra) => ({ status, body, headers: extra });

  function getSession(req) {
    const value = parseCookies(req.headers.cookie)[config.cookieName];
    const session = value ? store.get(value) : null;
    const id = session ? value.split('.')[0] : null;
    return session ? { id, session } : { id: null, session: null };
  }

  function cookieFor(id) {
    return sessionCookie(config, store.cookieValue(id), config.maxMs);
  }

  function requireCsrf(req, session) {
    if (!safeEqual(String(req.headers['x-csrf-token'] ?? ''), session.csrf)) throw new HttpError(403, 'csrf_failed');
  }

  function upstreamToHttp(e) {
    if (e instanceof UpstreamError) {
      if (e.status === 429) return new HttpError(429, 'rate_limited');
      return new HttpError(502, 'upstream_unavailable');
    }
    return e;
  }

  // Renova o access token pouco antes de expirar; a rotação do refresh token é gravada na sessão.
  async function ensureFresh(id, session) {
    if (session.expiresAt - now() > config.refreshSkewMs) return;
    session.refreshing ??= (async () => {
      try {
        const t = await gotrue.refresh(session.refreshToken);
        if (t.userId !== session.userId) throw new UpstreamError(401, 'user_mismatch');
        session.accessToken = t.accessToken;
        session.refreshToken = t.refreshToken;
        session.expiresAt = t.expiresAt;
        session.aal = t.aal;
      } finally {
        session.refreshing = null;
      }
    })();
    try {
      await session.refreshing;
    } catch (e) {
      // Supabase fora do ar não encerra a sessão; só a recusa do refresh token encerra.
      if (e instanceof UpstreamError && (e.status === 0 || e.status >= 429)) throw upstreamToHttp(e);
      store.destroy(id);
      log('session_refresh_failed', { uid: shortHash(session.userId) });
      throw new HttpError(401, 'session_expired');
    }
  }

  async function requireStaff(id, session, res) {
    await ensureFresh(id, session);
    if (session.aal !== 'aal2') throw new HttpError(403, 'mfa_required');
    let profile;
    try {
      profile = await gotrue.getOwnProfile(session.accessToken, session.userId);
    } catch (e) {
      throw upstreamToHttp(e);
    }
    // Perfil ausente/bloqueado: efeito imediato, mesmo com JWT ainda válido.
    if (!profile || !profile.active) {
      store.destroy(id);
      res.setHeader('Set-Cookie', clearCookie(config));
      log('access_denied_inactive_profile', { uid: shortHash(session.userId) });
      throw new HttpError(403, 'forbidden');
    }
    return profile;
  }

  // Confere o código em cada autenticador confirmado da conta (até 3: celular antigo e novo valem até
  // um deles ser removido). Devolve os tokens e qual autenticador aceitou; código errado em todos = 401.
  async function verifyAnyFactor(accessToken, factors, code) {
    const list = factors.filter((f) => f && f.factor_type === 'totp' && f.status === 'verified' && typeof f.id === 'string').slice(0, 3);
    let lastError = null;
    for (const f of list) {
      try {
        const challengeId = await gotrue.challenge(accessToken, f.id);
        return { tokens: await gotrue.verify(accessToken, f.id, challengeId, code), factorId: f.id };
      } catch (e) {
        if (e instanceof UpstreamError && [400, 401, 422].includes(e.status)) { lastError = e; continue; }
        throw e;
      }
    }
    throw lastError ?? new UpstreamError(422, 'no_factor');
  }

  // ------------------------------------------------------------------ rotas
  const routes = new Map();
  const patternRoutes = [];
  const route = (method, path, def) => {
    if (path.includes(':')) {
      const names = [];
      const re = new RegExp(`^${path.replace(/:([A-Za-z]+)/g, (_, n) => { names.push(n); return '([^/]+)'; })}$`);
      patternRoutes.push({ method, path, re, names, def });
    } else {
      routes.set(`${method} ${path}`, def);
    }
  };
  const matchRoute = (method, path) => {
    const exact = routes.get(`${method} ${path}`);
    if (exact) return { def: exact, params: {} };
    for (const r of patternRoutes) {
      if (r.method !== method) continue;
      const m = r.re.exec(path);
      if (m) return { def: r.def, params: Object.fromEntries(r.names.map((n, i) => [n, decodeURIComponent(m[i + 1])])) };
    }
    return null;
  };
  const pathKnown = (path) => [...routes.keys()].some((k) => k.endsWith(` ${path}`)) || patternRoutes.some((r) => r.re.test(path));

  route('GET', '/api/health', { auth: 'none', handler: async () => ok(200, { ok: true }) });

  route('GET', '/api/auth/session', {
    auth: 'none',
    handler: async ({ req }) => {
      const { session } = getSession(req);
      if (!session) return ok(200, { authenticated: false });
      const stage = session.aal === 'aal2' ? 'active' : session.verifiedFactorId ? 'mfa_challenge' : 'mfa_enroll';
      return ok(200, { authenticated: true, stage, aal: session.aal, csrfToken: session.csrf });
    },
  });

  route('POST', '/api/auth/login', {
    auth: 'none',
    body: true,
    handler: async ({ req, body }) => {
      const email = typeof body.email === 'string' ? body.email.trim() : '';
      const password = typeof body.password === 'string' ? body.password : '';
      if (!email || email.length > EMAIL_MAX || !email.includes('@') || !password || password.length > PASSWORD_MAX) {
        throw new HttpError(400, 'invalid_request');
      }
      const ip = clientIp(req, config);
      const acct = shortHash(email.toLowerCase());
      const { windowMs, loginPerIp, loginPerAccount } = config.limits;
      const byIp = rl.hit(`login:ip:${ip}`, loginPerIp, windowMs);
      const byAcct = rl.hit(`login:acct:${acct}`, loginPerAccount, windowMs);
      if (!byIp.ok || !byAcct.ok) {
        log('login_rate_limited', { ip: shortHash(ip), acct });
        throw Object.assign(new HttpError(429, 'rate_limited'), { retryAfterSec: Math.max(byIp.retryAfterSec ?? 0, byAcct.retryAfterSec ?? 0) });
      }

      let tokens;
      try {
        tokens = await gotrue.signInWithPassword(email, password);
      } catch (e) {
        if (e instanceof UpstreamError && [400, 401, 422].includes(e.status)) {
          log('login_failed', { ip: shortHash(ip), acct });
          throw new HttpError(401, 'invalid_credentials'); // mesma resposta para conta inexistente
        }
        throw upstreamToHttp(e);
      }

      // Conta Auth sem perfil ativo não entra (nem para cadastrar MFA). Resposta idêntica à de senha errada.
      let profile = null;
      try {
        profile = await gotrue.getOwnProfile(tokens.accessToken, tokens.userId);
      } catch (e) {
        await gotrue.logout(tokens.accessToken).catch(() => {});
        throw upstreamToHttp(e);
      }
      if (!profile || !profile.active) {
        await gotrue.logout(tokens.accessToken).catch(() => {});
        log('login_denied_no_active_profile', { ip: shortHash(ip), acct });
        throw new HttpError(401, 'invalid_credentials');
      }

      const previous = getSession(req);
      if (previous.id) store.destroy(previous.id);

      const verified = tokens.factors.find((f) => f.factor_type === 'totp' && f.status === 'verified');
      const csrf = randomToken(32);
      const id = store.create({
        userId: tokens.userId,
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        expiresAt: tokens.expiresAt,
        aal: tokens.aal,
        verifiedFactorId: verified?.id ?? null,
        enrollFactorId: null,
        csrf,
      });
      log('login_password_ok', { uid: shortHash(tokens.userId), ip: shortHash(ip) });
      return ok(200, { stage: verified ? 'mfa_challenge' : 'mfa_enroll', csrfToken: csrf }, { 'Set-Cookie': cookieFor(id) });
    },
  });

  // "Esqueci minha senha": resposta sempre igual, exista a conta ou não.
  route('POST', '/api/auth/recover', {
    auth: 'none',
    body: true,
    handler: async ({ req, body }) => {
      const email = typeof body.email === 'string' ? body.email.trim() : '';
      if (!email || email.length > EMAIL_MAX || !email.includes('@')) throw new HttpError(400, 'invalid_request');
      const ip = clientIp(req, config);
      const acct = shortHash(email.toLowerCase());
      const { windowMs, loginPerIp, loginPerAccount } = config.limits;
      const byIp = rl.hit(`recover:ip:${ip}`, loginPerIp, windowMs);
      const byAcct = rl.hit(`recover:acct:${acct}`, loginPerAccount, windowMs);
      if (!byIp.ok || !byAcct.ok) throw new HttpError(429, 'rate_limited');
      try {
        await gotrue.recover(email, `${config.adminOrigin}/`);
      } catch (e) {
        // Um 4xx/429 do Auth pode depender de a conta existir; não é repassado.
        if (!(e instanceof UpstreamError) || e.status === 0 || e.status >= 500) throw upstreamToHttp(e);
        log('recover_rejected', { acct });
      }
      return ok(200, { ok: true });
    },
  });

  // Define a senha a partir do link de recuperação/convite. O segundo fator, se existir, continua exigido.
  route('POST', '/api/auth/reset', {
    auth: 'none',
    body: true,
    handler: async ({ req, body }) => {
      const token = typeof body.token === 'string' ? body.token : '';
      const password = typeof body.password === 'string' ? body.password : '';
      const code = typeof body.code === 'string' ? body.code.trim() : '';
      if (!TOKEN_RE.test(token) || token.length > 4096 || password.length > PASSWORD_MAX || (code && !CODE_RE.test(code))) {
        throw new HttpError(400, 'invalid_request');
      }
      if (password.length < PASSWORD_MIN) throw new HttpError(400, 'weak_password');
      const ip = clientIp(req, config);
      const { windowMs, loginPerIp, mfaPerUser } = config.limits;
      if (!rl.hit(`reset:ip:${ip}`, loginPerIp, windowMs).ok) throw new HttpError(429, 'rate_limited');

      const expired = (e) => (e instanceof UpstreamError && [400, 401, 403, 404, 422].includes(e.status) ? new HttpError(401, 'invalid_link') : upstreamToHttp(e));
      let user;
      let profile;
      try {
        user = await gotrue.getUser(token);
        profile = await gotrue.getOwnProfile(token, user.userId);
      } catch (e) {
        throw expired(e);
      }
      // Só contas da equipe: conta de cliente da loja não troca senha por aqui.
      if (!profile || !profile.active) throw new HttpError(401, 'invalid_link');

      let access = token;
      const factor = user.factors.find((f) => f.factor_type === 'totp' && f.status === 'verified');
      if (factor) {
        if (!code) throw new HttpError(400, 'mfa_code_required');
        if (!rl.hit(`mfa:uid:${user.userId}`, mfaPerUser, windowMs).ok) throw new HttpError(429, 'rate_limited');
        try {
          access = (await verifyAnyFactor(token, user.factors, code)).tokens.accessToken;
        } catch (e) {
          if (e instanceof UpstreamError && [400, 401, 422].includes(e.status)) throw new HttpError(401, 'invalid_code');
          throw upstreamToHttp(e);
        }
      }
      try {
        await gotrue.updatePassword(access, password);
      } catch (e) {
        if (e instanceof UpstreamError && ['weak_password', 'same_password'].includes(e.code)) throw new HttpError(400, 'weak_password');
        throw expired(e);
      }
      await gotrue.logoutEverywhere(access).catch(() => {});
      store.destroyByUser(user.userId);
      log('password_reset', { uid: shortHash(user.userId) });
      return ok(200, { ok: true });
    },
  });

  route('POST', '/api/auth/mfa/enroll', {
    auth: 'session',
    csrf: true,
    body: true,
    handler: async ({ session }) => {
      if (session.verifiedFactorId || session.aal === 'aal2') throw new HttpError(409, 'factor_already_enrolled');
      let enrolled;
      try {
        enrolled = await gotrue.enrollTotp(session.accessToken, `rmz-${Date.now().toString(36)}-${randomToken(3)}`);
      } catch (e) {
        throw upstreamToHttp(e);
      }
      session.enrollFactorId = enrolled.factorId;
      log('mfa_enroll_started', { uid: shortHash(session.userId) });
      return ok(200, { qrCode: enrolled.qrCode, secret: enrolled.secret, uri: enrolled.uri });
    },
  });

  route('POST', '/api/auth/mfa/verify', {
    auth: 'session',
    csrf: true,
    body: true,
    handler: async ({ id, session, body }) => {
      const code = typeof body.code === 'string' ? body.code.trim() : '';
      if (!CODE_RE.test(code)) throw new HttpError(400, 'invalid_request');
      const factorId = session.verifiedFactorId ?? session.enrollFactorId;
      if (!factorId) throw new HttpError(409, 'no_factor');

      const { windowMs, mfaPerSession, mfaPerUser } = config.limits;
      const bySession = rl.hit(`mfa:sid:${id}`, mfaPerSession, windowMs);
      const byUser = rl.hit(`mfa:uid:${session.userId}`, mfaPerUser, windowMs);
      if (!bySession.ok || !byUser.ok) {
        log('mfa_rate_limited', { uid: shortHash(session.userId) });
        throw Object.assign(new HttpError(429, 'rate_limited'), { retryAfterSec: Math.max(bySession.retryAfterSec ?? 0, byUser.retryAfterSec ?? 0) });
      }

      let tokens;
      let usedFactorId = factorId;
      try {
        if (session.enrollFactorId && !session.verifiedFactorId) {
          const challengeId = await gotrue.challenge(session.accessToken, factorId);
          tokens = await gotrue.verify(session.accessToken, factorId, challengeId, code);
        } else {
          // Entrada normal: vale o código de qualquer autenticador da conta (ex.: celular novo).
          const { factors } = await gotrue.getUser(session.accessToken);
          ({ tokens, factorId: usedFactorId } = await verifyAnyFactor(session.accessToken, factors, code));
        }
      } catch (e) {
        if (e instanceof UpstreamError && [400, 401, 422].includes(e.status)) {
          log('mfa_failed', { uid: shortHash(session.userId) });
          throw new HttpError(401, 'invalid_code');
        }
        throw upstreamToHttp(e);
      }
      if (tokens.userId !== session.userId || tokens.aal !== 'aal2') {
        store.destroy(id);
        throw new HttpError(502, 'upstream_unavailable');
      }

      session.accessToken = tokens.accessToken;
      session.refreshToken = tokens.refreshToken;
      session.expiresAt = tokens.expiresAt;
      session.aal = 'aal2';
      session.verifiedFactorId = usedFactorId;
      session.enrollFactorId = null;
      session.csrf = randomToken(32);
      const newId = store.rotate(id); // novo identificador após o MFA (anti-fixação)
      rl.reset(`mfa:sid:${id}`);
      log('mfa_ok', { uid: shortHash(session.userId) });
      return ok(200, { stage: 'active', aal: 'aal2', csrfToken: session.csrf }, { 'Set-Cookie': cookieFor(newId) });
    },
  });

  // ---------------------------------------------- Minha conta → aplicativo autenticador
  // Para trocar de celular ou de aplicativo: adiciona o novo (confirmado com um código dele) e depois remove
  // o antigo. Regras: só com sessão completa (aal2) e perfil ativo; no máximo 3 autenticadores; nunca remove
  // o último (o painel sempre exige a verificação em duas etapas); remover pede um código de OUTRO
  // autenticador, que continua valendo, e encerra todas as sessões (entrar de novo prova o novo aparelho).
  const MAX_FACTORS = 3;
  const verifiedTotp = (factors) => factors.filter((f) => f && f.factor_type === 'totp' && f.status === 'verified' && typeof f.id === 'string');
  const mfaLimit = (id, session) => {
    const { windowMs, mfaPerSession, mfaPerUser } = config.limits;
    const bySession = rl.hit(`mfa:sid:${id}`, mfaPerSession, windowMs);
    const byUser = rl.hit(`mfa:uid:${session.userId}`, mfaPerUser, windowMs);
    if (!bySession.ok || !byUser.ok) {
      log('mfa_rate_limited', { uid: shortHash(session.userId) });
      throw Object.assign(new HttpError(429, 'rate_limited'), { retryAfterSec: Math.max(bySession.retryAfterSec ?? 0, byUser.retryAfterSec ?? 0) });
    }
  };
  const readCode = (body) => {
    const code = typeof body?.code === 'string' ? body.code.trim() : '';
    if (!CODE_RE.test(code)) throw new HttpError(400, 'invalid_request');
    return code;
  };
  async function verifyWith(session, factorId, code) {
    try {
      const challengeId = await gotrue.challenge(session.accessToken, factorId);
      const tokens = await gotrue.verify(session.accessToken, factorId, challengeId, code);
      if (tokens.userId !== session.userId || tokens.aal !== 'aal2') throw new UpstreamError(502, 'bad_verify_response');
      return tokens;
    } catch (e) {
      if (e instanceof UpstreamError && [400, 401, 422].includes(e.status)) {
        log('mfa_failed', { uid: shortHash(session.userId) });
        throw new HttpError(401, 'invalid_code');
      }
      throw upstreamToHttp(e);
    }
  }
  async function listFactors(session) {
    try {
      return verifiedTotp((await gotrue.getUser(session.accessToken)).factors);
    } catch (e) {
      throw upstreamToHttp(e);
    }
  }
  const publicFactor = (session) => (f, i) => ({
    id: f.id,
    label: `Autenticador ${i + 1}`,
    createdAt: typeof f.created_at === 'string' ? f.created_at : null,
    current: f.id === session.verifiedFactorId,
  });

  route('GET', '/api/auth/mfa/factors', {
    auth: 'staff',
    handler: async ({ session }) => {
      const list = await listFactors(session);
      return ok(200, { factors: list.map(publicFactor(session)), max: MAX_FACTORS, adding: Boolean(session.addFactorId) });
    },
  });

  route('POST', '/api/auth/mfa/factors', {
    auth: 'staff',
    body: true,
    handler: async ({ session }) => {
      const list = await listFactors(session);
      if (list.length >= MAX_FACTORS) throw new HttpError(409, 'too_many_factors');
      // Um cadastro pela metade (QR lido mas não confirmado) é descartado antes de começar outro.
      if (session.addFactorId) await gotrue.unenroll(session.accessToken, session.addFactorId).catch(() => {});
      let enrolled;
      try {
        enrolled = await gotrue.enrollTotp(session.accessToken, `rmz-${Date.now().toString(36)}-${randomToken(3)}`);
      } catch (e) {
        throw upstreamToHttp(e);
      }
      session.addFactorId = enrolled.factorId;
      log('mfa_factor_add_started', { uid: shortHash(session.userId) });
      return ok(200, { qrCode: enrolled.qrCode, secret: enrolled.secret, uri: enrolled.uri });
    },
  });

  route('POST', '/api/auth/mfa/factors/confirm', {
    auth: 'staff',
    body: true,
    handler: async ({ id, session, body }) => {
      const code = readCode(body);
      if (!session.addFactorId) throw new HttpError(409, 'no_factor');
      mfaLimit(id, session);
      const factorId = session.addFactorId;
      const tokens = await verifyWith(session, factorId, code);
      session.accessToken = tokens.accessToken;
      session.refreshToken = tokens.refreshToken;
      session.expiresAt = tokens.expiresAt;
      session.aal = 'aal2';
      session.verifiedFactorId = factorId;
      session.addFactorId = null;
      rl.reset(`mfa:sid:${id}`);
      log('mfa_factor_added', { uid: shortHash(session.userId) });
      return ok(200, { ok: true });
    },
  });

  route('POST', '/api/auth/mfa/factors/cancel', {
    auth: 'staff',
    body: true,
    handler: async ({ session }) => {
      if (session.addFactorId) await gotrue.unenroll(session.accessToken, session.addFactorId).catch(() => {});
      session.addFactorId = null;
      return ok(200, { ok: true });
    },
  });

  route('POST', '/api/auth/mfa/factors/:factorId/remove', {
    auth: 'staff',
    body: true,
    handler: async ({ id, session, body, params, res }) => {
      const code = readCode(body);
      const list = await listFactors(session);
      const target = list.find((f) => f.id === params.factorId);
      if (!target) throw new HttpError(404, 'not_found');
      const others = list.filter((f) => f.id !== target.id);
      if (!others.length) throw new HttpError(409, 'last_factor');
      const keep = typeof body.withFactorId === 'string' ? others.find((f) => f.id === body.withFactorId)
        : others.length === 1 ? others[0] : null;
      if (!keep) throw new HttpError(400, 'choose_factor');
      mfaLimit(id, session);
      const tokens = await verifyWith(session, keep.id, code);
      try {
        await gotrue.unenroll(tokens.accessToken, target.id);
      } catch (e) {
        throw upstreamToHttp(e);
      }
      // Encerra todas as sessões (inclusive esta): quem estiver com o aparelho antigo perde o acesso já.
      await gotrue.logoutEverywhere(tokens.accessToken).catch(() => {});
      store.destroyByUser(session.userId);
      res.setHeader('Set-Cookie', clearCookie(config));
      log('mfa_factor_removed', { uid: shortHash(session.userId) });
      return ok(200, { ok: true, loggedOut: true });
    },
  });

  route('POST', '/api/auth/logout', {
    auth: 'none',
    handler: async ({ req, res }) => {
      const { id, session } = getSession(req);
      if (session) {
        requireCsrf(req, session);
        await ensureFresh(id, session).catch(() => {}); // sessão reaberta precisa de token para revogar
        await gotrue.logout(session.accessToken).catch(() => {});
        store.destroy(id);
        log('logout', { uid: shortHash(session.userId) });
      }
      res.setHeader('Set-Cookie', clearCookie(config));
      return ok(204, undefined);
    },
  });

  // Exemplo de rota protegida: exige sessão + aal2 + perfil ativo (editor/administrador).
  route('GET', '/api/admin/me', {
    auth: 'staff',
    handler: async ({ session, profile }) => ok(200, { userId: session.userId, role: profile.role }),
  });

  registerCatalogRoutes({ route, gotrue, ok, log });
  registerMediaRoutes({ route, gotrue, ok, log, rl, config });
  registerBannerRoutes({ route, gotrue, ok, log, rl, config });
  registerPromotionRoutes({ route, gotrue, ok });
  registerSiteRoutes({ route, gotrue, ok });
  registerPublicationRoutes({ route, gotrue, ok, log, rl, config });
  registerOperationsRoutes({ route, gotrue, ok, log });
  registerOrderRoutes({ route, gotrue, ok, log, labelAvailable: Boolean(config.meusCorreios) });
  registerLabelRoutes({ route, gotrue, ok, log, meusCorreios: config.meusCorreios ? createMeusCorreios(config.meusCorreios) : null });
  registerPaymentRoutes({ route, gotrue, ok, rl, config, clientIp });
  const mercadoPago = config.mercadoPago ? createMercadoPago(config.mercadoPago) : null;
  registerReturnRoutes({ route, gotrue, ok, log, config, mercadoPago, now });
  registerCheckoutRoutes({ route, gotrue, ok, log, rl, config, clientIp, mercadoPago, correios: carrier });
  registerShippingRoutes({ route, gotrue, ok, log, rl, config, correios: carrier, clientIp });

  // ------------------------------------------------------------------ despacho
  return async function handle(req, res) {
    try {
      const path = new URL(req.url ?? '/', 'http://x').pathname;
      const method = req.method ?? 'GET';
      // Rota pública da loja: CORS só para as origens configuradas, sem cookie nem credencial.
      const publicMatch = matchRoute(method === 'OPTIONS' ? (req.headers['access-control-request-method'] ?? '') : method, path);
      const fromStore = Boolean(publicMatch?.def.public) && config.storeOrigins.includes(req.headers.origin);
      if (fromStore) {
        res.setHeader('Access-Control-Allow-Origin', req.headers.origin);
        res.setHeader('Vary', 'Origin');
        if (method === 'OPTIONS') {
          res.writeHead(204, { 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Max-Age': '600' });
          res.end();
          return;
        }
      }
      const matched = matchRoute(method, path);
      if (!matched) {
        const known = pathKnown(path);
        throw new HttpError(known ? 405 : 404, known ? 'method_not_allowed' : 'not_found');
      }
      const { def, params } = matched;

      if (!SAFE_METHODS.has(method) && !(def.webhook || (def.public ? fromStore : originAllowed(req, config)))) throw new HttpError(403, 'origin_not_allowed');
      const body = def.body ? await readJsonBody(req) : undefined;

      let id = null;
      let session = null;
      let profile = null;
      if (def.auth === 'session' || def.auth === 'staff') {
        ({ id, session } = getSession(req));
        if (!session) throw new HttpError(401, 'unauthenticated');
        if (def.csrf !== false && !SAFE_METHODS.has(method)) requireCsrf(req, session);
        if (def.auth === 'staff') {
          profile = await requireStaff(id, session, res);
          if (def.role === 'admin' && profile.role !== 'admin') {
            log('access_denied_role', { uid: shortHash(session.userId) });
            throw new HttpError(403, 'forbidden');
          }
        } else await ensureFresh(id, session);
        // Cookie atualizado: prazo de inatividade e refresh token novo sobrevivem a um reinício.
        if (config.sessionKey) res.setHeader('Set-Cookie', cookieFor(id));
      }

      const out = await def.handler({ req, res, body, id, session, profile, params, query: new URL(req.url ?? '/', 'http://x').searchParams });
      if (out.handled) return; // resposta binária já enviada pelo handler
      send(res, out.status, out.body, out.headers);
    } catch (e) {
      if (e instanceof HttpError) {
        const headers = e.retryAfterSec ? { 'Retry-After': String(e.retryAfterSec) } : {};
        if (!res.headersSent) send(res, e.status, { error: e.code, ...(e.fields ? { fields: e.fields } : {}) }, headers);
        return;
      }
      log('internal_error', { message: String(e?.message ?? e).slice(0, 200) });
      if (!res.headersSent) send(res, 500, { error: 'internal_error' });
    }
  };
}
