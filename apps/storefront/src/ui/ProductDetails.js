import {
  BRAND_INFO,
  getMediaListForColor,
  getProductById,
  getVariantForSelection,
} from '../data/products.js';
import { formatBagCountLabel, formatCentsToBRL } from '../utils/Formatters.js';
import { ProductMedia } from './product/ProductMedia.js';
import { ProductLightbox } from './product/ProductLightbox.js';
import { ProductInformation } from './product/ProductInformation.js';
import { SizeGuide } from './product/SizeGuide.js';

export class ProductDetails {
  constructor({
    container,
    productSelection,
    bagStore,
    onAddToBag,
    onOpenBag,
    onOpenStateChange,
  }) {
    this.container = container;
    this.productSelection = productSelection;
    this.bagStore = bagStore;
    this.onAddToBag = onAddToBag;
    this.onOpenBag = onOpenBag;
    this.onOpenStateChange = onOpenStateChange;

    this.activeProductId = null;
    this.returnFocusEl = null;
    this.dialogEl = null;
    this.scrollBodyEl = null;
    this.bagCountSpan = null;
    this.bagTriggerBtn = null;

    this.sizeGuide = new SizeGuide();
    this.productInfo = new ProductInformation({ sizeGuide: this.sizeGuide });

    this.lightbox = new ProductLightbox({
      onIndexChange: (nextIdx) => {
        if (this.activeProductId) {
          this.productSelection.setActiveMediaIndex(this.activeProductId, nextIdx);
        }
      },
      onClose: () => {
        this.renderPreservingScroll();
      },
    });

    this.productMedia = new ProductMedia({
      onSelectMediaIndex: (idx) => {
        if (this.activeProductId) {
          this.productSelection.setActiveMediaIndex(this.activeProductId, idx);
        }
      },
      onOpenZoom: (triggerEl) => {
        if (!this.activeProductId || !this.dialogEl) return;
        const product = getProductById(this.activeProductId);
        const sel = this.productSelection.get(product);
        const mediaList = getMediaListForColor(product, sel.colorId);
        this.lightbox.open({
          container: this.dialogEl,
          mediaList,
          activeIndex: sel.activeMediaIndex,
          returnFocusEl: triggerEl,
        });
      },
    });

    this.unsubSelection = this.productSelection.subscribe(({ productId, selection, reason }) => {
      if (this.isOpen() && productId === this.activeProductId && !this.lightbox.isOpen()) {
        // Quando apenas a foto ativa muda, faz crossfade suave in-place sem recriar o DOM do painel
        if (reason === 'media') {
          const handled = this.productMedia.updateActiveIndex(selection.activeMediaIndex);
          if (handled) return;
        }
        this.renderPreservingScroll();
      }
    });

    this.unsubBag = this.bagStore.subscribe((snapshot) => {
      this.syncHeaderBagCount(snapshot.totalItems);
    });

    this.handleKeyDown = this.onKeyDown.bind(this);
    window.addEventListener('keydown', this.handleKeyDown);
  }

  isOpen() {
    return Boolean(this.activeProductId);
  }

  setBackgroundInert(makeInert) {
    const targets = [
      document.getElementById('site-header'),
      document.getElementById('main-experience'),
    ];
    for (const el of targets) {
      if (!el) continue;
      if (makeInert) {
        el.setAttribute('inert', '');
        el.setAttribute('aria-hidden', 'true');
      } else {
        el.removeAttribute('inert');
        el.removeAttribute('aria-hidden');
      }
    }
  }

  open(productId, { returnFocusEl = null } = {}) {
    const product = getProductById(productId);
    if (!product) return;

    this.returnFocusEl = returnFocusEl || document.activeElement;
    this.activeProductId = productId;
    this.setBackgroundInert(true);

    if (typeof this.onOpenStateChange === 'function') {
      this.onOpenStateChange(true, productId);
    }

    this.render({ focusInitial: true, savedScrollTop: 0 });
  }

  close() {
    if (!this.activeProductId) return;
    if (this.lightbox.isOpen()) {
      this.lightbox.close();
    }

    const closedProductId = this.activeProductId;
    this.activeProductId = null;
    this.dialogEl = null;
    this.scrollBodyEl = null;

    if (this.container) {
      this.container.replaceChildren();
    }

    this.setBackgroundInert(false);

    if (typeof this.onOpenStateChange === 'function') {
      this.onOpenStateChange(false, closedProductId);
    }

    if (this.returnFocusEl && typeof this.returnFocusEl.focus === 'function') {
      this.returnFocusEl.focus();
    }
  }

  onKeyDown(event) {
    if (!this.isOpen()) return;

    // Escape fecha primeiro o Lightbox; somente depois fecha a Product Experience (Seção 12)
    if (this.lightbox.isOpen()) {
      this.lightbox.handleKeyDown(event);
      return;
    }

    // Se a sacola estiver aberta por cima, deixa a sacola tratar o Escape
    const bagModal = document.querySelector('#shopping-bag-root [role="dialog"]');
    if (bagModal) return;

    if (event.key === 'Escape') {
      event.preventDefault();
      this.close();
      return;
    }

    // Navegação por setas entre as fotos quando o foco não está em controles de formulário
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      const product = getProductById(this.activeProductId);
      if (!product) return;
      const sel = this.productSelection.get(product);
      const mediaList = getMediaListForColor(product, sel.colorId);
      if (mediaList.length > 1) {
        event.preventDefault();
        const total = mediaList.length;
        const delta = event.key === 'ArrowRight' ? 1 : -1;
        this.productSelection.setActiveMediaIndex(
          product.id,
          (sel.activeMediaIndex + delta + total) % total
        );
      }
      return;
    }

    // Contenção de foco (Focus Trap WCAG 2.2 AA)
    if (event.key === 'Tab' && this.dialogEl) {
      const focusables = Array.from(
        this.dialogEl.querySelectorAll(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      ).filter((el) => !el.closest('[hidden]'));

      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  }

  syncHeaderBagCount(totalItems) {
    if (this.bagCountSpan) {
      this.bagCountSpan.textContent = `(${totalItems})`;
    }
    if (this.bagTriggerBtn) {
      this.bagTriggerBtn.setAttribute('aria-label', formatBagCountLabel(totalItems));
    }
  }

  renderPreservingScroll() {
    const savedScrollTop = this.scrollBodyEl ? this.scrollBodyEl.scrollTop : 0;
    this.render({ focusInitial: false, savedScrollTop });
  }

  render({ focusInitial = false, savedScrollTop = 0 } = {}) {
    if (!this.container || !this.activeProductId) return;
    const product = getProductById(this.activeProductId);
    if (!product) return;

    this.container.replaceChildren();
    const selection = this.productSelection.get(product);
    const mediaList = getMediaListForColor(product, selection.colorId);
    const bagSnap = this.bagStore.getDetailedSnapshot();

    const overlay = document.createElement('div');
    overlay.className = 'pe-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'pe-product-title');
    this.dialogEl = overlay;

    // 1. Cabeçalho Minimalista Editorial (Voltar à galeria | RAMAZZONI | Sacola (N))
    const header = document.createElement('header');
    header.className = 'pe-header';

    const backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'pe-back-btn';
    backBtn.setAttribute('aria-label', 'Voltar à galeria');

    const backDesktopTxt = document.createElement('span');
    backDesktopTxt.className = 'pe-back-label-desktop';
    backDesktopTxt.textContent = '← Voltar à galeria';

    const backMobileTxt = document.createElement('span');
    backMobileTxt.className = 'pe-back-label-mobile';
    backMobileTxt.textContent = '‹ Galeria';

    backBtn.append(backDesktopTxt, backMobileTxt);
    backBtn.addEventListener('click', () => this.close());

    const brandTitle = document.createElement('span');
    brandTitle.className = 'pe-brand-wordmark';
    brandTitle.textContent = BRAND_INFO.shortName;

    const bagBtn = document.createElement('button');
    bagBtn.type = 'button';
    bagBtn.className = 'pe-bag-btn';
    bagBtn.setAttribute('aria-label', formatBagCountLabel(bagSnap.totalItems));
    bagBtn.addEventListener('click', () => {
      if (typeof this.onOpenBag === 'function') {
        this.onOpenBag();
      }
    });

    const bagWord = document.createElement('span');
    bagWord.textContent = 'Sacola ';

    const bagCount = document.createElement('span');
    bagCount.className = 'pe-bag-count';
    bagCount.textContent = `(${bagSnap.totalItems})`;
    this.bagCountSpan = bagCount;
    this.bagTriggerBtn = bagBtn;

    bagBtn.append(bagWord, bagCount);
    header.append(backBtn, brandTitle, bagBtn);

    // 2. Corpo Editorial Rolável (Desktop ~65% Mídia / ~35% Info; Mobile empilhado)
    const scrollArea = document.createElement('div');
    scrollArea.className = 'pe-scroll-body';
    this.scrollBodyEl = scrollArea;

    const grid = document.createElement('div');
    grid.className = 'pe-editorial-grid';

    const mediaNode = this.productMedia.render({
      product,
      mediaList,
      activeIndex: selection.activeMediaIndex,
    });

    const infoNode = this.productInfo.render({
      product,
      selection,
      onSelectColor: (colorId) => {
        this.productSelection.selectColor(product.id, colorId);
      },
      onSelectSize: (size) => {
        this.productSelection.selectSize(product.id, size);
      },
      onAddToBag: () => {
        this.onAddToBag(product.id);
      },
      onRequestRedraw: () => {
        this.renderPreservingScroll();
      },
    });

    grid.append(mediaNode, infoNode);
    scrollArea.appendChild(grid);

    // 3. Barra Inferior Fixa Mobile First com Safe-Area (Seção 5)
    const mobileBar = document.createElement('footer');
    mobileBar.className = 'pe-mobile-sticky-bar';

    const mobilePriceInfo = document.createElement('div');
    mobilePriceInfo.className = 'pe-mobile-bar-meta';

    const activeVariant = selection.size
      ? getVariantForSelection(product, selection.colorId, selection.size)
      : null;
    const priceCents =
      activeVariant && Number.isInteger(activeVariant.priceCents)
        ? activeVariant.priceCents
        : product.priceCents;

    const mobilePriceVal = document.createElement('span');
    mobilePriceVal.className = 'pe-mobile-bar-price';
    mobilePriceVal.textContent = Number.isInteger(priceCents)
      ? formatCentsToBRL(priceCents)
      : 'Sob consulta';

    const mobileSizeHint = document.createElement('span');
    mobileSizeHint.className = 'pe-mobile-bar-variant';
    mobileSizeHint.textContent = selection.size
      ? `Tam. ${selection.size}`
      : 'Selecione o tamanho';

    mobilePriceInfo.append(mobilePriceVal, mobileSizeHint);

    const mobileAddBtn = document.createElement('button');
    mobileAddBtn.type = 'button';
    mobileAddBtn.className = 'pe-btn-primary pe-mobile-add-btn';
    mobileAddBtn.textContent = 'Comprar agora';
    mobileAddBtn.addEventListener('click', () => {
      this.onAddToBag(product.id);
    });

    mobileBar.append(mobilePriceInfo, mobileAddBtn);

    overlay.append(header, scrollArea, mobileBar);
    this.container.appendChild(overlay);

    if (savedScrollTop > 0) {
      scrollArea.scrollTop = savedScrollTop;
    }

    if (focusInitial) {
      backBtn.focus();
    }
  }

  dispose() {
    window.removeEventListener('keydown', this.handleKeyDown);
    if (this.unsubSelection) this.unsubSelection();
    if (this.unsubBag) this.unsubBag();
    this.setBackgroundInert(false);
    if (this.container) {
      this.container.replaceChildren();
    }
  }
}
