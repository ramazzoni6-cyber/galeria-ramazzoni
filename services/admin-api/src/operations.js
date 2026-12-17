import { HttpError } from './http.js';
import { UpstreamError } from './gotrue.js';
import { shortHash } from './log.js';
import { parseBody, requireUuid, t } from './validate.js';

// Fase 7 — estações da galeria, usuários (perfil/ativo) e consulta à auditoria.
// Estações: leitura para a equipe; escrita só administrador (RPC set_exhibition). Usuários e auditoria:
// somente administrador com MFA, no banco (RPC list_staff, set_user_role, RLS de audit_logs).
// Criar contas continua fora do painel (exige chave de serviço, que o BFF não usa).

const COLOR_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const ACTION_RE = /^[a-z_]{1,80}$/;

function dataError(e) {
  if (!(e instanceof UpstreamError)) return e;
  if (e.status === 0 || e.status >= 500) return new HttpError(502, 'upstream_unavailable');
  if (e.status === 429) return new HttpError(429, 'rate_limited');
  if (e.status === 401) return new HttpError(401, 'session_expired');
  if (e.code === '42501' && e.msg === 'cannot_change_own_role') return new HttpError(409, 'cannot_change_own_role');
  if (e.status === 403 || e.code === '42501') return new HttpError(403, 'forbidden');
  if (e.code === 'P0002') return new HttpError(404, 'not_found');
  if (e.code === '22023') return new HttpError(422, 'validation_failed');
  return new HttpError(502, 'upstream_unavailable');
}

export function registerOperationsRoutes({ route, gotrue, ok, log }) {
  const def = (method, path, auth, role, spec) => route(method, path, {
    auth, ...(role ? { role } : {}), ...(spec.body ? { body: true } : {}),
    handler: async (ctx) => {
      try {
        return await spec.handler(ctx);
      } catch (e) {
        throw dataError(e);
      }
    },
  });
  const audit = (event, ctx, extra = {}) => log(event, { uid: shortHash(ctx.session.userId), ...extra });
  const station = (v) => {
    const n = Number(v);
    if (!/^[1-5]$/.test(String(v))) throw new HttpError(400, 'invalid_id', ['station']);
    return n;
  };

  // ---- estações ---------------------------------------------------------------------------------
  def('GET', '/api/admin/stations', 'staff', null, {
    handler: async ({ session }) => {
      const tk = session.accessToken;
      const rows = await gotrue.rest(tk, 'GET', 'gallery_exhibitions?select=station,product_id,color_id,active,updated_at,products(slug)&order=station.asc');
      const visible = new Set((await gotrue.rest(tk, 'GET', 'public_gallery?select=station') ?? []).map((r) => r.station));
      // Sempre as 5 estações: a que nunca foi configurada aparece vazia (a linha só nasce ao salvar).
      const byStation = new Map((rows ?? []).map((r) => [r.station, r]));
      return ok(200, {
        stations: [1, 2, 3, 4, 5].map((n) => {
          const r = byStation.get(n);
          return r
            ? { station: n, productId: r.product_id, productSlug: r.products?.slug ?? null, colorId: r.color_id, active: r.active, visible: visible.has(n), updatedAt: r.updated_at }
            : { station: n, productId: null, productSlug: null, colorId: null, active: false, visible: false, updatedAt: null };
        }),
      });
    },
  });

  def('PUT', '/api/admin/stations/:station', 'staff', 'admin', {
    body: true,
    handler: async (ctx) => {
      const n = station(ctx.params.station);
      const b = parseBody(ctx.body, {
        productId: t.uuid({ nullable: true }),
        colorId: t.str({ min: 1, max: 40, re: COLOR_RE, nullable: true }),
        active: t.bool(),
      }, { required: ['productId', 'colorId', 'active'] });
      if (b.active && (!b.productId || !b.colorId)) throw new HttpError(422, 'validation_failed', ['productId', 'colorId']);
      const tk = ctx.session.accessToken;
      if (b.productId && b.colorId) {
        const found = await gotrue.rest(tk, 'GET', `product_variants?product_id=eq.${b.productId}&color_id=eq.${encodeURIComponent(b.colorId)}&active=eq.true&select=id&limit=1`);
        if (!Array.isArray(found) || !found.length) throw new HttpError(422, 'validation_failed', ['colorId']);
      }
      await gotrue.rpc(tk, 'set_exhibition', { p_station: n, p_product_id: b.productId, p_color_id: b.colorId, p_active: b.active });
      const pub = await gotrue.rest(tk, 'GET', `public_gallery?station=eq.${n}&select=station`);
      audit('station_set', ctx, { station: n, active: b.active });
      // `visible` = a loja realmente mostra a estação (produto publicado, cor com foto aprovada).
      return ok(200, { station: n, visible: Array.isArray(pub) && pub.length > 0 });
    },
  });

  // ---- usuários -----------------------------------------------------------------------------------
  def('GET', '/api/admin/users', 'staff', 'admin', {
    handler: async ({ session }) => {
      const rows = await gotrue.rpc(session.accessToken, 'list_staff', {});
      return ok(200, {
        users: (rows ?? []).map((r) => ({ id: r.user_id, email: r.email, role: r.role, active: r.active, lastSignInAt: r.last_sign_in_at })),
      });
    },
  });

  def('PUT', '/api/admin/users/:id/role', 'staff', 'admin', {
    body: true,
    handler: async (ctx) => {
      const id = requireUuid(ctx.params.id);
      const b = parseBody(ctx.body, { role: t.oneOf(['admin', 'editor']), active: t.bool() }, { required: ['role', 'active'] });
      await gotrue.rpc(ctx.session.accessToken, 'set_user_role', { p_user_id: id, p_role: b.role, p_active: b.active });
      audit('user_role_set', ctx, { target: shortHash(id), role: b.role, active: b.active });
      return ok(200, {});
    },
  });

  // ---- auditoria (somente leitura, paginação por cursor) -----------------------------------------
  def('GET', '/api/admin/audit', 'staff', 'admin', {
    handler: async ({ session, query }) => {
      const num = (k, d, max) => {
        const raw = query.get(k);
        if (raw === null) return d;
        if (!/^\d{1,12}$/.test(raw) || Number(raw) < 1 || Number(raw) > max) throw new HttpError(422, 'validation_failed', [k]);
        return Number(raw);
      };
      const limit = num('limit', 50, 100);
      const before = query.get('before') === null ? null : num('before', 0, 9e12);
      const action = query.get('action');
      if (action !== null && !ACTION_RE.test(action)) throw new HttpError(422, 'validation_failed', ['action']);
      const q = [`select=id,at,actor,action,target_type,target_id,result`, 'order=id.desc', `limit=${limit}`];
      if (before) q.push(`id=lt.${before}`);
      if (action) q.push(`action=eq.${action}`);
      const rows = await gotrue.rest(session.accessToken, 'GET', `audit_logs?${q.join('&')}`);
      const list = (rows ?? []).map((r) => ({ id: r.id, at: r.at, actor: r.actor, action: r.action, targetType: r.target_type, targetId: r.target_id, result: r.result }));
      return ok(200, { entries: list, nextBefore: list.length === limit ? list[list.length - 1].id : null });
    },
  });
}
