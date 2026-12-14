import { api } from './api.js';
import { MESSAGES, el, messageFor } from './ui.js';

// Cartão "Etiqueta" do pedido: cria a pré-postagem no MeusCorreios e entrega o PDF.

const RASTREIO = 'https://rastreamento.correios.com.br/app/index.php';
let seq = 0;

function field(label, tag = 'input', props = {}, ...children) {
  const id = `lb${++seq}`;
  const input = el(tag, { id, ...props }, ...children);
  return { input, node: el('div', {}, el('label', { for: id, text: label }), input) };
}
const link = (href, text) => el('p', {}, el('a', { href, target: '_blank', rel: 'noopener noreferrer', text }));

export function pdfLink(base64, number) {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const href = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  return el('p', {}, el('a', { href, download: `etiqueta-pedido-${number}.pdf`, text: 'Baixar a etiqueta (PDF)' }));
}

export function labelCard(ctx, { order, customer, labelAvailable, suggestedPackage }, reload) {
  const card = el('div', { class: 'card' }, el('h3', { text: 'Etiqueta dos Correios' }));
  if (order.labelState === 'done') {
    card.append(el('p', { text: `Etiqueta gerada. Rastreio: ${order.trackingCode ?? '—'}` }),
      el('p', { class: 'muted', text: 'Para imprimir de novo, abra a postagem no MeusCorreios.' }),
      ...(order.labelLink ? [link(order.labelLink, 'Ver no MeusCorreios')] : []), link(RASTREIO, 'Rastrear nos Correios'));
    return card;
  }
  if (!labelAvailable) {
    card.append(el('p', { class: 'muted', text: 'Para ligar, preencha no servidor o token do MeusCorreios e o cartão de postagem (docs/PRODUCAO.md, seção 16).' }));
    return card;
  }
  if (order.status === 'cancelled') { card.append(el('p', { class: 'muted', text: 'Pedido cancelado.' })); return card; }

  const r = order.recipient ?? {};
  const fields = {
    name: field('Nome do destinatário', 'input', { maxlength: '60' }),
    cep: field('CEP', 'input', { maxlength: '9', inputmode: 'numeric' }),
    street: field('Rua', 'input', { maxlength: '60' }),
    number: field('Número (ou S/N)', 'input', { maxlength: '10' }),
    complement: field('Complemento', 'input', { maxlength: '30' }),
    district: field('Bairro', 'input', { maxlength: '40' }),
    city: field('Cidade', 'input', { maxlength: '40' }),
    state: field('UF', 'input', { maxlength: '2' }),
    phone: field('Celular com DDD (opcional)', 'input', { maxlength: '15', inputmode: 'numeric' }),
    email: field('E-mail (opcional)', 'input', { maxlength: '100', type: 'email' }),
    document: field('CPF ou CNPJ (opcional)', 'input', { maxlength: '18' }),
  };
  const defaults = { name: customer?.name, phone: customer?.phone, email: customer?.email };
  for (const [key, f] of Object.entries(fields)) f.input.value = r[key] ?? defaults[key] ?? '';
  const box = [['weightG', 'Peso (gramas)', 30000], ['lengthCm', 'Comprimento (cm)', 100], ['widthCm', 'Largura (cm)', 100], ['heightCm', 'Altura (cm)', 100]]
    .map(([key, label, max]) => {
      const f = field(label, 'input', { type: 'number', min: '1', max: String(max) });
      f.input.value = suggestedPackage?.[key] ?? '';
      return [key, f];
    });
  const service = field('Serviço', 'select', {}, el('option', { value: 'PAC', text: 'PAC' }), el('option', { value: 'SEDEX', text: 'SEDEX' }));
  const declaration = field('Declaração de conteúdo', 'select', {},
    el('option', { value: '1', text: 'Gerar junto (envio sem nota fiscal)' }), el('option', { value: '', text: 'Não gerar (tenho nota fiscal)' }));
  const out = el('div', { role: 'status' });
  const digits = (v) => v.replace(/\D/g, '');
  const button = el('button', { type: 'button', text: order.labelState === 'pending' ? 'Tentar gerar de novo' : 'Gerar etiqueta' });

  button.addEventListener('click', async () => {
    ctx.error.textContent = '';
    const recipient = Object.fromEntries(Object.entries(fields).map(([k, f]) => [k, f.input.value.trim()]));
    recipient.phone = digits(recipient.phone);
    recipient.document = recipient.document.replace(/[^A-Za-z0-9]/g, '');
    const pack = Object.fromEntries(box.map(([k, f]) => [k, Number(f.input.value)]));
    if (['name', 'cep', 'street', 'number', 'city', 'state'].some((k) => !recipient[k]) || Object.values(pack).some((n) => !(n > 0))) {
      ctx.error.textContent = 'Preencha nome, CEP, rua, número, cidade, UF, peso e medidas.';
      return;
    }
    const force = order.labelState === 'pending';
    if (!window.confirm(force
      ? 'A tentativa anterior ficou sem resposta. Você conferiu no MeusCorreios que a postagem NÃO foi criada? Gerar de novo pode duplicar.'
      : 'Isso cria uma pré-postagem de verdade no MeusCorreios. Gerar a etiqueta?')) return;
    button.disabled = true;
    out.replaceChildren(el('p', { class: 'muted', text: 'Gerando…' }));
    const res = await api('POST', `/api/admin/orders/${encodeURIComponent(order.id)}/label`, {
      recipient, package: pack, service: service.input.value, declaration: Boolean(declaration.input.value), force,
    }).catch(() => null);
    out.replaceChildren();
    if (res && ctx.guard(res)) return;
    if (!res?.ok) {
      const code = res?.data?.error;
      ctx.error.textContent = code === 'label_rejected' ? `O MeusCorreios recusou: ${res.data.fields?.[0] ?? ''}`
        : code === 'label_unconfirmed' || !res ? 'Sem confirmação do MeusCorreios. Confira lá antes de tentar de novo.'
          : code === 'label_exists' ? 'Este pedido já tem uma etiqueta pedida. Abra o pedido de novo.' : messageFor(res) || MESSAGES.upstream_unavailable;
      button.disabled = false;
      if (code === 'label_unconfirmed' || !res) reload();
      return;
    }
    const { trackingCode, pdf, saved } = res.data;
    out.replaceChildren(el('p', { text: `Etiqueta criada. Rastreio: ${trackingCode}` }),
      ...(saved ? [] : [el('p', { class: 'error', text: 'Anote o código: não consegui salvá-lo no pedido.' })]),
      ...(pdf ? [pdfLink(pdf, order.number)] : [el('p', { class: 'muted', text: 'Imprima a etiqueta pelo MeusCorreios.' })]));
    button.hidden = true;
  });

  card.append(
    el('p', { class: 'muted', text: order.shippingAddress ? `Endereço anotado no pedido: ${order.shippingAddress}` : 'Preencha o endereço do destinatário.' }),
    el('div', { class: 'inline' }, ...Object.values(fields).map((f) => f.node)),
    el('div', { class: 'inline' }, ...box.map(([, f]) => f.node)),
    el('div', { class: 'inline' }, service.node, declaration.node), button, out);
  return card;
}
