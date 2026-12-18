import { BRAND_INFO, STATIONS } from '../data/products.js';
import { formatBagCountLabel } from '../utils/Formatters.js';

export class Header {
  constructor({
    container,
    onNavigateStation,
    onToggleCatalogMode,
    onOpenBag,
    onOpenAccount,
  }) {
    this.container = container;
    this.onNavigateStation = onNavigateStation;
    this.onToggleCatalogMode = onToggleCatalogMode;
    this.onOpenBag = onOpenBag;
    this.onOpenAccount = onOpenAccount;

    this.bagBadgeEl = null;
    this.bagBtnEl = null;
    this.modeToggleBtnEl = null;

    this.render();
  }

  render() {
    if (!this.container) return;
    this.container.replaceChildren();

    const inner = document.createElement('div');
    inner.className = 'header-inner';

    // Marca / Retorno à Estação 00
    const brandBtn = document.createElement('button');
    brandBtn.type = 'button';
    brandBtn.className = 'brand-button';
    brandBtn.setAttribute('aria-label', 'RAMAZZONI — THE GALLERY: voltar à entrada');
    brandBtn.addEventListener('click', () => {
      if (typeof this.onNavigateStation === 'function') {
        this.onNavigateStation(0);
      }
    });

    const crestImg = document.createElement('img');
    crestImg.src = BRAND_INFO.crestImage;
    crestImg.alt = '';
    crestImg.width = 38;
    crestImg.height = 28;
    crestImg.className = 'brand-crest-sm';

    const textGroup = document.createElement('span');
    textGroup.className = 'brand-text-group';

    const nameEl = document.createElement('span');
    nameEl.className = 'brand-name';
    nameEl.textContent = BRAND_INFO.shortName;

    const sloganEl = document.createElement('span');
    sloganEl.className = 'brand-slogan';
    sloganEl.textContent = BRAND_INFO.slogan;

    textGroup.append(nameEl, sloganEl);
    brandBtn.append(crestImg, textGroup);

    // Navegação institucional rápida (Coleções -> 01, Sobre -> 06, Contato -> 06)
    const nav = document.createElement('nav');
    nav.className = 'header-nav';
    nav.setAttribute('aria-label', 'Atalhos institucionais');

    const navItems = [
      { label: 'Coleções', station: 1 },
      { label: 'Sobre', station: STATIONS.length - 1 },
      { label: 'Contato', station: STATIONS.length - 1 },
    ];

    for (const item of navItems) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'header-link-btn';
      btn.textContent = item.label;
      btn.addEventListener('click', () => {
        if (typeof this.onNavigateStation === 'function') {
          this.onNavigateStation(item.station);
        }
      });
      nav.appendChild(btn);
    }

    // Ações (Alternar Catálogo Acessível + Sacola Demonstrativa)
    const actions = document.createElement('div');
    actions.className = 'header-actions';

    this.modeToggleBtnEl = document.createElement('button');
    this.modeToggleBtnEl.type = 'button';
    this.modeToggleBtnEl.className = 'mode-toggle-btn';
    this.modeToggleBtnEl.textContent = 'Catálogo';
    this.modeToggleBtnEl.setAttribute('aria-pressed', 'false');
    this.modeToggleBtnEl.setAttribute(
      'aria-label',
      'Alternar entre galeria 3D e catálogo editorial acessível'
    );
    this.modeToggleBtnEl.addEventListener('click', () => {
      if (typeof this.onToggleCatalogMode === 'function') {
        this.onToggleCatalogMode();
      }
    });

    this.bagBtnEl = document.createElement('button');
    this.bagBtnEl.type = 'button';
    this.bagBtnEl.className = 'bag-trigger-btn';
    this.bagBtnEl.setAttribute('aria-label', formatBagCountLabel(0));
    this.bagBtnEl.addEventListener('click', () => {
      if (typeof this.onOpenBag === 'function') {
        this.onOpenBag();
      }
    });

    const bagLabel = document.createElement('span');
    bagLabel.textContent = 'Sacola';

    this.bagBadgeEl = document.createElement('span');
    this.bagBadgeEl.className = 'bag-badge';
    this.bagBadgeEl.textContent = '0';

    this.bagBtnEl.append(bagLabel, this.bagBadgeEl);
    actions.append(this.modeToggleBtnEl);
    if (typeof this.onOpenAccount === 'function') {
      const accountBtn = document.createElement('button');
      accountBtn.type = 'button';
      accountBtn.className = 'mode-toggle-btn';
      accountBtn.textContent = 'Conta';
      accountBtn.setAttribute('aria-label', 'Minha conta');
      accountBtn.addEventListener('click', () => this.onOpenAccount());
      actions.append(accountBtn);
    }
    actions.append(this.bagBtnEl);

    inner.append(brandBtn, nav, actions);
    this.container.appendChild(inner);
  }

  updateBagCount(totalItems) {
    if (!this.bagBadgeEl || !this.bagBtnEl) return;
    this.bagBadgeEl.textContent = String(totalItems);
    this.bagBtnEl.setAttribute('aria-label', formatBagCountLabel(totalItems));
  }

  updateCatalogMode(isCatalogMode, webglSupported = true) {
    if (!this.modeToggleBtnEl) return;
    if (!webglSupported) {
      this.modeToggleBtnEl.textContent = 'Modo Editorial';
      this.modeToggleBtnEl.disabled = true;
      this.modeToggleBtnEl.setAttribute('aria-pressed', 'true');
      return;
    }

    this.modeToggleBtnEl.disabled = false;
    this.modeToggleBtnEl.textContent = isCatalogMode ? 'Voltar ao 3D' : 'Catálogo';
    this.modeToggleBtnEl.setAttribute('aria-pressed', isCatalogMode ? 'true' : 'false');
  }
}
