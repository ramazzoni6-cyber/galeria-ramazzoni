import { api } from './api.js';
import { MESSAGES, el, messageFor } from './ui.js';

// Rodapé da loja (somente administrador): marca, CNPJ, contato, endereço, links e selos.
// O banco confere tudo de novo. Só createElement/textContent.

export const SEAL_SUGGESTIONS = ['Compra segura', 'Site protegido (SSL)', 'Pagamento Mercado Pago', 'Pix', 'Envio pelos Correios', 'Troca fácil'];
export const MAX_SEALS = 8;

const FIELD_NAMES = {
  brandName: 'Nome da marca', legalName: 'Razão social', cnpj: 'CNPJ', phone: 'Telefone', email: 'E-mail', hours: 'Horário',
  googleBusinessUrl: 'Link do Google Meu Negócio', instagramUrl: 'Link do Instagram', street: 'Rua', number: 'Número',
  complement: 'Complemento', district: 'Bairro', city: 'Cidade', state: 'Estado (UF)', cep: 'CEP', seals: 'Selos',
};

export const digits = (v) => String(v ?? '').replace(/\D/g, '');

// Mesma conta do banco (dígitos verificadores).
export function cnpjValid(value) {
  const d = digits(value);
  if (d.length !== 14 || /^(\d)\1{13}$/.test(d)) return false;
  const calc = (len) => {
    const w = len === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const r = w.reduce((s, x, i) => s + x * Number(d[i]), 0) % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return calc(12) === Number(d[12]) && calc(13) === Number(d[13]);
}

export function formatCnpj(value) {
  const d = digits(value).slice(0, 14);
  return d.replace(/^(\d{2})(\d)/, '$1.$2').replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3').replace(/\.(\d{3})(\d)/, '.$1/$2').replace(/(\d{4})(\d)/, '$1-$2');
}

export function formatPhone(value) {
  const d = digits(value).slice(0, 11);
  if (d.length <= 2) return d;
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  return d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
}

// Confere antes de enviar (mensagem clara para quem preenche). Devolve o texto do erro ou ''.
export function checkFooter(f) {
  if (f.cnpj && !cnpjValid(f.cnpj)) return MESSAGES.invalid_cnpj;
  if (f.phone && !/^[1-9]\d\d{8,9}$/.test(digits(f.phone))) return MESSAGES.invalid_phone;
  if (f.email && !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(f.email)) return 'E-mail inválido.';
  if (f.googleBusinessUrl && !/^https:\/\/([a-z0-9-]+\.)*(google\.com|google\.com\.br|g\.page|goo\.gl|g\.co)(\/|$)/i.test(f.googleBusinessUrl)) {
    return 'O link do Google Meu Negócio precisa começar com https:// e ser do Google (ex.: https://maps.app.goo.gl/...). No Google, abra o seu perfil e use "Compartilhar".';
  }
  if (f.instagramUrl && !/^https:\/\/([a-z0-9-]+\.)?instagram\.com(\/|$)/i.test(f.instagramUrl)) return 'O link do Instagram precisa começar com https://www.instagram.com/';
  if (f.address?.cep && digits(f.address.cep).length !== 8) return 'CEP precisa ter 8 números.';
  if ((f.seals ?? []).some((s) => s.url && !/^https:\/\/\S+$/.test(s.url))) return 'O link de um selo precisa começar com https://';
  return '';
}

let seq = 0;
function field(label, props = {}, hint = '') {
  const id = `ft${++seq}`;
  const input = el('input', { id, ...props });
  return { input, nodes: [el('label', { for: id, text: label }), input, ...(hint ? [el('p', { class: 'muted', text: hint })] : [])] };
}

export function footerView(ctx) {
  const box = el('div', {});

  async function load() {
    ctx.error.textContent = '';
    const res = await api('GET', '/api/admin/site/footer').catch(() => null);
    if (!res) { ctx.error.textContent = MESSAGES.upstream_unavailable; return; }
    if (ctx.guard(res)) return;
    if (!res.ok) { ctx.error.textContent = messageFor(res); return; }
    draw(res.data.footer ?? {});
  }

  function draw(f) {
    const a = f.address ?? {};
    const brand = field('Nome da marca', { maxlength: '80', placeholder: 'RAMAZZONI' });
    const legal = field('Razão social', { maxlength: '120' }, 'Nome da empresa como está no CNPJ.');
    const cnpj = field('CNPJ', { maxlength: '18', inputmode: 'numeric', placeholder: '00.000.000/0000-00' });
    const phone = field('Telefone', { maxlength: '16', inputmode: 'tel', placeholder: '(16) 99999-0000' });
    const wppId = `ft${++seq}`;
    const wpp = el('input', { id: wppId, type: 'checkbox' });
    const email = field('E-mail', { maxlength: '120', type: 'email', inputmode: 'email' });
    const hours = field('Horário de atendimento', { maxlength: '120', placeholder: 'Seg a sex, 9h às 18h' });
    const street = field('Rua', { maxlength: '120' });
    const number = field('Número', { maxlength: '20' });
    const complement = field('Complemento', { maxlength: '60' });
    const district = field('Bairro', { maxlength: '60' });
    const city = field('Cidade', { maxlength: '60' });
    const state = field('Estado (UF)', { maxlength: '2', placeholder: 'SP' });
    const cep = field('CEP', { maxlength: '9', inputmode: 'numeric', placeholder: '00000-000' });
    const google = field('Link do Google Meu Negócio', { maxlength: '300', type: 'url', placeholder: 'https://maps.app.goo.gl/...' },
      'No Google, abra o perfil da loja, toque em "Compartilhar" e cole o link aqui.');
    const insta = field('Link do Instagram', { maxlength: '300', type: 'url', placeholder: 'https://www.instagram.com/...' });

    brand.input.value = f.brandName ?? '';
    legal.input.value = f.legalName ?? '';
    cnpj.input.value = f.cnpj ? formatCnpj(f.cnpj) : '';
    phone.input.value = f.phone ? formatPhone(f.phone) : '';
    wpp.checked = Boolean(f.whatsapp);
    email.input.value = f.email ?? '';
    hours.input.value = f.hours ?? '';
    street.input.value = a.street ?? ''; number.input.value = a.number ?? ''; complement.input.value = a.complement ?? '';
    district.input.value = a.district ?? ''; city.input.value = a.city ?? ''; state.input.value = a.state ?? '';
    cep.input.value = a.cep ? `${a.cep.slice(0, 5)}-${a.cep.slice(5)}` : '';
    google.input.value = f.googleBusinessUrl ?? '';
    insta.input.value = f.instagramUrl ?? '';
    cnpj.input.addEventListener('input', () => { cnpj.input.value = formatCnpj(cnpj.input.value); });
    phone.input.addEventListener('input', () => { phone.input.value = formatPhone(phone.input.value); });

    // Selos: texto curto e link opcional.
    let seals = (f.seals ?? []).map((s) => ({ text: s.text, url: s.url ?? '' }));
    const sealList = el('div', { class: 'footer-seals' });
    const suggest = el('div', { class: 'row' });
    function drawSeals() {
      sealList.replaceChildren(...seals.map((s, i) => {
        const text = el('input', { maxlength: '40', 'aria-label': `Texto do selo ${i + 1}`, placeholder: 'Ex.: Compra segura' });
        const url = el('input', { maxlength: '300', type: 'url', 'aria-label': `Link do selo ${i + 1} (opcional)`, placeholder: 'Link (opcional): https://...' });
        text.value = s.text; url.value = s.url;
        text.addEventListener('input', () => { s.text = text.value; });
        url.addEventListener('input', () => { s.url = url.value; });
        const remove = el('button', { type: 'button', class: 'secondary', text: 'Remover' });
        remove.addEventListener('click', () => { seals = seals.filter((x) => x !== s); drawSeals(); });
        return el('div', { class: 'footer-seal' }, text, url, remove);
      }));
      if (!seals.length) sealList.append(el('p', { class: 'muted', text: 'Nenhum selo. Use as sugestões abaixo ou "+ Selo".' }));
      suggest.replaceChildren(...SEAL_SUGGESTIONS.filter((t) => !seals.some((s) => s.text === t)).map((t) => {
        const b = el('button', { type: 'button', class: 'secondary', text: `+ ${t}` });
        b.disabled = seals.length >= MAX_SEALS;
        b.addEventListener('click', () => { seals.push({ text: t, url: '' }); drawSeals(); });
        return b;
      }));
      const blank = el('button', { type: 'button', class: 'secondary', text: '+ Selo' });
      blank.disabled = seals.length >= MAX_SEALS;
      blank.addEventListener('click', () => { seals.push({ text: '', url: '' }); drawSeals(); });
      suggest.append(blank);
    }
    drawSeals();

    const status = el('p', { class: 'muted', role: 'status', text: '' });
    const save = el('button', { type: 'button', text: 'Salvar rodapé' });
    save.addEventListener('click', async () => {
      const body = {
        brandName: brand.input.value.trim(), legalName: legal.input.value.trim(), cnpj: digits(cnpj.input.value),
        phone: digits(phone.input.value), whatsapp: wpp.checked, email: email.input.value.trim(), hours: hours.input.value.trim(),
        googleBusinessUrl: google.input.value.trim(), instagramUrl: insta.input.value.trim(),
        address: {
          street: street.input.value.trim(), number: number.input.value.trim(), complement: complement.input.value.trim(),
          district: district.input.value.trim(), city: city.input.value.trim(), state: state.input.value.trim().toUpperCase(), cep: digits(cep.input.value),
        },
        seals: seals.map((s) => ({ text: s.text.trim(), url: s.url.trim() })).filter((s) => s.text),
      };
      const problem = checkFooter(body);
      ctx.error.textContent = problem;
      if (problem) return;
      save.disabled = true;
      status.textContent = 'Salvando…';
      try {
        const res = await api('PUT', '/api/admin/site/footer', body).catch(() => null);
        if (!res) { ctx.error.textContent = MESSAGES.upstream_unavailable; status.textContent = ''; return; }
        if (ctx.guard(res)) return;
        if (!res.ok) {
          const which = (res.data?.fields ?? []).map((k) => FIELD_NAMES[k]).filter(Boolean);
          ctx.error.textContent = which.length ? `Confira: ${which.join(', ')}.` : messageFor(res);
          status.textContent = '';
          return;
        }
        status.textContent = 'Salvo. O rodapé já aparece na loja (pode levar até 1 minuto).';
        draw(res.data.footer ?? {});
      } finally {
        save.disabled = false;
      }
    });

    box.replaceChildren(
      el('p', { class: 'muted', text: 'Aparece no fim da página da loja. Deixe em branco o que não quiser mostrar.' }),
      el('section', { class: 'card form-card' }, el('h3', { text: 'Marca e empresa' }), ...brand.nodes, ...legal.nodes, ...cnpj.nodes),
      el('section', { class: 'card form-card' }, el('h3', { text: 'Contato' }), ...phone.nodes,
        el('label', { for: wppId, class: 'check' }, wpp, ' Este telefone é WhatsApp (a loja mostra o botão para conversar)'),
        ...email.nodes, ...hours.nodes),
      el('section', { class: 'card form-card' }, el('h3', { text: 'Endereço' }), ...street.nodes, ...number.nodes, ...complement.nodes,
        ...district.nodes, ...city.nodes, ...state.nodes, ...cep.nodes),
      el('section', { class: 'card form-card' }, el('h3', { text: 'Links' }), ...google.nodes, ...insta.nodes),
      el('section', { class: 'card form-card' }, el('h3', { text: 'Selos' }),
        el('p', { class: 'muted', text: `Até ${MAX_SEALS}. Use só selos verdadeiros (ex.: "Pix" se você aceita Pix). O link é opcional.` }),
        sealList, suggest),
      el('div', { class: 'row' }, save), status);
  }

  load();
  return [box];
}
