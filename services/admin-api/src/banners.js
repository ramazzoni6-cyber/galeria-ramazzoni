import { randomUUID } from 'node:crypto';
import { HttpError, readRawBody, sendRaw } from './http.js';
import { MAX_UPLOAD_BYTES, inspectBanner, makeBannerDerivatives } from './image.js';
import { UpstreamError } from './gotrue.js';
import { shortHash } from './log.js';
import { parseBody, requireUuid, t } from './validate.js';

// Banners do topo do catálogo (somente administrador). O arquivo é conferido e convertido aqui;
// os derivados vão ao bucket público em banners/<id>/ e só então a linha é criada.

const COLS = 'id,alt,link,sort_order,active,width,height,source_type,derivatives,created_at';
// Link: caminho da própria loja (/...) ou endereço https. Nunca // nem \ (outro site disfarçado).
export const LINK_RE = /^(\/([^/\\\s][^\\\s]*)?|https:\/\/[^/\\\s]+[^\\\s]*)$/;

function dataError(e) {
  if (!(e instanceof UpstreamError)) return e;
  if (e.status === 0 || e.status >= 500) return new HttpError(502, 'upstream_unavailable');
  if (e.status === 429) return new HttpError(429, 'rate_limited');
  if (e.status === 401) return new HttpError(401, 'session_expired');
  if (e.status === 403 || e.code === '42501') return new HttpError(403, 'forbidden');
  if (e.status === 404 || e.code === 'P0002') return new HttpError(404, 'not_found');
  if (e.code === '22023' && e.msg === 'too_many_banners') return new HttpError(409, 'too_many_banners');
  if (e.status === 400 || e.status === 422) return new HttpError(422, 'validation_failed');
  return new HttpError(502, 'upstream_unavailable');
}

const view = (r) => ({
  id: r.id, alt: r.alt, link: r.link ?? '', sortOrder: r.sort_order, active: r.active,
  width: r.width, height: r.height, sourceType: r.source_type, createdAt: r.created_at,
});

export function registerBannerRoutes({ route, gotrue, ok, log, rl, config }) {
  const admin = (method, path, def) => route(method, path, {
    auth: 'staff', role: 'admin', ...def,
    handler: async (ctx) => {
      try { return await def.handler(ctx); } catch (e) { throw dataError(e); }
    },
  });
  const audit = (event, ctx, extra = {}) => log(event, { uid: shortHash(ctx.session.userId), ...extra });
  const fields = {
    alt: t.str({ min: 2, max: 200 }),
    link: t.str({ max: 500 }),
  };
  const checkLink = (link) => {
    if (link && !LINK_RE.test(link)) throw new HttpError(422, 'validation_failed', ['link']);
  };

  admin('GET', '/api/admin/banners', {
    handler: async ({ session }) => {
      const rows = await gotrue.rest(session.accessToken, 'GET', `site_banners?select=${COLS}&order=sort_order.asc,created_at.asc`);
      return ok(200, { banners: (rows ?? []).map(view) });
    },
  });

  // Prévia para o painel (o BFF repassa os bytes do bucket público).
  admin('GET', '/api/admin/banners/:id/file', {
    handler: async (ctx) => {
      const id = requireUuid(ctx.params.id);
      const rows = await gotrue.rest(ctx.session.accessToken, 'GET', `site_banners?id=eq.${id}&select=derivatives`);
      const derivs = Array.isArray(rows?.[0]?.derivatives) ? rows[0].derivatives : null;
      if (!derivs) throw new HttpError(404, 'not_found');
      const webps = derivs.filter((d) => d.format === 'webp').sort((a, b) => a.w - b.w);
      const pick = webps.find((d) => d.w >= 1024) ?? webps.at(-1);
      if (!pick) throw new HttpError(404, 'not_found');
      const file = await gotrue.storageDownload(null, 'media-public', pick.path);
      sendRaw(ctx.res, 200, file.buffer, file.contentType.startsWith('image/') ? file.contentType : 'application/octet-stream');
      return { handled: true };
    },
  });

  // Corpo = bytes do arquivo (image/png, image/jpeg ou image/svg+xml). Texto e link na query string.
  admin('POST', '/api/admin/banners', {
    handler: async (ctx) => {
      const tk = ctx.session.accessToken;
      const r = rl.hit(`upload:${ctx.session.userId}`, config.limits.uploadPerUser, config.limits.windowMs);
      if (!r.ok) throw Object.assign(new HttpError(429, 'rate_limited'), { retryAfterSec: r.retryAfterSec });
      const meta = parseBody(Object.fromEntries(ctx.query), fields, { required: ['alt'] });
      checkLink(meta.link);
      const existing = await gotrue.rest(tk, 'GET', 'site_banners?select=id&limit=11');
      if (Array.isArray(existing) && existing.length >= 10) throw new HttpError(409, 'too_many_banners');

      const body = await readRawBody(ctx.req, MAX_UPLOAD_BYTES);
      const declared = String(ctx.req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
      const info = await inspectBanner(body, declared);
      const derivs = await makeBannerDerivatives(body, info);

      const id = randomUUID();
      const folder = `banners/${id}`;
      const done = [];
      try {
        for (const d of derivs) {
          await gotrue.storageUpload(tk, 'media-public', `${folder}/${d.name}`, d.data, d.mime);
          done.push(`${folder}/${d.name}`);
        }
        await gotrue.rpc(tk, 'create_banner', {
          p_id: id, p_alt: meta.alt, p_link: meta.link ?? '', p_width: info.width, p_height: info.height,
          p_source_type: info.kind, p_derivatives: derivs.map((d) => ({ w: d.w, h: d.h, format: d.format, path: `${folder}/${d.name}` })),
        });
      } catch (e) {
        if (done.length) await gotrue.storageRemove(tk, 'media-public', done).catch(() => log('banner_cleanup_failed', { banner: id }));
        throw e;
      }
      audit('banner_created', ctx, { banner: id, type: info.kind });
      return ok(201, { banner: { id, alt: meta.alt, link: meta.link ?? '', active: true, width: info.width, height: info.height, sourceType: info.kind } });
    },
  });

  admin('PUT', '/api/admin/banners/:id', {
    body: true,
    handler: async (ctx) => {
      const id = requireUuid(ctx.params.id);
      const b = parseBody(ctx.body, { ...fields, sortOrder: t.int({ min: 0, max: 999 }), active: t.bool() },
        { required: ['alt', 'sortOrder', 'active'] });
      checkLink(b.link);
      await gotrue.rpc(ctx.session.accessToken, 'update_banner', {
        p_id: id, p_alt: b.alt, p_link: b.link ?? '', p_sort_order: b.sortOrder, p_active: b.active,
      });
      audit('banner_updated', ctx, { banner: id });
      return ok(200, { ok: true });
    },
  });

  admin('DELETE', '/api/admin/banners/:id', {
    handler: async (ctx) => {
      const id = requireUuid(ctx.params.id);
      const tk = ctx.session.accessToken;
      const derivs = await gotrue.rpc(tk, 'delete_banner', { p_id: id });
      const paths = (Array.isArray(derivs) ? derivs : []).map((d) => d?.path).filter((p) => typeof p === 'string' && p.startsWith(`banners/${id}/`));
      if (paths.length) await gotrue.storageRemove(tk, 'media-public', paths).catch(() => log('banner_cleanup_failed', { banner: id }));
      audit('banner_deleted', ctx, { banner: id });
      return ok(200, { ok: true });
    },
  });
}
