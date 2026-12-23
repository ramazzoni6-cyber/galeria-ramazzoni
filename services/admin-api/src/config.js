// Configuração do BFF. Lê SOMENTE variáveis de ambiente; nenhum segredo é fixado no código.
// A fase 3 usa apenas a chave PUBLICÁVEL do Supabase (nunca a secret/service_role).
import { createHash } from 'node:crypto';

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

function required(env, key) {
  const value = env[key];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`Variável de ambiente obrigatória ausente: ${key}`);
  }
  return value.trim();
}

function integer(env, key, fallback, { min = 1, max = 1_000_000 } = {}) {
  const raw = env[key];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new Error(`Valor inválido para ${key}: esperado inteiro entre ${min} e ${max}`);
  }
  return n;
}

// O BFF usa SOMENTE a chave publicável. Recusa chave secreta/service_role em qualquer ambiente: se ela
// vazasse pelo código ou por um log, daria acesso total ao banco, contornando RLS.
function assertNotPrivilegedKey(key) {
  if (/^sb_secret_/i.test(key)) throw new Error('SUPABASE_PUBLISHABLE_KEY recebeu uma chave secreta; use a chave publicável.');
  try {
    const part = key.split('.')[1];
    const role = part ? JSON.parse(Buffer.from(part, 'base64url').toString('utf8')).role : null;
    if (role === 'service_role') throw new Error('service_role');
  } catch (e) {
    if (e.message === 'service_role') throw new Error('SUPABASE_PUBLISHABLE_KEY recebeu uma chave service_role; use a chave publicável.');
  }
}

// ADMIN_ENV=production liga travas que impedem subir com configuração de desenvolvimento por engano.
function assertProduction(env, supabaseUrl, adminOrigin, publishableKey) {
  const problems = [];
  if (supabaseUrl.protocol !== 'https:' || LOOPBACK.has(supabaseUrl.hostname)) problems.push('SUPABASE_URL deve ser https e não pode ser localhost');
  if (adminOrigin.protocol !== 'https:' || LOOPBACK.has(adminOrigin.hostname)) problems.push('ADMIN_ORIGIN deve ser https e não pode ser localhost');
  if (/PLACEHOLDER|^$/i.test(publishableKey)) problems.push('SUPABASE_PUBLISHABLE_KEY ainda é o valor de exemplo');
  if (env.ADMIN_TRUST_PROXY !== 'true' && env.ADMIN_TRUST_PROXY !== 'false') problems.push('defina ADMIN_TRUST_PROXY explicitamente (true só atrás de proxy confiável)');
  if (env.ADMIN_COOKIE_SECURE === 'false') problems.push('ADMIN_COOKIE_SECURE não pode ser false');
  if (problems.length) throw new Error(`Configuração de produção inválida: ${problems.join('; ')}.`);
}

const PRODUCTION_STORE_ORIGINS = 'https://ramazzoni.com.br,https://www.ramazzoni.com.br,https://fancy-sound-d983.dherikjcamargo.workers.dev';

export function loadConfig(env = process.env) {
  const supabaseUrl = new URL(required(env, 'SUPABASE_URL'));
  // Credenciais só trafegam em claro para loopback (desenvolvimento).
  if (supabaseUrl.protocol !== 'https:' && !LOOPBACK.has(supabaseUrl.hostname)) {
    throw new Error('SUPABASE_URL deve usar https (http só é aceito em localhost).');
  }

  const adminOrigin = new URL(required(env, 'ADMIN_ORIGIN'));
  if (adminOrigin.protocol !== 'https:' && !LOOPBACK.has(adminOrigin.hostname)) {
    throw new Error('ADMIN_ORIGIN deve usar https (http só é aceito em localhost).');
  }

  const publishableKey = required(env, 'SUPABASE_PUBLISHABLE_KEY');
  assertNotPrivilegedKey(publishableKey);
  const production = env.ADMIN_ENV === 'production';
  if (production) assertProduction(env, supabaseUrl, adminOrigin, publishableKey);

  const secureByOrigin = adminOrigin.protocol === 'https:';
  const cookieSecure = env.ADMIN_COOKIE_SECURE ? env.ADMIN_COOKIE_SECURE === 'true' : secureByOrigin;
  if (secureByOrigin && !cookieSecure) {
    throw new Error('Com ADMIN_ORIGIN https, o cookie de sessão deve ser Secure.');
  }

  // Loja que pode cotar frete (CORS). Várias origens separadas por vírgula; em produção, a loja publicada.
  // A primeira é para onde o Mercado Pago devolve o cliente; o endereço antigo continua aceito.
  const storeOrigins = String(env.STORE_ORIGIN ?? (env.ADMIN_ENV === 'production' ? PRODUCTION_STORE_ORIGINS : '')).split(',').map((s) => s.trim()).filter(Boolean).map((s) => new URL(s).origin);
  // Correios: só liga com as três credenciais.
  // Espaço ou quebra de linha colados junto com o valor fariam o login ser recusado (401).
  const [cUser, cCode, cCard] = [env.CORREIOS_USER, env.CORREIOS_ACCESS_CODE, env.CORREIOS_POSTCARD].map((v) => (v ?? '').trim());
  const correios = cUser && cCode && cCard
    ? Object.freeze({
      url: new URL(env.CORREIOS_API_URL || 'https://api.correios.com.br').origin,
      user: cUser, accessCode: cCode, postCard: cCard,
    })
    : null;

  // MeusCorreios (etiquetas): liga com token e cartão de postagem.
  const meusCorreios = env.MEUSCORREIOS_TOKEN && /^\d{5,15}$/.test(env.MEUSCORREIOS_CARD ?? '')
    ? Object.freeze({
      url: (env.MEUSCORREIOS_URL || 'https://meuscorreios.app/rest').replace(/\/+$/, ''),
      token: env.MEUSCORREIOS_TOKEN, card: Number(env.MEUSCORREIOS_CARD), sender: Number(env.MEUSCORREIOS_SENDER || 1),
    })
    : null;

  // Mercado Pago (compra na loja): liga só com o access token, o segredo do aviso (webhook) e a chave que
  // autoriza a confirmação no banco (a mesma gravada com private.set_gateway_key).
  const mercadoPago = env.MP_ACCESS_TOKEN && env.MP_WEBHOOK_SECRET && String(env.PAYMENT_DB_KEY ?? '').length >= 32
    ? Object.freeze({
      apiUrl: new URL(env.MP_API_URL || 'https://api.mercadopago.com').origin, accessToken: env.MP_ACCESS_TOKEN, webhookSecret: env.MP_WEBHOOK_SECRET, dbKey: env.PAYMENT_DB_KEY,
      publicApiUrl: new URL(env.PUBLIC_API_URL || (env.ADMIN_ENV === 'production' ? 'https://galeria-ramazzoni.onrender.com' : 'http://127.0.0.1:3001')).origin,
    })
    : null;

  // Chave que cifra a sessão no cookie para ela sobreviver a reinícios. Sem a chave, fica só na memória.
  const secret = String(env.ADMIN_SESSION_SECRET ?? '');
  if (secret && secret.length < 32) throw new Error('ADMIN_SESSION_SECRET precisa de 32 caracteres ou mais');
  const sessionKey = secret ? createHash('sha256').update(secret).digest() : null;

  return Object.freeze({
    sessionKey,
    mercadoPago,
    meusCorreios,
    storeOrigins: Object.freeze(storeOrigins),
    correios,
    host: env.ADMIN_API_HOST || '127.0.0.1',
    port: integer(env, 'ADMIN_API_PORT', 3001, { min: 1, max: 65535 }),
    supabaseUrl: supabaseUrl.origin,
    production,
    publishableKey,
    adminOrigin: adminOrigin.origin,
    cookieSecure,
    // Prefixo __Host- exige Secure + Path=/ + sem Domain: só em produção/HTTPS.
    cookieName: cookieSecure ? '__Host-rmz_sid' : 'rmz_sid',
    trustProxy: env.ADMIN_TRUST_PROXY === 'true',
    // ADMIN_SECURITY §7.7 (parâmetros iniciais a homologar): 30 min de inatividade, 8 h de duração máxima.
    idleMs: integer(env, 'ADMIN_SESSION_IDLE_MS', 30 * 60_000, { min: 1000 }),
    maxMs: integer(env, 'ADMIN_SESSION_MAX_MS', 8 * 3_600_000, { min: 1000 }),
    refreshSkewMs: 60_000,
    upstreamTimeoutMs: integer(env, 'ADMIN_UPSTREAM_TIMEOUT_MS', 8000, { min: 100 }),
    limits: Object.freeze({
      windowMs: integer(env, 'ADMIN_RL_WINDOW_MS', 15 * 60_000, { min: 1000 }),
      loginPerIp: integer(env, 'ADMIN_RL_LOGIN_IP', 30),
      loginPerAccount: integer(env, 'ADMIN_RL_LOGIN_ACCOUNT', 5),
      mfaPerSession: integer(env, 'ADMIN_RL_MFA_SESSION', 5),
      mfaPerUser: integer(env, 'ADMIN_RL_MFA_USER', 10),
      uploadPerUser: integer(env, 'ADMIN_RL_UPLOAD_USER', 60),
      quotePerClient: integer(env, 'ADMIN_RL_QUOTE', 30),
      checkoutPerClient: integer(env, 'ADMIN_RL_CHECKOUT', 20),
      webhookPerClient: integer(env, 'ADMIN_RL_WEBHOOK', 300),
      publishPerUser: integer(env, 'ADMIN_RL_PUBLISH_USER', 60),
    }),
  });
}
