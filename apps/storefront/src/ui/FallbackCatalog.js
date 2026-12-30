import {
  PRODUCTS,
  STATIONS,
  getExhibitionMediaForColor,
} from '../data/products.js';
import { formatCentsToBRL } from '../utils/Formatters.js';
import { BANNERS } from '../data/BannerService.js';
import { createBannerCarousel } from './BannerCarousel.js';
import { FOOTER } from '../data/SiteFooter.js';
import { renderSiteFooter } from './SiteFooter.js';

export class FallbackCatalog {
  constructor({
    container,
    productSelection,
    onAddToBag,
    onOpenDetails,
    onReturnTo3D,
  }) {
    this.container = container;
    this.productSelection = productSelection;
    this.onAddToBag = onAddToBag;
    this.onOpenDetails = onOpenDetails;
    this.onReturnTo3D = onReturnTo3D;

    this.reasonMessage = null;
    this.filter = 'Todos';
    this.webglAvailable = true;
  }

  show({ reasonMessage = null, webglAvailable = true } = {}) {
    this.reasonMessage = reasonMessage;
    this.webglAvailable = webglAvailable;
    if (!this.container) return;
    this.container.hidden = false;
    this.render();
  }

  hide() {
    if (!this.container) return;
    this.container.hidden = true;
    this.banners?.stopAutoplay?.();
  }

  render() {
    if (!this.container || this.container.hidden) return;
    this.container.replaceChildren();
    const el = (tag, className, text) => {
      const n = document.createElement(tag);
      if (className) n.className = className;
      if (text !== undefined) n.textContent = text;
      return n;
    };

    const wrapper = el('div', 'catalog-container');
    // O carrossel é criado uma vez e reaproveitado (o filtro redesenha o catálogo).
    if (this.banners === undefined) this.banners = createBannerCarousel(BANNERS);
    if (this.banners) wrapper.append(this.banners);
    const hero = el('header', 'catalog-head');
    const intro = el('div', 'catalog-head-text');
    intro.append(el('span', 'catalog-eyebrow', 'COLEÇÃO'), el('h1', 'catalog-title', 'Alfaiataria casual e conforto'),
      el('p', 'catalog-lead', this.reasonMessage || 'Peças apresentadas como obras. Escolha, veja os detalhes e receba em casa.'));
    if (this.webglAvailable && typeof this.onReturnTo3D === 'function') {
      const back3d = el('button', 'catalog-link', 'Ver as peças na Galeria 3D');
      back3d.type = 'button';
      back3d.addEventListener('click', () => this.onReturnTo3D());
      intro.append(back3d);
    }
    hero.append(intro);

    // Filtro pelo tipo de peça (primeira palavra do nome: Moletom, Vestido, Calça…).
    const typeOf = (p) => String(p.name).trim().split(/\s+/)[0];
    const types = [...new Set(PRODUCTS.map(typeOf))];
    if (!types.includes(this.filter)) this.filter = 'Todos';
    if (types.length > 1) {
      const pills = el('div', 'catalog-filters');
      pills.setAttribute('role', 'group');
      pills.setAttribute('aria-label', 'Filtrar por tipo de peça');
      for (const t of ['Todos', ...types]) {
        const b = el('button', 'catalog-pill', t);
        b.type = 'button';
        b.setAttribute('aria-pressed', String(this.filter === t));
        b.addEventListener('click', () => { this.filter = t; this.render(); });
        pills.append(b);
      }
      hero.append(pills);
    }
    wrapper.append(hero);

    const grid = el('div', 'catalog-grid');
    let position = 0; // as primeiras fotos (visíveis ao abrir) carregam na hora; o resto, ao rolar
    for (const product of PRODUCTS.filter((p) => this.filter === 'Todos' || typeOf(p) === this.filter)) {
      const above = position < 2;
      position += 1;
      const selection = this.productSelection.get(product);
      const media = getExhibitionMediaForColor(product, selection.colorId);
      const soldOut = Array.isArray(product.variants) && product.variants.length > 0
        && product.variants.every((v) => v.availability === 'unavailable');

      const card = el('article', 'catalog-item-card');
      const open = el('button', 'catalog-item-open');
      open.type = 'button';
      open.setAttribute('aria-label', `Ver ${product.name}`);
      open.addEventListener('click', () => this.onOpenDetails(product.id, open));
      const mediaBox = el('div', 'catalog-item-media');
      if (media) {
        const picture = document.createElement('picture');
        if (media.srcsetWebp) {
          const source = document.createElement('source');
          source.type = 'image/webp';
          source.srcset = media.srcsetWebp;
          source.sizes = '(min-width: 960px) 320px, 92vw';
          picture.appendChild(source);
        }
        const img = document.createElement('img');
        Object.assign(img, { src: media.fallbackSrc, alt: '', width: media.width || 765, height: media.height || 1024, loading: above ? 'eager' : 'lazy', decoding: 'async' });
        if (position === 1) img.setAttribute('fetchpriority', 'high');
        picture.appendChild(img);
        mediaBox.appendChild(picture);
      }
      if (soldOut) mediaBox.append(el('span', 'catalog-tag is-soldout', 'Esgotado'));
      else if (product.flashSale) mediaBox.append(el('span', 'catalog-tag is-flash', `⚡ ${product.flashSale.percent}% OFF`));
      else if (!/^[0-9a-f]{8}-/i.test(String(product.id))) mediaBox.append(el('span', 'catalog-tag', 'Em breve'));
      open.append(mediaBox);

      const row = el('div', 'catalog-item-row');
      const priceBox = el('span', 'catalog-item-price', formatCentsToBRL(product.priceCents));
      if (product.flashSale && Number.isInteger(product.compareAtPriceCents)) {
        priceBox.prepend(el('s', 'catalog-item-old', formatCentsToBRL(product.compareAtPriceCents)), ' ');
      }
      row.append(el('h2', 'catalog-item-name', product.name), priceBox);
      const colors = (product.colors ?? []).map((c) => c.label);
      const sizes = product.sizes ?? [];
      const info = [colors.length > 2 ? `${colors.length} cores` : colors.join(', '),
        sizes.length > 1 ? `${sizes[0]} ao ${sizes[sizes.length - 1]}` : sizes[0] ?? ''].filter(Boolean).join(' · ');
      open.append(row, el('span', 'catalog-item-info', soldOut ? 'Esgotado no momento' : info));
      // Mais de uma cor: bolinhas com as amostras, para o cliente ver as opções já no catálogo.
      if ((product.colors ?? []).length > 1) {
        const dots = el('span', 'catalog-item-colors');
        dots.setAttribute('aria-hidden', 'true');
        for (const c of product.colors.slice(0, 8)) {
          const d = el('span', `color-dot color-dot-${c.id}`);
          if (/^#[0-9A-Fa-f]{6}$/.test(c.hex ?? '')) d.style.setProperty('background', c.hex);
          dots.append(d);
        }
        open.append(dots);
      }
      card.append(open);
      grid.append(card);
    }
    wrapper.append(grid);

    // Sobre e contato (os atalhos "Sobre" e "Contato" do topo trazem para cá).
    const outro = STATIONS[STATIONS.length - 1];
    if (outro?.kind === 'outro') {
      const about = el('section', 'catalog-about');
      about.id = 'catalog-about';
      about.setAttribute('aria-labelledby', 'catalog-about-title');
      const title = el('h2', 'catalog-about-title', outro.title);
      title.id = 'catalog-about-title';
      about.append(el('span', 'catalog-eyebrow', 'SOBRE E CONTATO'), title, el('p', 'catalog-lead', outro.description));
      if (outro.contactNote) about.append(el('p', 'catalog-lead', outro.contactNote));
      const privacy = el('a', 'catalog-link', 'Política de privacidade');
      privacy.href = '/privacidade';
      about.append(privacy);
      wrapper.append(about);
    }
    const footer = renderSiteFooter(FOOTER);
    if (footer) wrapper.append(footer);
    this.container.appendChild(wrapper);
    this.banners?.startAutoplay?.();
  }
}
