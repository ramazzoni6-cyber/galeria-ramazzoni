import { HttpError } from './http.js';
import { UpstreamError } from './gotrue.js';
import { parseBody, requireUuid, isUuid, t } from './validate.js';

// Fase 12 — envio. Configuração só para administrador; a cotação da loja é a única rota pública.

const CEP_RE = /^\d{5}-?\d{3}$/;
const SKU_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{1,63}$/;

function dataError(e) {
  if (!(e instanceof UpstreamError)) return e;
  if (e.status === 0 || e.status >= 500) return new HttpError(502, 'upstream_unavailable');
  if (e.status === 429) return new HttpError(429, 'rate_limited');
  if (e.status === 401) return new HttpError(401, 'session_expired');
  if (e.status === 403 || e.code === '42501') return new HttpError(403, 'forbidden');
  if (e.code === 'P0002') return new HttpError(404, 'not_found');
  if (e.code === '22023' || e.code === '23514') return new HttpError(422, 'validation_failed');
  return new HttpError(502, 'upstream_unavailable');
}

const lines = (key) => (v) => {
  if (!Array.isArray(v) || v.length < 1 || v.length > 50) throw new Error('invalid');
  return v.map((x) => {
    if (x === null || typeof x !== 'object' || Object.keys(x).some((k) => k !== key && k !== 'quantity')) throw new Error('invalid');
    if (key === 'sku' ? !SKU_RE.test(x.sku) : !isUuid(x[key])) throw new Error('invalid');
    return { [key]: x[key], quantity: t.int({ min: 1, max: 100 })(x.quantity) };
  });
};

// Uma caixa só: maior comprimento e largura, alturas somadas; mínimos do pacote dos Correios.
// null = passa dos limites (30 kg, 100 cm por lado, 200 cm na soma).
export function buildPackage(items) {
  const sum = (f) => items.reduce((s, i) => s + f(i) * i.quantity, 0);
  const max = (f) => Math.max(...items.map(f));
  const box = {
    weightG: sum((i) => i.weightG),
    lengthCm: Math.max(16, max((i) => i.lengthCm)),
    widthCm: Math.max(11, max((i) => i.widthCm)),
    heightCm: Math.max(2, sum((i) => i.heightCm)),
  };
  const sides = [box.lengthCm, box.widthCm, box.heightCm];
  return box.weightG > 30_000 || sides.some((s) => s > 100) || sides[0] + sides[1] + sides[2] > 200 ? null : box;
}

// Estado pelo CEP (mesmas faixas do banco, private.uf_of_cep).
const CEP_UF = [[1000, 19999, 'SP'], [20000, 28999, 'RJ'], [29000, 29999, 'ES'], [30000, 39999, 'MG'], [40000, 48999, 'BA'],
  [49000, 49999, 'SE'], [50000, 56999, 'PE'], [57000, 57999, 'AL'], [58000, 58999, 'PB'], [59000, 59999, 'RN'],
  [60000, 63999, 'CE'], [64000, 64999, 'PI'], [65000, 65999, 'MA'], [66000, 68899, 'PA'], [68900, 68999, 'AP'],
  [69000, 69299, 'AM'], [69300, 69399, 'RR'], [69400, 69899, 'AM'], [69900, 69999, 'AC'], [70000, 72799, 'DF'],
  [72800, 72999, 'GO'], [73000, 73699, 'DF'], [73700, 76799, 'GO'], [76800, 76999, 'RO'], [77000, 77999, 'TO'],
  [78000, 78899, 'MT'], [79000, 79999, 'MS'], [80000, 87999, 'PR'], [88000, 89999, 'SC'], [90000, 99999, 'RS']];
export const UFS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];
export function ufOfCep(cep) {
  if (!/^\d{5}-?\d{3}$/.test(String(cep ?? ''))) return null;
  const n = Number(String(cep).replace('-', '').slice(0, 5));
  return CEP_UF.find(([a, b]) => n >= a && n <= b)?.[2] ?? null;
}

// Regra de frete grátis (o banco aplica de novo ao criar o pedido). Devolve as opções com preço zero onde vale
// e um resumo para a loja: { applies, inRegion, minCents, missingCents }.
export function applyFreeShipping(input, cep, options) {
  const f = input?.free;
  const uf = ufOfCep(cep);
  if (!f?.enabled || !uf || !Array.isArray(f.ufs) || !f.ufs.includes(uf)) return { options, freeShipping: null };
  const subtotal = Number(input.subtotalCents) || 0;
  const reached = subtotal >= f.minCents;
  const ids = new Set(f.methodIds ?? []);
  const out = options.map((o) => (reached && ids.has(o.id) ? { ...o, priceCents: 0, free: true } : o));
  return {
    options: out,
    freeShipping: { inRegion: true, applies: reached && out.some((o) => o.free), minCents: f.minCents, missingCents: reached ? 0 : f.minCents - subtotal },
  };
}

export async function quote(input, destinationCep, correios, log) {
  const pack = input.complete && input.items.length ? buildPackage(input.items) : null;
  const options = [];
  await Promise.all(input.methods.map(async (m, order) => {
    const base = { id: m.id, name: m.name, kind: m.kind, order };
    if (m.kind === 'pickup') options.push({ ...base, priceCents: 0, days: m.extraDays || null });
    else if (m.kind === 'fixed') options.push({ ...base, priceCents: m.priceCents, days: m.extraDays || null });
    else if (correios && pack && input.originCep) {
      try {
        const q = await correios.quote(m.serviceCode, { originCep: input.originCep, destinationCep, ...pack });
        options.push({ ...base, priceCents: q.priceCents, days: q.days === null ? null : q.days + m.extraDays });
      } catch (e) {
        log('correios_quote_failed', { service: m.serviceCode, reason: String(e.message).slice(0, 40) });
      }
    }
  }));
  options.sort((a, b) => a.order - b.order);
  const free = applyFreeShipping(input, destinationCep, options.map(({ order, ...o }) => o));
  return {
    options: free.options,
    freeShipping: free.freeShipping,
    // true = algum método dos Correios ficou de fora (sem credencial, sem medidas ou erro).
    partial: options.length < input.methods.length,
  };
}

export function registerShippingRoutes({ route, gotrue, ok, log, rl, config, correios, clientIp }) {
  const wrap = (handler) => async (ctx) => {
    try {
      return await handler(ctx);
    } catch (e) {
      throw dataError(e);
    }
  };
  const admin = (method, path, spec) => route(method, path, {
    auth: 'staff', role: 'admin', ...(spec.body ? { body: true } : {}), handler: wrap(spec.handler),
  });
  const cep = (v) => {
    const s = t.str({ max: 9, re: CEP_RE })(v);
    return s.replace('-', '');
  };
  const limit = (key) => {
    const { windowMs, quotePerClient } = config.limits;
    if (!rl.hit(`quote:${key}`, quotePerClient, windowMs).ok) throw new HttpError(429, 'rate_limited');
  };

  route('POST', '/api/shipping/quote', {
    auth: 'none',
    public: true,
    body: true,
    handler: wrap(async ({ req, body }) => {
      const b = parseBody(body, { cep, items: lines('sku') }, { required: ['cep', 'items'] });
      limit(clientIp(req, config));
      const input = await gotrue.rpc(undefined, 'shipping_quote_input', { p_items: b.items });
      return ok(200, await quote(input, b.cep, correios, log));
    }),
  });

  admin('POST', '/api/admin/shipping/quote', {
    body: true,
    handler: async ({ session, body }) => {
      const b = parseBody(body, { cep, items: lines('variantId') }, { required: ['cep', 'items'] });
      limit(session.userId);
      const input = await gotrue.rpc(session.accessToken, 'shipping_quote_input', { p_items: b.items });
      return ok(200, { ...(await quote(input, b.cep, correios, log)), missingData: !input.complete });
    },
  });

  admin('GET', '/api/admin/shipping', {
    handler: async ({ session }) => {
      const [settings, methods] = await Promise.all([
        gotrue.rest(session.accessToken, 'GET', 'shipping_settings?select=origin_cep,free_enabled,free_min_cents,free_ufs,free_method_ids'),
        gotrue.rest(session.accessToken, 'GET', 'shipping_methods?select=id,kind,name,service_code,price_cents,extra_days,active&order=created_at.asc'),
      ]);
      return ok(200, {
        originCep: settings?.[0]?.origin_cep ?? '',
        free: {
          enabled: Boolean(settings?.[0]?.free_enabled), minCents: settings?.[0]?.free_min_cents ?? 0,
          ufs: settings?.[0]?.free_ufs ?? [], methodIds: settings?.[0]?.free_method_ids ?? [],
        },
        correiosConfigured: Boolean(correios),
        methods: (methods ?? []).map((m) => ({ id: m.id, kind: m.kind, name: m.name, serviceCode: m.service_code, priceCents: m.price_cents, extraDays: m.extra_days, active: m.active })),
      });
    },
  });

  admin('PUT', '/api/admin/shipping/settings', {
    body: true,
    handler: async ({ session, body }) => {
      const b = parseBody(body, { originCep: (v) => (v === '' ? '' : cep(v)) }, { required: ['originCep'] });
      await gotrue.rpc(session.accessToken, 'save_shipping_settings', { p_origin_cep: b.originCep });
      return ok(200, {});
    },
  });

  admin('PUT', '/api/admin/shipping/free', {
    body: true,
    handler: async ({ session, body }) => {
      const list = (check, max) => (v) => {
        if (!Array.isArray(v) || v.length > max || v.some((x) => !check(x))) throw new Error('invalid');
        return [...new Set(v)];
      };
      const b = parseBody(body, {
        enabled: t.bool(),
        minCents: t.int({ min: 0, max: 100_000_000 }),
        ufs: list((x) => UFS.includes(x), 27),
        methodIds: list(isUuid, 20),
      }, { required: ['enabled', 'minCents', 'ufs', 'methodIds'] });
      if (b.enabled && (!b.ufs.length || !b.methodIds.length)) throw new HttpError(422, 'free_needs_regions_and_methods');
      await gotrue.rpc(session.accessToken, 'save_free_shipping', {
        p_enabled: b.enabled, p_min_cents: b.minCents, p_ufs: b.ufs, p_method_ids: b.methodIds,
      });
      return ok(200, {});
    },
  });

  const saveMethod = ({ session, body }, id) => {
    const b = parseBody(body, {
      kind: t.oneOf(['correios', 'fixed', 'pickup']),
      name: t.str({ min: 2, max: 60 }),
      serviceCode: t.str({ max: 5, re: /^$|^\d{5}$/ }),
      priceCents: t.int({ min: 0, max: 10_000_000 }),
      extraDays: t.int({ min: 0, max: 60 }),
      active: t.bool(),
    }, { required: ['kind', 'name', 'active'] });
    if (b.kind === 'correios' && !b.serviceCode) throw new HttpError(422, 'validation_failed', ['serviceCode']);
    return gotrue.rpc(session.accessToken, 'save_shipping_method', {
      p_id: id, p_kind: b.kind, p_name: b.name, p_service_code: b.kind === 'correios' ? b.serviceCode : '',
      p_price_cents: b.priceCents ?? 0, p_extra_days: b.extraDays ?? 0, p_active: b.active,
    });
  };
  admin('POST', '/api/admin/shipping/methods', { body: true, handler: async (ctx) => ok(201, { id: await saveMethod(ctx, null) }) });
  admin('PUT', '/api/admin/shipping/methods/:id', {
    body: true,
    handler: async (ctx) => {
      const id = requireUuid(ctx.params.id);
      await saveMethod(ctx, id);
      return ok(200, { id });
    },
  });
  admin('DELETE', '/api/admin/shipping/methods/:id', {
    handler: async ({ session, params }) => {
      await gotrue.rpc(session.accessToken, 'delete_shipping_method', { p_id: requireUuid(params.id) });
      return ok(200, {});
    },
  });

  admin('GET', '/api/admin/products/:id/shipping', {
    handler: async ({ session, params }) => {
      const id = requireUuid(params.id);
      const [row] = await gotrue.rest(session.accessToken, 'GET', `product_shipping?product_id=eq.${id}&select=weight_g,length_cm,width_cm,height_cm`) ?? [];
      return ok(200, { shipping: row ? { weightG: row.weight_g, lengthCm: row.length_cm, widthCm: row.width_cm, heightCm: row.height_cm } : null });
    },
  });
  admin('PUT', '/api/admin/products/:id/shipping', {
    body: true,
    handler: async ({ session, params, body }) => {
      const id = requireUuid(params.id);
      const side = t.int({ min: 1, max: 100 });
      const spec = { weightG: t.int({ min: 1, max: 30_000 }), lengthCm: side, widthCm: side, heightCm: side };
      const b = parseBody(body, spec, { required: Object.keys(spec) });
      await gotrue.rpc(session.accessToken, 'save_product_shipping', {
        p_product_id: id, p_weight_g: b.weightG, p_length_cm: b.lengthCm, p_width_cm: b.widthCm, p_height_cm: b.heightCm,
      });
      return ok(200, {});
    },
  });
}
