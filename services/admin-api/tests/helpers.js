import { createServer, request } from 'node:http';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createGoTrue } from '../src/gotrue.js';
import { SessionStore } from '../src/sessions.js';

export const ORIGIN = 'http://127.0.0.1:5174';
export const GOOD_CODE = '123456';

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
export const fakeJwt = (claims) => `${b64({ alg: 'none', typ: 'JWT' })}.${b64(claims)}.sig`;

export function createClock(start = 1_800_000_000_000) {
  const clock = { t: start, now: () => clock.t, advance: (ms) => { clock.t += ms; } };
  return clock;
}

function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}

// Supabase Auth/Data API simulado: só o suficiente para exercitar a lógica do BFF.
export async function startMockUpstream(clock) {
  const state = {
    users: new Map(), // email -> { id, password, factors: [{id,factor_type,status}] }
    profiles: new Map(), // userId -> { role, active }
    refreshTokens: new Map(), // refresh -> { userId, aal }
    calls: [],
    storage: new Map(), // 'bucket/caminho' -> { buf, mime }
    storageLog: [],
    rest: [], // chamadas à Data API/RPC (exceto user_roles)
    restReply: () => ({ status: 200, data: [] }),
    expiresInSec: 900,
    down: false,
  };
  let seq = 0;

  function issue(user, aal) {
    const refresh = `rt-${++seq}`;
    state.refreshTokens.set(refresh, { userId: user.id, aal });
    const exp = Math.floor(clock.now() / 1000) + state.expiresInSec;
    return {
      access_token: fakeJwt({ sub: user.id, aal, exp }),
      token_type: 'bearer',
      expires_in: state.expiresInSec,
      expires_at: exp,
      refresh_token: refresh,
      user: { id: user.id, factors: user.factors },
    };
  }
  const subOf = (auth) => {
    try { return JSON.parse(Buffer.from(String(auth).replace('Bearer ', '').split('.')[1], 'base64url')).sub; } catch { return null; }
  };

  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const rawBody = Buffer.concat(chunks);
    const isJson = String(req.headers['content-type'] ?? '').includes('json');
    const body = rawBody.length && isJson ? JSON.parse(rawBody.toString()) : {};
    const url = new URL(req.url, 'http://x');
    state.calls.push(`${req.method} ${url.pathname}${url.searchParams.get('grant_type') ? `?${url.searchParams.get('grant_type')}` : ''}`);
    const json = (status, data) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(data === undefined ? '' : JSON.stringify(data));
    };
    if (state.down) return json(503, { error: 'down' });

    if (url.pathname === '/auth/v1/token' && url.searchParams.get('grant_type') === 'password') {
      const u = state.users.get(body.email);
      if (!u || u.password !== body.password) return json(400, { error_code: 'invalid_credentials' });
      return json(200, issue(u, 'aal1'));
    }
    if (url.pathname === '/auth/v1/token' && url.searchParams.get('grant_type') === 'refresh_token') {
      const r = state.refreshTokens.get(body.refresh_token);
      if (!r) return json(400, { error_code: 'refresh_token_not_found' });
      state.refreshTokens.delete(body.refresh_token); // rotação
      const user = [...state.users.values()].find((x) => x.id === r.userId);
      return json(200, issue(user, r.aal));
    }
    const userId = subOf(req.headers.authorization);
    const user = [...state.users.values()].find((x) => x.id === userId);
    if (url.pathname === '/auth/v1/factors' && req.method === 'POST') {
      if (!user) return json(401, { error_code: 'bad_jwt' });
      const f = { id: `f-${++seq}`, factor_type: 'totp', status: 'unverified' };
      user.factors.push(f);
      return json(200, { id: f.id, type: 'totp', totp: { qr_code: 'data:image/svg+xml;utf8,<svg/>', secret: 'JBSWY3DPEHPK3PXP', uri: 'otpauth://totp/x' } });
    }
    const del = url.pathname.match(/^\/auth\/v1\/factors\/([^/]+)$/);
    if (del && req.method === 'DELETE') {
      if (!user) return json(401, { error_code: 'bad_jwt' });
      const claims = JSON.parse(Buffer.from(String(req.headers.authorization).split('.')[1], 'base64url'));
      if (user.factors.some((x) => x.status === 'verified') && claims.aal !== 'aal2') return json(401, { error_code: 'insufficient_aal' });
      const i = user.factors.findIndex((x) => x.id === del[1]);
      if (i < 0) return json(404, { error_code: 'mfa_factor_not_found' });
      user.factors.splice(i, 1);
      return json(200, { id: del[1] });
    }
    const m = url.pathname.match(/^\/auth\/v1\/factors\/([^/]+)\/(challenge|verify)$/);
    if (m && user) {
      const f = user.factors.find((x) => x.id === m[1]);
      if (!f) return json(404, { error_code: 'mfa_factor_not_found' });
      if (m[2] === 'challenge') return json(200, { id: `ch-${++seq}` });
      if (body.code !== (f.code ?? GOOD_CODE)) return json(400, { error_code: 'mfa_verification_failed' });
      f.status = 'verified';
      return json(200, issue(user, 'aal2'));
    }
    if (url.pathname === '/auth/v1/recover') return json(200, {});
    if (url.pathname === '/auth/v1/user') {
      const u = [...state.users.values()].find((x) => x.id === subOf(req.headers.authorization));
      if (!u) return json(401, { error_code: 'bad_jwt' });
      if (req.method === 'PUT') {
        const claims = JSON.parse(Buffer.from(String(req.headers.authorization).split('.')[1], 'base64url'));
        if (u.factors.length && claims.aal !== 'aal2') return json(401, { error_code: 'insufficient_aal' });
        u.password = body.password;
      }
      return json(200, { id: u.id, factors: u.factors });
    }
    if (url.pathname === '/auth/v1/logout') {
      for (const [k, v] of state.refreshTokens) if (v.userId === userId) state.refreshTokens.delete(k);
      return json(204);
    }
    if (url.pathname === '/rest/v1/user_roles') {
      const wanted = (url.searchParams.get('user_id') ?? '').replace('eq.', '');
      if (wanted !== userId) return json(200, []); // RLS: só a própria linha
      const p = state.profiles.get(wanted);
      return json(200, p ? [p] : []);
    }
    if (url.pathname.startsWith('/storage/v1/object/')) {
      const rel = url.pathname.replace('/storage/v1/object/', '');
      const profile = state.profiles.get(userId);
      const isStaff = !!profile?.active;
      state.storageLog.push(`${req.method} ${rel}`);
      if (req.method === 'POST') {
        const [bucket, ...rest] = rel.split('/');
        const path = rest.map(decodeURIComponent).join('/');
        if (!isStaff) return json(403, { error: 'Unauthorized' });
        if (bucket === 'media-public' && profile.role !== 'admin') return json(403, { error: 'Unauthorized' });
        if (bucket !== 'media-private' && bucket !== 'media-public') return json(404, { error: 'Bucket not found' });
        if (state.storage.has(`${bucket}/${path}`)) return json(409, { error: 'Duplicate' });
        state.storage.set(`${bucket}/${path}`, { buf: rawBody, mime: req.headers['content-type'] });
        return json(200, { Key: `${bucket}/${path}` });
      }
      if (req.method === 'GET') {
        let key;
        if (rel.startsWith('public/')) key = rel.slice('public/'.length).split('/').map(decodeURIComponent).join('/');
        else if (rel.startsWith('authenticated/')) { if (!isStaff) return json(403, { error: 'Unauthorized' }); key = rel.slice('authenticated/'.length).split('/').map(decodeURIComponent).join('/'); }
        const f = key && state.storage.get(key);
        if (!f) return json(404, { error: 'not_found' });
        res.writeHead(200, { 'Content-Type': f.mime });
        return res.end(f.buf);
      }
      if (req.method === 'DELETE') {
        const bucket = rel;
        if (!isStaff || (bucket === 'media-public' && profile.role !== 'admin')) return json(403, { error: 'Unauthorized' });
        for (const p of body.prefixes ?? []) state.storage.delete(`${bucket}/${p}`);
        return json(200, []);
      }
    }
    if (url.pathname.startsWith('/rest/v1/')) {
      const entry = { method: req.method, path: url.pathname.replace('/rest/v1/', '') + url.search, body, prefer: req.headers.prefer, sub: userId };
      state.rest.push(entry);
      const r = state.restReply(entry);
      return json(r.status, r.data);
    }
    return json(404, { error: 'not_found' });
  });
  const port = await listen(server);
  state.url = `http://127.0.0.1:${port}`;
  state.close = () => new Promise((r) => server.close(r));
  state.addUser = (email, { password = 'senha-de-teste-123', role = 'editor', active = true, withFactor = false, noProfile = false } = {}) => {
    const id = `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;
    const u = { id, password, factors: withFactor ? [{ id: `f-${++seq}`, factor_type: 'totp', status: 'verified' }] : [] };
    state.users.set(email, u);
    if (!noProfile) state.profiles.set(id, { role, active });
    return u;
  };
  return state;
}

export async function startApp({ env = {}, upstream, clock, logLines = [] }) {
  const config = loadConfig({
    SUPABASE_URL: upstream.url,
    SUPABASE_PUBLISHABLE_KEY: 'pk-test',
    ADMIN_ORIGIN: ORIGIN,
    ...env,
  });
  const gotrue = createGoTrue({ supabaseUrl: config.supabaseUrl, publishableKey: config.publishableKey, timeoutMs: 2000 });
  const sessions = new SessionStore({ idleMs: config.idleMs, maxMs: config.maxMs, key: config.sessionKey, now: clock.now });
  const handler = createApp({ config, gotrue, sessions, now: clock.now, log: (e, f) => logLines.push({ e, ...f }) });
  const server = createServer(handler);
  const port = await listen(server);

  function call(method, path, { body, headers = {}, cookie, csrf, origin = ORIGIN, json = true, raw } = {}) {
    return new Promise((resolve, reject) => {
      const payload = raw ?? (body === undefined ? undefined : JSON.stringify(body));
      const h = { ...headers };
      if (origin) h.Origin = origin;
      if (cookie) h.Cookie = cookie;
      if (csrf) h['X-CSRF-Token'] = csrf;
      if (payload !== undefined && json) h['Content-Type'] = 'application/json';
      if (payload !== undefined) h['Content-Length'] = Buffer.byteLength(payload);
      const req = request({ host: '127.0.0.1', port, path, method, headers: h }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString();
          let parsed = null;
          try { parsed = text ? JSON.parse(text) : null; } catch { parsed = null; }
          resolve({ status: res.statusCode, headers: res.headers, json: parsed, text });
        });
      });
      req.on('error', reject);
      if (payload !== undefined) req.write(payload);
      req.end();
    });
  }

  const cookieOf = (res) => {
    const sc = res.headers['set-cookie']?.[0];
    return sc ? sc.split(';')[0] : null;
  };

  return { call, cookieOf, config, sessions, close: () => new Promise((r) => server.close(r)) };
}
