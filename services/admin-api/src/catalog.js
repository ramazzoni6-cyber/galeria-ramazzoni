import { HttpError } from './http.js';
import { UpstreamError } from './gotrue.js';
import { shortHash } from './log.js';
import { parseBody, patterns, requireUuid, t } from './validate.js';

// Fase 4 — rascunhos, variantes, preço, estoque e medidas.
//  * Editor e administrador: dados editoriais, via Data API com o token do usuário (RLS + GRANT de coluna).
//  * Somente administrador: preço, disponibilidade e estoque, via RPC (require_admin no banco).
// O BFF valida formato e papel, mas a barreira final é o banco: mesmo que esta camada falhe, o editor
// não consegue gravar preço/estoque/publicação (sem GRANT de coluna e sem permissão nas RPCs).

const PRODUCT_COLS = 'id,slug,status,category_id,published_revision_id,featured_color_id,version,created_at,updated_at';
const REVISION_COLS = 'id,product_id,revision_no,state,name,short_description,description,composition,origin,care,collection_id,updated_at';
const VARIANT_COLS = 'id,product_id,sku,color_id,color_name,swatch,size,price_cents,compare_at_price_cents,availability,active,updated_at';

const product = (r) => ({
  id: r.id, slug: r.slug, status: r.status, categoryId: r.category_id,
  publishedRevisionId: r.published_revision_id, featuredColorId: r.featured_color_id ?? null, version: r.version, updatedAt: r.updated_at,
});
const revision = (r) => (r ? {
  id: r.id, revisionNo: r.revision_no, state: r.state, name: r.name, shortDescription: r.short_description,
  description: r.description, composition: r.composition, origin: r.origin, care: r.care,
  collectionId: r.collection_id, updatedAt: r.updated_at,
} : null);
const variant = (r, stock) => ({
  id: r.id, sku: r.sku, colorId: r.color_id, colorName: r.color_name, swatch: r.swatch, size: r.size,
  priceCents: r.price_cents, compareAtPriceCents: r.compare_at_price_cents, availability: r.availability,
  active: r.active, updatedAt: r.updated_at,
  ...(stock !== undefined ? { stockQuantity: stock } : {}),
});

// Traduz erro do banco/PostgREST em resposta segura (sem mensagem interna).
function dataError(e, { stockRoute = false } = {}) {
  if (!(e instanceof UpstreamError)) return e;
  const c = e.code;
  if (e.status === 0 || e.status >= 500) return new HttpError(502, 'upstream_unavailable');
  if (e.status === 429) return new HttpError(429, 'rate_limited');
  if (e.status === 401) return new HttpError(401, 'session_expired');
  if (c === '42501' || e.status === 403) return new HttpError(403, 'forbidden');
  if (c === '23505') return new HttpError(409, 'conflict');
  if (c === '23514' && stockRoute) return new HttpError(409, 'insufficient_stock');
  if (c === '23503') return new HttpError(422, 'invalid_reference');
  if (c === 'P0002' || e.status === 404) return new HttpError(404, 'not_found');
  if (e.status === 400 || e.status === 409 || e.status === 422) return new HttpError(422, 'validation_failed');
  return new HttpError(502, 'upstream_unavailable');
}

export function registerCatalogRoutes({ route, gotrue, ok, log }) {
  const wrap = (fn, opts) => async (ctx) => {
    try {
      return await fn(ctx);
    } catch (e) {
      throw dataError(e, opts);
    }
  };
  const staff = (method, path, def) => route(method, path, { auth: 'staff', ...def, handler: wrap(def.handler, def.opts) });
  const audit = (event, ctx, extra = {}) => log(event, { uid: shortHash(ctx.session.userId), ...extra });
  const one = (rows) => (Array.isArray(rows) ? rows[0] ?? null : null);

  // ---- produtos ---------------------------------------------------------------------------------
  staff('GET', '/api/admin/products', {
    handler: async ({ session }) => {
      const rows = await gotrue.rest(session.accessToken, 'GET',
        `products?select=${PRODUCT_COLS},product_revisions!product_revisions_product_id_fkey(revision_no,name,state),`
        + 'product_variants(price_cents,inventory(quantity)),product_images(id,sort_order)&order=updated_at.desc&limit=200');
      return ok(200, {
        products: (rows ?? []).map((r) => {
          const latest = [...(r.product_revisions ?? [])].sort((a, b) => b.revision_no - a.revision_no)[0];
          const prices = (r.product_variants ?? []).map((v) => v.price_cents).filter((c) => c !== null);
          // Estoque só chega para administrador (RLS); para editor a relação vem vazia.
          const stocks = (r.product_variants ?? []).flatMap((v) => [v.inventory ?? []].flat()).map((i) => i.quantity);
          const cover = [...(r.product_images ?? [])].sort((a, b) => a.sort_order - b.sort_order)[0];
          return {
            ...product(r), name: latest?.name ?? null, revisionState: latest?.state ?? null,
            priceCents: prices.length ? Math.min(...prices) : null,
            stock: stocks.length ? stocks.reduce((sum, q) => sum + q, 0) : null,
            imageId: cover?.id ?? null,
          };
        }),
      });
    },
  });

  staff('POST', '/api/admin/products', {
    body: true,
    handler: async (ctx) => {
      const b = parseBody(ctx.body, {
        slug: t.str({ min: 1, max: 80, re: patterns.SLUG_RE }),
        categoryId: t.uuid({ nullable: true }),
        name: t.str({ min: 1, max: 160 }),
      }, { required: ['slug'] });
      const { accessToken } = ctx.session;
      const created = one(await gotrue.rest(accessToken, 'POST', `products?select=${PRODUCT_COLS}`,
        { slug: b.slug, category_id: b.categoryId ?? null }, { rows: true }));
      if (!created) throw new HttpError(502, 'upstream_unavailable');
      // Se esta segunda etapa falhar, o produto fica sem revisão; POST .../revisions a cria depois.
      const rev = one(await gotrue.rest(accessToken, 'POST', `product_revisions?select=${REVISION_COLS}`,
        { product_id: created.id, name: b.name ?? null }, { rows: true }));
      audit('product_created', ctx, { product: created.id });
      return ok(201, { product: product(created), revision: revision(rev) });
    },
  });

  staff('GET', '/api/admin/products/:id', {
    handler: async ({ session, profile, params }) => {
      const id = requireUuid(params.id);
      const tk = session.accessToken;
      const [prod, revs, vars, guide] = await Promise.all([
        gotrue.rest(tk, 'GET', `products?id=eq.${id}&select=${PRODUCT_COLS}`),
        gotrue.rest(tk, 'GET', `product_revisions?product_id=eq.${id}&select=${REVISION_COLS}&order=revision_no.desc&limit=1`),
        gotrue.rest(tk, 'GET', `product_variants?product_id=eq.${id}&select=${VARIANT_COLS}&order=created_at.asc`),
        gotrue.rest(tk, 'GET', `size_guides?product_id=eq.${id}&select=unit,columns,rows`),
      ]);
      const p = one(prod);
      if (!p) throw new HttpError(404, 'not_found');
      // Estoque é interno: só o administrador lê (RLS devolve vazio ao editor; nem pedimos).
      let stock = null;
      if (profile.role === 'admin' && vars.length) {
        const inv = await gotrue.rest(tk, 'GET', `inventory?variant_id=in.(${vars.map((v) => v.id).join(',')})&select=variant_id,quantity`);
        stock = new Map((inv ?? []).map((r) => [r.variant_id, r.quantity]));
      }
      return ok(200, {
        product: product(p),
        revision: revision(one(revs)),
        variants: vars.map((v) => variant(v, stock ? stock.get(v.id) ?? 0 : undefined)),
        sizeGuide: one(guide),
      });
    },
  });

  staff('PATCH', '/api/admin/products/:id', {
    body: true,
    handler: async (ctx) => {
      const id = requireUuid(ctx.params.id);
      const b = parseBody(ctx.body, {
        slug: t.str({ min: 1, max: 80, re: patterns.SLUG_RE }),
        categoryId: t.uuid({ nullable: true }),
      }, { atLeastOne: true });
      const patch = {};
      if ('slug' in b) patch.slug = b.slug;
      if ('categoryId' in b) patch.category_id = b.categoryId;
      // RLS só permite alterar produto em rascunho: publicado/arquivado volta [] (não editável).
      const rows = await gotrue.rest(ctx.session.accessToken, 'PATCH', `products?id=eq.${id}&status=eq.draft&select=${PRODUCT_COLS}`, patch, { rows: true });
      const p = one(rows);
      if (!p) throw new HttpError(409, 'not_editable');
      audit('product_updated', ctx, { product: id });
      return ok(200, { product: product(p) });
    },
  });

  // ---- revisão (texto editorial) ---------------------------------------------------------------
  staff('PATCH', '/api/admin/products/:id/revision', {
    body: true,
    handler: async (ctx) => {
      const id = requireUuid(ctx.params.id);
      const b = parseBody(ctx.body, {
        name: t.str({ min: 1, max: 160, nullable: true }),
        shortDescription: t.str({ max: 300, nullable: true, emptyToNull: true }),
        description: t.str({ max: 5000, nullable: true, emptyToNull: true, multiline: true }),
        composition: t.str({ max: 500, nullable: true, emptyToNull: true }),
        origin: t.str({ max: 200, nullable: true, emptyToNull: true }),
        care: t.strArray({ maxItems: 20, maxLen: 200 }),
        collectionId: t.uuid({ nullable: true }),
      }, { atLeastOne: true });
      const map = { shortDescription: 'short_description', collectionId: 'collection_id' };
      const patch = Object.fromEntries(Object.entries(b).map(([k, v]) => [map[k] ?? k, v]));
      const rows = await gotrue.rest(ctx.session.accessToken, 'PATCH',
        `product_revisions?product_id=eq.${id}&state=eq.draft&select=${REVISION_COLS}`, patch, { rows: true });
      const r = one(rows);
      if (!r) throw new HttpError(409, 'no_draft_revision');
      audit('revision_updated', ctx, { product: id });
      return ok(200, { revision: revision(r) });
    },
  });

  // Nova revisão em rascunho a partir da última (para editar produto já publicado sem afetar a vitrine).
  staff('POST', '/api/admin/products/:id/revisions', {
    body: true,
    handler: async (ctx) => {
      parseBody(ctx.body, {});
      const id = requireUuid(ctx.params.id);
      const tk = ctx.session.accessToken;
      const latest = one(await gotrue.rest(tk, 'GET', `product_revisions?product_id=eq.${id}&select=${REVISION_COLS}&order=revision_no.desc&limit=1`));
      if (latest && latest.state === 'draft') throw new HttpError(409, 'draft_exists');
      const copy = {
        product_id: id,
        name: latest?.name ?? null, short_description: latest?.short_description ?? null,
        description: latest?.description ?? null, composition: latest?.composition ?? null,
        origin: latest?.origin ?? null, care: latest?.care ?? [], collection_id: latest?.collection_id ?? null,
      };
      const r = one(await gotrue.rest(tk, 'POST', `product_revisions?select=${REVISION_COLS}`, copy, { rows: true }));
      audit('revision_created', ctx, { product: id });
      return ok(201, { revision: revision(r) });
    },
  });

  // ---- tabela de medidas ------------------------------------------------------------------------
  staff('PUT', '/api/admin/products/:id/size-guide', {
    body: true,
    handler: async (ctx) => {
      const id = requireUuid(ctx.params.id);
      const b = parseBody(ctx.body, { columns: (v) => v, rows: (v) => v }, { required: ['columns', 'rows'] });
      let g;
      try {
        g = t.sizeGuide()({ columns: b.columns, rows: b.rows });
      } catch {
        throw new HttpError(422, 'validation_failed', ['columns', 'rows']);
      }
      const rows = await gotrue.rest(ctx.session.accessToken, 'POST', 'size_guides?on_conflict=product_id&select=unit,columns,rows',
        { product_id: id, columns: g.columns, rows: g.rows }, { rows: true, upsertOn: 'product_id' });
      audit('size_guide_saved', ctx, { product: id });
      return ok(200, { sizeGuide: one(rows) });
    },
  });

  // ---- variantes --------------------------------------------------------------------------------
  staff('POST', '/api/admin/products/:id/variants', {
    body: true,
    handler: async (ctx) => {
      const id = requireUuid(ctx.params.id);
      const b = parseBody(ctx.body, {
        sku: t.str({ min: 2, max: 64, re: patterns.SKU_RE }),
        colorId: t.str({ min: 1, max: 40, re: patterns.SLUG_RE }),
        colorName: t.str({ min: 1, max: 60 }),
        swatch: t.str({ max: 7, re: patterns.SWATCH_RE, nullable: true }),
        size: t.str({ min: 1, max: 20 }),
        active: t.bool(),
      }, { required: ['sku', 'colorId', 'colorName', 'size'] });
      // Sem preço/disponibilidade aqui: nascem nulos/"unknown" e só o administrador define depois.
      const row = {
        product_id: id, sku: b.sku, color_id: b.colorId, color_name: b.colorName,
        swatch: b.swatch ?? null, size: b.size, active: b.active ?? true,
      };
      const v = one(await gotrue.rest(ctx.session.accessToken, 'POST', `product_variants?select=${VARIANT_COLS}`, row, { rows: true }));
      audit('variant_created', ctx, { product: id });
      return ok(201, { variant: variant(v) });
    },
  });

  staff('PATCH', '/api/admin/variants/:id', {
    body: true,
    handler: async (ctx) => {
      const id = requireUuid(ctx.params.id);
      const b = parseBody(ctx.body, {
        colorName: t.str({ min: 1, max: 60 }),
        swatch: t.str({ max: 7, re: patterns.SWATCH_RE, nullable: true }),
        active: t.bool(),
      }, { atLeastOne: true });
      const patch = {};
      if ('colorName' in b) patch.color_name = b.colorName;
      if ('swatch' in b) patch.swatch = b.swatch;
      if ('active' in b) patch.active = b.active;
      const v = one(await gotrue.rest(ctx.session.accessToken, 'PATCH', `product_variants?id=eq.${id}&select=${VARIANT_COLS}`, patch, { rows: true }));
      if (!v) throw new HttpError(404, 'not_found');
      audit('variant_updated', ctx, { variant: id });
      return ok(200, { variant: variant(v) });
    },
  });

  // ---- somente administrador (RPC; o banco reexige administrador + aal2) -----------------------
  staff('PUT', '/api/admin/variants/:id/price', {
    role: 'admin',
    body: true,
    handler: async (ctx) => {
      const id = requireUuid(ctx.params.id);
      const b = parseBody(ctx.body, {
        priceCents: t.int({ min: 0, max: 100_000_000 }),
        compareAtPriceCents: t.int({ min: 0, max: 100_000_000, nullable: true }),
      }, { required: ['priceCents'] });
      if (b.compareAtPriceCents != null && b.compareAtPriceCents <= b.priceCents) {
        throw new HttpError(422, 'validation_failed', ['compareAtPriceCents']);
      }
      await gotrue.rpc(ctx.session.accessToken, 'set_variant_price', {
        p_variant_id: id, p_price_cents: b.priceCents, p_compare_at_cents: b.compareAtPriceCents ?? null,
      });
      audit('variant_price_set', ctx, { variant: id });
      return ok(200, { ok: true });
    },
  });

  // Cor principal do anúncio: a loja mostra esta cor primeiro. null = automático (ordem alfabética).
  staff('PUT', '/api/admin/products/:id/featured-color', {
    body: true,
    handler: async (ctx) => {
      const id = requireUuid(ctx.params.id);
      const b = parseBody(ctx.body, { colorId: (v) => (v === null ? null : t.str({ min: 1, max: 40, re: /^[a-z0-9]+(-[a-z0-9]+)*$/ })(v)) }, { required: ['colorId'] });
      await gotrue.rpc(ctx.session.accessToken, 'set_featured_color', { p_product_id: id, p_color_id: b.colorId });
      audit('featured_color_set', ctx, { product: id });
      return ok(200, { featuredColorId: b.colorId });
    },
  });

  staff('PUT', '/api/admin/variants/:id/availability', {
    role: 'admin',
    body: true,
    handler: async (ctx) => {
      const id = requireUuid(ctx.params.id);
      const b = parseBody(ctx.body, {
        availability: t.oneOf(['unknown', 'in_stock', 'low_stock', 'out_of_stock']),
      }, { required: ['availability'] });
      await gotrue.rpc(ctx.session.accessToken, 'set_variant_availability', { p_variant_id: id, p_availability: b.availability });
      audit('variant_availability_set', ctx, { variant: id });
      return ok(200, { ok: true });
    },
  });

  staff('POST', '/api/admin/variants/:id/stock', {
    role: 'admin',
    opts: { stockRoute: true },
    body: true,
    handler: async (ctx) => {
      const id = requireUuid(ctx.params.id);
      const b = parseBody(ctx.body, {
        delta: t.int({ min: -100_000, max: 100_000, nonZero: true }),
        reason: t.str({ min: 3, max: 300 }),
      }, { required: ['delta', 'reason'] });
      const quantity = await gotrue.rpc(ctx.session.accessToken, 'adjust_stock', {
        p_variant_id: id, p_delta: b.delta, p_reason: b.reason,
      });
      audit('stock_adjusted', ctx, { variant: id, delta: b.delta });
      return ok(200, { quantity });
    },
  });
}
