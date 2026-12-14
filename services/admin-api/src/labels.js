import { HttpError } from './http.js';
import { UpstreamError } from './gotrue.js';
import { shortHash } from './log.js';
import { parseBody, requireUuid, t } from './validate.js';

// Botão "Gerar etiqueta" do pedido (somente administrador).

function dataError(e) {
  if (!(e instanceof UpstreamError)) return e;
  if (e.status === 0 || e.status >= 500) return new HttpError(502, 'upstream_unavailable');
  if (e.status === 401) return new HttpError(401, 'session_expired');
  if (e.status === 403 && e.code !== '23505') return new HttpError(403, 'forbidden');
  if (e.code === '42501') return new HttpError(403, 'forbidden');
  if (e.code === 'P0002') return new HttpError(404, 'not_found');
  if (e.code === '23505') return new HttpError(409, 'label_exists');
  if (e.code === '22023' || e.code === '23514') return new HttpError(422, 'validation_failed');
  return new HttpError(502, 'upstream_unavailable');
}

const recipient = (v) => {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) throw new Error('invalid');
  const spec = {
    name: t.str({ min: 2, max: 60 }),
    street: t.str({ min: 2, max: 60 }),
    number: t.str({ min: 1, max: 10 }),
    complement: t.str({ max: 30 }),
    district: t.str({ max: 40 }),
    city: t.str({ min: 2, max: 40 }),
    state: t.str({ max: 2, re: /^[A-Za-z]{2}$/ }),
    cep: t.str({ max: 9, re: /^\d{5}-?\d{3}$/ }),
    email: t.str({ max: 100 }),
    phone: t.str({ max: 11, re: /^$|^\d{10,11}$/ }),
    document: t.str({ max: 14, re: /^$|^[A-Za-z0-9]{11,14}$/ }),
  };
  const out = parseBody(v, spec, { required: ['name', 'street', 'number', 'city', 'state', 'cep'] });
  return { ...out, state: out.state.toUpperCase(), cep: out.cep.replace('-', '') };
};

const parcel = (v) => {
  const side = t.int({ min: 1, max: 100 });
  const spec = { weightG: t.int({ min: 1, max: 30_000 }), lengthCm: side, widthCm: side, heightCm: side };
  return parseBody(v, spec, { required: Object.keys(spec) });
};

export function registerLabelRoutes({ route, gotrue, ok, log, meusCorreios }) {
  route('POST', '/api/admin/orders/:id/label', {
    auth: 'staff',
    role: 'admin',
    body: true,
    handler: async (ctx) => {
      const id = requireUuid(ctx.params.id);
      const b = parseBody(ctx.body, {
        recipient, package: parcel, service: t.oneOf(['PAC', 'SEDEX']), declaration: t.bool(), force: t.bool(),
      }, { required: ['recipient', 'package', 'service'] });
      if (!meusCorreios) throw new HttpError(409, 'label_not_configured');
      const tk = ctx.session.accessToken;
      const rpc = async (fn, args) => {
        try {
          return await gotrue.rpc(tk, fn, args);
        } catch (e) {
          throw dataError(e);
        }
      };
      const lines = await gotrue.rest(tk, 'GET', `order_items?order_id=eq.${id}&select=product_name,color_name,size,quantity,unit_price_cents&order=id.asc`)
        .catch((e) => { throw dataError(e); });
      if (!lines?.length) throw new HttpError(404, 'not_found');
      const orderNumber = await rpc('begin_order_label', { p_order_id: id, p_recipient: b.recipient, p_force: b.force ?? false });
      const units = lines.reduce((s, l) => s + l.quantity, 0);
      let label;
      try {
        label = await meusCorreios.createLabel({
          recipient: b.recipient, pack: b.package, service: b.service, declaration: b.declaration ?? true, orderNumber,
          items: lines.map((l) => ({
            quantity: l.quantity, unitCents: l.unit_price_cents, weightG: Math.max(1, Math.floor(b.package.weightG / units)),
            description: `${l.product_name} ${l.color_name} ${l.size}`,
          })),
        });
      } catch (e) {
        log('label_failed', { uid: shortHash(ctx.session.userId), definite: Boolean(e.definite) });
        if (!e.definite) throw new HttpError(502, 'label_unconfirmed');
        await rpc('release_order_label', { p_order_id: id });
        throw new HttpError(422, 'label_rejected', [e.message]); // texto do MeusCorreios, sem dados do cliente
      }
      // A postagem já existe: se gravar falhar, o código volta assim mesmo para não se perder.
      let saved = true;
      try {
        await gotrue.rpc(tk, 'finish_order_label', { p_order_id: id, p_tracking: label.trackingCode, p_service: label.service, p_link: label.link });
      } catch {
        saved = false;
        log('label_not_saved', { uid: shortHash(ctx.session.userId) });
      }
      log('label_created', { uid: shortHash(ctx.session.userId) });
      return ok(201, { trackingCode: label.trackingCode, link: label.link, pdf: label.pdf, saved });
    },
  });
}
