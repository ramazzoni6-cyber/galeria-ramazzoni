import { randomBytes, randomUUID } from 'node:crypto';
import { HttpError, readRawBody, sendRaw } from './http.js';
import { MAX_UPLOAD_BYTES, inspectImage, makePreviews, makePublicDerivatives } from './image.js';
import { UpstreamError } from './gotrue.js';
import { shortHash } from './log.js';
import { parseBody, patterns, requireUuid, t } from './validate.js';

// Fase 5 — mídias. Fluxo:
//   upload (editor/admin): valida e DECODIFICA a imagem, grava original + miniatura + prévia no bucket
//     PRIVADO e só então registra a linha em product_images (nunca há linha apontando para arquivo ausente);
//   aprovar (admin): reprocessa a partir do original, grava os derivados no bucket PÚBLICO (com o token do
//     próprio administrador) e chama a RPC publish_image, que grava approved + public_path + derivatives
//     numa única transação; despublicar faz o inverso.
// Todos os acessos usam o token do usuário: políticas de Storage, RLS e aal2 valem no banco.

const IMAGE_COLS = 'id,product_id,color_id,role,alt,width,height,sort_order,is_exhibition_cover,approved,public_path,created_at';
const MAX_IMAGES_PER_PRODUCT = 60;

const image = (r) => ({
  id: r.id, productId: r.product_id, colorId: r.color_id, role: r.role, alt: r.alt, width: r.width, height: r.height,
  sortOrder: r.sort_order, isExhibitionCover: r.is_exhibition_cover, approved: r.approved,
  published: r.approved === true && r.public_path != null, createdAt: r.created_at,
});

function dataError(e) {
  if (!(e instanceof UpstreamError)) return e;
  if (e.status === 0 || e.status >= 500) return new HttpError(502, 'upstream_unavailable');
  if (e.status === 429) return new HttpError(429, 'rate_limited');
  if (e.status === 401) return new HttpError(401, 'session_expired');
  if (e.status === 403 || e.code === '42501') return new HttpError(403, 'forbidden');
  if (e.status === 404 || e.code === 'P0002') return new HttpError(404, 'not_found');
  if (e.status === 409 || e.code === '23505') return new HttpError(409, 'conflict');
  if (e.status === 413) return new HttpError(413, 'payload_too_large');
  if (e.code === '22023' && e.msg === 'color_would_lose_photo') return new HttpError(409, 'color_would_lose_photo');
  if (e.code === '23503') return new HttpError(422, 'invalid_reference');
  if (e.status === 400 || e.status === 422) return new HttpError(422, 'validation_failed');
  return new HttpError(502, 'upstream_unavailable');
}

const dirOf = (objectKey) => objectKey.slice(0, objectKey.lastIndexOf('/'));

export function registerMediaRoutes({ route, gotrue, ok, log, rl, config }) {
  const staff = (method, path, def) => route(method, path, {
    auth: 'staff', ...def,
    handler: async (ctx) => {
      try {
        return await def.handler(ctx);
      } catch (e) {
        throw dataError(e);
      }
    },
  });
  const one = (rows) => (Array.isArray(rows) ? rows[0] ?? null : null);
  const audit = (event, ctx, extra = {}) => log(event, { uid: shortHash(ctx.session.userId), ...extra });
  const limit = (ctx, bucket, max) => {
    const r = rl.hit(`${bucket}:${ctx.session.userId}`, max, config.limits.windowMs);
    if (!r.ok) throw Object.assign(new HttpError(429, 'rate_limited'), { retryAfterSec: r.retryAfterSec });
  };

  // ---- listar ---------------------------------------------------------------------------------
  staff('GET', '/api/admin/products/:id/images', {
    handler: async ({ session, params }) => {
      const id = requireUuid(params.id);
      const rows = await gotrue.rest(session.accessToken, 'GET', `product_images?product_id=eq.${id}&select=${IMAGE_COLS}&order=color_id.asc,sort_order.asc,created_at.asc`);
      return ok(200, { images: (rows ?? []).map(image) });
    },
  });

  // ---- upload ---------------------------------------------------------------------------------
  // Corpo = bytes da imagem (Content-Type image/jpeg|png|webp). Metadados na query string.
  staff('POST', '/api/admin/products/:id/images', {
    handler: async (ctx) => {
      const pid = requireUuid(ctx.params.id);
      const tk = ctx.session.accessToken;
      limit(ctx, 'upload', config.limits.uploadPerUser);

      const q = Object.fromEntries(ctx.query);
      if ('sortOrder' in q) q.sortOrder = /^\d{1,4}$/.test(q.sortOrder) ? Number(q.sortOrder) : null;
      const meta = parseBody(q, {
        colorId: t.str({ min: 1, max: 40, re: patterns.SLUG_RE }),
        role: t.str({ min: 1, max: 40, re: patterns.SLUG_RE }),
        alt: t.str({ min: 1, max: 300 }),
        sortOrder: t.int({ min: 0, max: 9999 }),
      }, { required: ['colorId', 'role', 'alt'] });

      // A cor precisa existir em alguma variante do produto (mídia mapeada à variante correta).
      const variants = await gotrue.rest(tk, 'GET', `product_variants?product_id=eq.${pid}&select=color_id`);
      if (!Array.isArray(variants) || variants.length === 0) throw new HttpError(404, 'not_found');
      if (!variants.some((v) => v.color_id === meta.colorId)) throw new HttpError(422, 'validation_failed', ['colorId']);
      const existing = await gotrue.rest(tk, 'GET', `product_images?product_id=eq.${pid}&select=sort_order&order=sort_order.desc&limit=${MAX_IMAGES_PER_PRODUCT}`);
      if (existing.length >= MAX_IMAGES_PER_PRODUCT) throw new HttpError(409, 'too_many_images');

      const body = await readRawBody(ctx.req, MAX_UPLOAD_BYTES);
      const declared = String(ctx.req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
      const info = await inspectImage(body, declared);
      const { thumb, preview } = await makePreviews(body);

      const folder = `products/${pid}/${randomUUID()}`;
      const objectKey = `${folder}/original.${info.ext}`;
      await gotrue.storageUpload(tk, 'media-private', objectKey, body, info.mime);
      await gotrue.storageUpload(tk, 'media-private', `${folder}/thumb-240.webp`, thumb.data, 'image/webp');
      await gotrue.storageUpload(tk, 'media-private', `${folder}/preview-768.webp`, preview.data, 'image/webp');

      let row;
      try {
        row = one(await gotrue.rest(tk, 'POST', `product_images?select=${IMAGE_COLS}`, {
          product_id: pid, color_id: meta.colorId, role: meta.role, object_key: objectKey, alt: meta.alt,
          width: info.width, height: info.height,
          sort_order: meta.sortOrder ?? (existing[0] ? existing[0].sort_order + 1 : 1),
        }, { rows: true }));
      } catch (e) {
        // Arquivos privados ficam órfãos (cliente não apaga no bucket privado); nada público foi exposto.
        log('upload_orphan_files', { folder: folder.split('/').slice(-1)[0], status: e?.status ?? null });
        throw e;
      }
      audit('image_uploaded', ctx, { product: pid, image: row?.id, bytes: body.length });
      return ok(201, { image: image(row), aspectWarning: info.nearThreeByFour ? null : 'not_3_4' });
    },
  });

  // ---- metadados e ordem ----------------------------------------------------------------------
  staff('PATCH', '/api/admin/images/:id', {
    body: true,
    handler: async (ctx) => {
      const id = requireUuid(ctx.params.id);
      const b = parseBody(ctx.body, {
        alt: t.str({ min: 1, max: 300 }),
        role: t.str({ min: 1, max: 40, re: patterns.SLUG_RE }),
        sortOrder: t.int({ min: 0, max: 9999 }),
        isExhibitionCover: t.bool(),
      }, { atLeastOne: true });
      const patch = {};
      if ('alt' in b) patch.alt = b.alt;
      if ('role' in b) patch.role = b.role;
      if ('sortOrder' in b) patch.sort_order = b.sortOrder;
      if ('isExhibitionCover' in b) patch.is_exhibition_cover = b.isExhibitionCover;
      const row = one(await gotrue.rest(ctx.session.accessToken, 'PATCH', `product_images?id=eq.${id}&select=${IMAGE_COLS}`, patch, { rows: true }));
      if (!row) throw new HttpError(404, 'not_found');
      audit('image_updated', ctx, { image: id });
      // Alterar alt/role invalida a aprovação no banco; o painel precisa mostrar isso.
      return ok(200, { image: image(row) });
    },
  });

  staff('PUT', '/api/admin/products/:id/images/order', {
    body: true,
    handler: async (ctx) => {
      const pid = requireUuid(ctx.params.id);
      const b = parseBody(ctx.body, {
        ids: (v) => {
          if (!Array.isArray(v) || v.length < 1 || v.length > MAX_IMAGES_PER_PRODUCT) throw new Error('invalid');
          const ids = v.map((x) => t.uuid()(x));
          if (new Set(ids).size !== ids.length) throw new Error('invalid');
          return ids;
        },
      }, { required: ['ids'] });
      const tk = ctx.session.accessToken;
      const owned = await gotrue.rest(tk, 'GET', `product_images?product_id=eq.${pid}&select=id`);
      const ownedSet = new Set(owned.map((r) => r.id));
      if (!b.ids.every((i) => ownedSet.has(i))) throw new HttpError(422, 'validation_failed', ['ids']);
      for (let i = 0; i < b.ids.length; i += 1) {
        await gotrue.rest(tk, 'PATCH', `product_images?id=eq.${b.ids[i]}&product_id=eq.${pid}`, { sort_order: i + 1 });
      }
      audit('images_reordered', ctx, { product: pid, count: b.ids.length });
      return ok(200, { ok: true });
    },
  });

  // ---- visualização protegida (o BFF repassa os bytes; nenhuma URL de storage chega ao navegador) ----
  staff('GET', '/api/admin/images/:id/file', {
    handler: async (ctx) => {
      const id = requireUuid(ctx.params.id);
      const v = ctx.query.get('v') ?? 'preview';
      if (!['thumb', 'preview', 'published'].includes(v)) throw new HttpError(422, 'validation_failed', ['v']);
      const tk = ctx.session.accessToken;
      const row = one(await gotrue.rest(tk, 'GET', `product_images?id=eq.${id}&select=object_key,approved,public_path,derivatives`));
      if (!row) throw new HttpError(404, 'not_found');
      let file;
      if (v === 'published') {
        if (!row.approved || !row.public_path || !Array.isArray(row.derivatives)) throw new HttpError(404, 'not_published');
        const webps = row.derivatives.filter((d) => d.format === 'webp').sort((a, b) => a.w - b.w);
        const pick = webps.find((d) => d.w >= 768) ?? webps.at(-1);
        if (!pick) throw new HttpError(404, 'not_published');
        file = await gotrue.storageDownload(null, 'media-public', pick.path);
      } else {
        file = await gotrue.storageDownload(tk, 'media-private', `${dirOf(row.object_key)}/${v === 'thumb' ? 'thumb-240' : 'preview-768'}.webp`);
      }
      sendRaw(ctx.res, 200, file.buffer, file.contentType.startsWith('image/') ? file.contentType : 'application/octet-stream');
      return { handled: true };
    },
  });

  // ---- aprovar / despublicar (somente administrador) ------------------------------------------
  staff('POST', '/api/admin/images/:id/approve', {
    role: 'admin',
    body: true,
    handler: async (ctx) => {
      parseBody(ctx.body, {});
      const id = requireUuid(ctx.params.id);
      const tk = ctx.session.accessToken;
      limit(ctx, 'publish', config.limits.publishPerUser);
      const row = one(await gotrue.rest(tk, 'GET', `product_images?id=eq.${id}&select=product_id,object_key,width,derivatives`));
      if (!row) throw new HttpError(404, 'not_found');

      const original = await gotrue.storageDownload(tk, 'media-private', row.object_key);
      const info = await inspectImage(original.buffer); // revalida: nunca publica o que não decodifica
      const derivs = await makePublicDerivatives(original.buffer, info.width);

      const folder = `products/${row.product_id}/${id}/${randomBytes(8).toString('hex')}`;
      const uploaded = [];
      try {
        for (const d of derivs) {
          const path = `${folder}/${d.name}`;
          await gotrue.storageUpload(tk, 'media-public', path, d.data, d.mime);
          uploaded.push(path);
        }
        await gotrue.rpc(tk, 'publish_image', {
          p_image_id: id,
          p_public_path: folder,
          p_derivatives: derivs.map((d) => ({ w: d.w, h: d.h, format: d.format, path: `${folder}/${d.name}` })),
        });
      } catch (e) {
        // Compensação: nada foi marcado como aprovado, então remove o que subiu (estado intermediário não público).
        await gotrue.storageRemove(tk, 'media-public', uploaded).catch(() => log('publish_cleanup_failed', { image: id }));
        throw e;
      }
      // Publicação anterior (se houver) deixa de ser referenciada: apaga os arquivos antigos.
      if (Array.isArray(row.derivatives) && row.derivatives.length) {
        await gotrue.storageRemove(tk, 'media-public', row.derivatives.map((d) => d.path)).catch(() => log('publish_old_cleanup_failed', { image: id }));
      }
      audit('image_approved', ctx, { image: id, files: derivs.length });
      return ok(200, { ok: true, derivatives: derivs.map((d) => ({ w: d.w, h: d.h, format: d.format })) });
    },
  });

  staff('POST', '/api/admin/images/:id/unapprove', {
    role: 'admin',
    body: true,
    handler: async (ctx) => {
      parseBody(ctx.body, {});
      const id = requireUuid(ctx.params.id);
      const tk = ctx.session.accessToken;
      const row = one(await gotrue.rest(tk, 'GET', `product_images?id=eq.${id}&select=derivatives`));
      if (!row) throw new HttpError(404, 'not_found');
      await gotrue.rpc(tk, 'unpublish_image', { p_image_id: id });
      if (Array.isArray(row.derivatives) && row.derivatives.length) {
        // Já deixou de ser público no banco; a remoção dos arquivos é compensatória. URLs já divulgadas
        // podem ter sido copiadas/cacheadas por terceiros (limite assumido em ADMIN_SECURITY §5.2).
        await gotrue.storageRemove(tk, 'media-public', row.derivatives.map((d) => d.path)).catch(() => log('unpublish_cleanup_failed', { image: id }));
      }
      audit('image_unapproved', ctx, { image: id });
      return ok(200, { ok: true });
    },
  });

  // ---- excluir --------------------------------------------------------------------------------
  staff('DELETE', '/api/admin/images/:id', {
    role: 'admin',
    handler: async (ctx) => {
      const id = requireUuid(ctx.params.id);
      const tk = ctx.session.accessToken;
      const row = one(await gotrue.rest(tk, 'GET', `product_images?id=eq.${id}&select=object_key,derivatives`));
      if (!row) throw new HttpError(404, 'not_found');
      await gotrue.rpc(tk, 'delete_image', { p_image_id: id }); // o banco recusa a última foto de cor publicada
      // A foto já não existe no banco; a remoção dos arquivos é compensatória.
      const folder = dirOf(row.object_key);
      const clean = (bucket, paths) => gotrue.storageRemove(tk, bucket, paths).catch(() => log('delete_cleanup_failed', { image: id, bucket }));
      if (Array.isArray(row.derivatives) && row.derivatives.length) await clean('media-public', row.derivatives.map((d) => d.path));
      await clean('media-private', [row.object_key, `${folder}/thumb-240.webp`, `${folder}/preview-768.webp`]);
      audit('image_deleted', ctx, { image: id });
      return ok(200, { ok: true });
    },
  });
}
