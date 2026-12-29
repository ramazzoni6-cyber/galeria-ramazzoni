// Cliente mínimo do Supabase Auth (GoTrue) e da Data API, só com `fetch` (sem dependências).
// Usa exclusivamente a chave publicável. O token do USUÁRIO é propagado nas chamadas, de modo que
// RLS e o nível de garantia (aal) continuam valendo no banco.

export class UpstreamError extends Error {
  constructor(status, code, detail = null, msg = null) {
    super(`upstream_${status}_${code ?? ''}`);
    this.status = status; // 0 = falha de rede/timeout
    this.code = code ?? null;
    this.msg = msg; // mensagem curta das RPCs (ex.: product_archived); só usada contra lista fixa
    this.detail = detail; // só PostgREST `details` (códigos de validação das RPCs); nunca devolvido cru ao cliente
  }
}

export function decodeJwtClaims(token) {
  try {
    const part = String(token).split('.')[1];
    return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

function normalizeTokens(body) {
  const claims = decodeJwtClaims(body?.access_token);
  if (!claims || typeof claims.sub !== 'string' || typeof body.refresh_token !== 'string') {
    throw new UpstreamError(502, 'bad_token_response');
  }
  const expiresAt = typeof body.expires_at === 'number'
    ? body.expires_at * 1000
    : typeof claims.exp === 'number' ? claims.exp * 1000 : 0;
  return {
    accessToken: body.access_token,
    refreshToken: body.refresh_token,
    expiresAt,
    userId: claims.sub,
    aal: claims.aal === 'aal2' ? 'aal2' : 'aal1',
    factors: Array.isArray(body.user?.factors) ? body.user.factors : [],
  };
}

export function createGoTrue({ supabaseUrl, publishableKey, timeoutMs, storageTimeoutMs = 30_000, fetchImpl = fetch }) {
  async function call(path, { method = 'GET', token, body, headers: extra } = {}) {
    let res;
    try {
      res = await fetchImpl(`${supabaseUrl}${path}`, {
        method,
        headers: {
          apikey: publishableKey,
          Authorization: `Bearer ${token ?? publishableKey}`,
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...extra,
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new UpstreamError(0, 'network');
    }
    let data = null;
    if (res.status !== 204) {
      try {
        data = await res.json();
      } catch {
        data = null;
      }
    }
    if (!res.ok) {
      const code = data?.error_code ?? data?.code ?? data?.error ?? null;
      throw new UpstreamError(res.status, typeof code === 'string' ? code : null, typeof data?.details === 'string' ? data.details : null, typeof data?.message === 'string' ? data.message.slice(0, 80) : null);
    }
    return data;
  }

  // Storage com o token do USUÁRIO (políticas de bucket + aal2 valem no banco). Binário, sem upsert.
  async function storage(path, { method = 'GET', token, body, contentType, cacheControl } = {}) {
    let res;
    try {
      res = await fetchImpl(`${supabaseUrl}/storage/v1/${path}`, {
        method,
        headers: {
          apikey: publishableKey,
          Authorization: `Bearer ${token ?? publishableKey}`,
          ...(contentType ? { 'Content-Type': contentType, 'x-upsert': 'false' } : {}),
          ...(cacheControl ? { 'cache-control': cacheControl } : {}),
        },
        body,
        signal: AbortSignal.timeout(storageTimeoutMs),
      });
    } catch {
      throw new UpstreamError(0, 'network');
    }
    if (!res.ok) {
      let code = null;
      try { code = (await res.json())?.error ?? null; } catch { /* corpo não-JSON */ }
      throw new UpstreamError(res.status, typeof code === 'string' ? code : null);
    }
    return { buffer: Buffer.from(await res.arrayBuffer()), contentType: res.headers.get('content-type') ?? 'application/octet-stream' };
  }
  const objectPath = (p) => p.split('/').map(encodeURIComponent).join('/');

  return {
    async storageUpload(accessToken, bucket, path, bytes, contentType) {
      // Arquivos públicos nunca são sobrescritos (x-upsert false + pasta nova a cada versão): o navegador
      // e a CDN podem guardá-los por 1 ano, sem baixar de novo a cada visita.
      const cacheControl = bucket === 'media-public' ? 'max-age=31536000' : undefined;
      await storage(`object/${bucket}/${objectPath(path)}`, { method: 'POST', token: accessToken, body: bytes, contentType, cacheControl });
    },
    // token null = leitura pública (bucket público).
    async storageDownload(accessToken, bucket, path) {
      return storage(accessToken ? `object/authenticated/${bucket}/${objectPath(path)}` : `object/public/${bucket}/${objectPath(path)}`, { token: accessToken ?? undefined });
    },
    async storageRemove(accessToken, bucket, paths) {
      await storage(`object/${bucket}`, { method: 'DELETE', token: accessToken, body: JSON.stringify({ prefixes: paths }), contentType: 'application/json' });
    },
    async signInWithPassword(email, password) {
      return normalizeTokens(await call('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password } }));
    },
    async refresh(refreshToken) {
      return normalizeTokens(await call('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: refreshToken } }));
    },
    async enrollTotp(accessToken, friendlyName) {
      const d = await call('/auth/v1/factors', { method: 'POST', token: accessToken, body: { factor_type: 'totp', friendly_name: friendlyName } });
      if (!d?.id || !d?.totp) throw new UpstreamError(502, 'bad_enroll_response');
      // A API devolve o SVG cru; a tela só aceita data: URI (dentro de <img> o SVG não executa script).
      let qr = d.totp.qr_code ?? null;
      if (typeof qr === 'string' && /^\s*<(\?xml|svg)/.test(qr)) qr = `data:image/svg+xml;base64,${Buffer.from(qr).toString('base64')}`;
      return { factorId: d.id, qrCode: qr, secret: d.totp.secret ?? null, uri: d.totp.uri ?? null };
    },
    async challenge(accessToken, factorId) {
      const d = await call(`/auth/v1/factors/${encodeURIComponent(factorId)}/challenge`, { method: 'POST', token: accessToken, body: {} });
      if (!d?.id) throw new UpstreamError(502, 'bad_challenge_response');
      return d.id;
    },
    async verify(accessToken, factorId, challengeId, code) {
      return normalizeTokens(await call(`/auth/v1/factors/${encodeURIComponent(factorId)}/verify`, {
        method: 'POST', token: accessToken, body: { challenge_id: challengeId, code },
      }));
    },
    // Remove um autenticador (exige token aal2 quando a conta já tem autenticador confirmado).
    async unenroll(accessToken, factorId) {
      await call(`/auth/v1/factors/${encodeURIComponent(factorId)}`, { method: 'DELETE', token: accessToken });
    },
    // Data API (PostgREST) e RPC com o token do USUÁRIO: RLS, GRANT de coluna e aal2 valem no banco.
    // `rows` pede a representação de volta (insert/update); update sem linha afetada devolve [].
    async rest(accessToken, method, path, body, { rows = false, upsertOn } = {}) {
      const prefer = [rows ? 'return=representation' : 'return=minimal', upsertOn ? 'resolution=merge-duplicates' : null].filter(Boolean).join(',');
      return call(`/rest/v1/${path}`, { method, token: accessToken, body, headers: { Prefer: prefer } });
    },
    async rpc(accessToken, name, args) {
      return call(`/rest/v1/rpc/${name}`, { method: 'POST', token: accessToken, body: args });
    },
    async recover(email, redirectTo) {
      await call(`/auth/v1/recover?redirect_to=${encodeURIComponent(redirectTo)}`, { method: 'POST', body: { email } });
    },
    async getUser(accessToken) {
      const d = await call('/auth/v1/user', { token: accessToken });
      if (typeof d?.id !== 'string') throw new UpstreamError(502, 'bad_user_response');
      return { userId: d.id, factors: Array.isArray(d.factors) ? d.factors : [] };
    },
    async updatePassword(accessToken, password) {
      await call('/auth/v1/user', { method: 'PUT', token: accessToken, body: { password } });
    },
    async logoutEverywhere(accessToken) {
      await call('/auth/v1/logout?scope=global', { method: 'POST', token: accessToken, body: {} });
    },
    async logout(accessToken) {
      await call('/auth/v1/logout?scope=local', { method: 'POST', token: accessToken, body: {} });
    },
    // Perfil do próprio usuário (RLS permite ler apenas a própria linha). null = sem perfil.
    async getOwnProfile(accessToken, userId) {
      const rows = await call(`/rest/v1/user_roles?select=role,active&user_id=eq.${encodeURIComponent(userId)}`, { token: accessToken });
      const row = Array.isArray(rows) ? rows[0] : null;
      return row && typeof row.role === 'string' ? { role: row.role, active: row.active === true } : null;
    },
  };
}
