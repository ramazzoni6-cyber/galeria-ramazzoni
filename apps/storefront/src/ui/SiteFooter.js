import { addressLines, formatCnpj, formatPhone, hasFooter } from '../data/SiteFooter.js';

// Rodapé da loja (createElement/textContent apenas). Mostra só o que o painel preencheu.
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text) n.textContent = text;
  return n;
};
const link = (href, text, external = true) => {
  const a = el('a', 'site-footer-link', text);
  a.href = href;
  if (external) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
  return a;
};

export function renderSiteFooter(f, year = new Date().getFullYear()) {
  if (!hasFooter(f)) return null;
  const footer = el('footer', 'site-footer');
  footer.setAttribute('aria-label', 'Informações da loja');
  const cols = el('div', 'site-footer-cols');

  const brand = el('div', 'site-footer-col');
  if (f.brandName) brand.append(el('strong', 'site-footer-brand', f.brandName));
  if (f.legalName) brand.append(el('p', '', f.legalName));
  if (f.cnpj) brand.append(el('p', '', `CNPJ ${formatCnpj(f.cnpj)}`));
  if (brand.childNodes.length) cols.append(brand);

  const contact = el('div', 'site-footer-col');
  if (f.phone) {
    contact.append(el('h3', 'site-footer-title', 'Atendimento'));
    const p = el('p');
    p.append(link(`tel:+55${f.phone}`, formatPhone(f.phone), false));
    contact.append(p);
    if (f.whatsapp) {
      const w = el('p');
      w.append(link(`https://wa.me/55${f.phone}`, 'Conversar no WhatsApp'));
      contact.append(w);
    }
  }
  if (f.email) {
    if (!contact.childNodes.length) contact.append(el('h3', 'site-footer-title', 'Atendimento'));
    const p = el('p');
    p.append(link(`mailto:${f.email}`, f.email, false));
    contact.append(p);
  }
  if (f.hours) contact.append(el('p', 'site-footer-muted', f.hours));
  if (contact.childNodes.length) cols.append(contact);

  const lines = addressLines(f.address);
  if (lines.length || f.googleBusinessUrl) {
    const place = el('div', 'site-footer-col');
    place.append(el('h3', 'site-footer-title', 'Onde estamos'));
    if (lines.length) {
      const addr = el('address', 'site-footer-address');
      lines.forEach((l, i) => { if (i) addr.append(document.createElement('br')); addr.append(l); });
      place.append(addr);
    }
    if (f.googleBusinessUrl) {
      const p = el('p');
      p.append(link(f.googleBusinessUrl, 'Ver no Google (mapa e avaliações)'));
      place.append(p);
    }
    cols.append(place);
  }

  if (f.instagramUrl) {
    const social = el('div', 'site-footer-col');
    social.append(el('h3', 'site-footer-title', 'Redes'));
    const p = el('p');
    p.append(link(f.instagramUrl, 'Instagram'));
    social.append(p);
    cols.append(social);
  }
  footer.append(cols);

  if (f.seals?.length) {
    const seals = el('ul', 'site-footer-seals');
    seals.setAttribute('aria-label', 'Selos');
    for (const s of f.seals) {
      const li = el('li', 'site-footer-seal');
      li.append(el('span', 'site-footer-seal-icon', '✓'));
      if (s.url) li.append(link(s.url, s.text)); else li.append(el('span', '', s.text));
      seals.append(li);
    }
    footer.append(seals);
  }

  const name = f.brandName || f.legalName;
  footer.append(el('p', 'site-footer-copy', [`© ${year}${name ? ` ${name}` : ''}`, f.cnpj && `CNPJ ${formatCnpj(f.cnpj)}`].filter(Boolean).join(' · ')));
  return footer;
}
