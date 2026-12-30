import './redirect.js'; // primeiro: leva o endereço antigo para ramazzoni.com.br
import {
  STATIONS,
  getProductById,
  getProductByStation,
  getStationByIndex,
  PRODUCTS,
  applyRemoteProducts,
  removeRetiredSamples,
} from './data/products.js';
import { loadCatalogWithRetry } from './data/CatalogService.js';
import { BootStatus } from './ui/BootStatus.js';
import { BANNERS, loadBanners } from './data/BannerService.js';
import { FOOTER, loadFooter } from './data/SiteFooter.js';
import { applyFlashSales, loadFlashSales } from './data/FlashSales.js';
import { searchWithProduct, slugFromSearch } from './data/ProductLink.js';
import { BagStore } from './state/BagStore.js';
import { Preferences } from './state/Preferences.js';
import { ProductSelection } from './state/ProductSelection.js';
import { Header } from './ui/Header.js';
import { ProductCard } from './ui/ProductCard.js';
import { BottomSheet } from './ui/BottomSheet.js';
import { ProductDetails } from './ui/ProductDetails.js';
import { ShoppingBag } from './ui/ShoppingBag.js';
import { AccountPanel } from './ui/AccountPanel.js';
import { AccountService, accountConfig, parseAuthHash, parseOAuthReturn } from './data/AccountService.js';
import { FallbackCatalog } from './ui/FallbackCatalog.js';
import { StationRail } from './navigation/StationRail.js';
import { Breakpoints } from './responsive/Breakpoints.js';
import { isWebGLAvailable } from './core/WebGLSupport.js';

// Pacote 3D baixado só quando o cliente abre a Galeria 3D (ver ensure3D).
const load3DEngine = () => import('./core/Engine3D.js');

class RamazzoniGalleryApp {
  constructor() {
    this.bootTimestamp = performance.now();
    this.preferences = new Preferences();
    this.bagStore = new BagStore();
    this.productSelection = new ProductSelection();

    this.activeStationIndex = 0;
    this.continuousProgress = 0;
    this.isManualZoomed = false;
    this.isHoverZoomed = false;
    this.isOpeningProductTransition = false;
    this.isBottomSheetExpanded = false;
    this.webglOperational = false; // motor 3D montado e funcionando
    this.webglSupported = false; // aparelho tem WebGL (o motor pode ser baixado)
    this.engineLoading = null;
    this.savedGallerySnapshot = null;
    this.openTransitionTimer = null;

    this.rafId = null;
    this.settleFramesRemaining = 0;
    this.lastFrameTime = 0;

    this.cacheDOM();
    this.initCommercialUI();
    this.initEnvironment();
    this.openProductFromLink();
  }

  // Link direto (?produto=slug): abre a peça assim que a loja monta. Link de peça que não existe é ignorado.
  openProductFromLink() {
    const slug = slugFromSearch(window.location.search);
    if (!slug) return;
    const product = PRODUCTS.find((p) => p.slug === slug);
    if (!product) { this.setProductInAddress(null); return; }
    window.setTimeout(() => this.openProductExperience(product.id), 0);
  }

  setProductInAddress(productId) {
    const slug = productId ? getProductById(productId)?.slug ?? null : null;
    const next = searchWithProduct(window.location.search, slug);
    if (next !== window.location.search) window.history.replaceState(null, '', window.location.pathname + next + window.location.hash);
  }

  cacheDOM() {
    this.headerEl = document.getElementById('site-header');
    this.webglStageEl = document.getElementById('webgl-stage');
    this.canvasEl = document.getElementById('gallery-canvas');
    this.scrollTrackEl = document.getElementById('scroll-track');
    this.stationOverlayEl = document.getElementById('station-overlay');

    this.editorialPanelEl = document.getElementById('editorial-panel');
    this.editorialKickerEl = document.getElementById('editorial-kicker');
    this.editorialTitleEl = document.getElementById('editorial-title');
    this.editorialSubtitleEl = document.getElementById('editorial-subtitle');
    this.editorialDescEl = document.getElementById('editorial-description');
    this.editorialPrimaryBtn = document.getElementById('editorial-primary-btn');
    this.editorialCatalogBtn = document.getElementById('editorial-catalog-btn');
    this.statusBannerEl = document.getElementById('status-banner');

    this.desktopCardRoot = document.getElementById('desktop-card-root');
    this.mobileSheetRoot = document.getElementById('mobile-sheet-root');
    this.stationRailEl = document.getElementById('station-rail');
    this.fallbackCatalogEl = document.getElementById('fallback-catalog');

    this.prevStationBtn = document.getElementById('btn-prev-station');
    this.nextStationBtn = document.getElementById('btn-next-station');
    this.zoomToggleBtn = document.getElementById('btn-zoom-toggle');

    this.detailsRoot = document.getElementById('product-details-root');
    this.bagRoot = document.getElementById('shopping-bag-root');
    this.announcerEl = document.getElementById('a11y-announcer');
  }

  announce(message) {
    if (!this.announcerEl) return;
    this.announcerEl.textContent = '';
    window.setTimeout(() => {
      if (this.announcerEl) {
        this.announcerEl.textContent = message;
      }
    }, 30);
  }

  setStatusBanner(message) {
    if (!this.statusBannerEl) return;
    if (!message) {
      this.statusBannerEl.hidden = true;
      this.statusBannerEl.textContent = '';
      return;
    }
    this.statusBannerEl.textContent = message;
    this.statusBannerEl.hidden = false;
  }

  handleAddToBag(productId) {
    const product = getProductById(productId);
    if (!product) return;

    const sel = this.productSelection.get(product);
    const result = this.bagStore.addItem(productId, {
      colorId: sel.colorId,
      size: sel.size,
      quantity: 1,
    });

    if (!result.ok) {
      this.productSelection.setFeedback(productId, result.error, 'error');
      this.announce(result.error);
      return false;
    }

    const okMsg = `${product.name} (${sel.size}) adicionado à sacola.`;
    this.productSelection.setFeedback(productId, okMsg, 'success');
    this.announce(okMsg);
    return true;
  }

  // "Comprar agora" na página da peça: põe na sacola (sem repetir se já estiver lá) e abre a finalização.
  handleBuyNow(productId) {
    const product = getProductById(productId);
    if (!product) return;
    const sel = this.productSelection.get(product);
    const already = sel.size && this.bagStore.getDetailedSnapshot().items
      .some((i) => i.productId === productId && i.colorId === sel.colorId && i.size === sel.size);
    if (already || this.handleAddToBag(productId)) this.shoppingBag.open('checkout');
  }

  isShopDialogOpen() {
    return Boolean(this.shoppingBag?.isOpen() || this.accountPanel?.isOpen());
  }

  // Conta do cliente: só existe com Supabase e política de privacidade configurados no build.
  initAccount() {
    const config = accountConfig(import.meta.env);
    const root = document.getElementById('account-root');
    if (!config || !root) return;
    const service = new AccountService(config, { redirectTo: `${window.location.origin}/` });
    this.accountPanel = new AccountPanel({
      container: root,
      service,
      privacyUrl: config.privacyUrl,
      onOpenStateChange: (opened) => {
        this.syncModalBodyLock();
        if (opened) this.stopRenderLoop();
        else if (!this.productDetails?.isOpen()) this.requestRender(20);
      },
    });

    // Volta do login com Google. O código sai do endereço na hora.
    const oauth = parseOAuthReturn(window.location.search, window.location.hash, service.hasPendingGoogle());
    if (oauth) {
      const params = new URLSearchParams(window.location.search);
      for (const k of ['code', 'error', 'error_code', 'error_description']) params.delete(k);
      const qs = params.toString();
      window.history.replaceState(null, '', window.location.pathname + (qs ? `?${qs}` : ''));
      window.setTimeout(() => this.accountPanel.open(() => this.accountPanel.finishGoogle(oauth)), 0);
      return;
    }

    // Retorno dos links de e-mail. O endereço é limpo na hora para o token não ficar no histórico.
    const link = parseAuthHash(window.location.hash);
    if (!link) return;
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
    window.setTimeout(() => {
      if (link.type === 'recovery') {
        this.accountPanel.open(() => this.accountPanel.showNewPassword(link.accessToken));
      } else {
        this.accountPanel.open(() => {
          this.accountPanel.showSignIn();
          this.accountPanel.say(link.type === 'signup' ? 'E-mail confirmado. Entre com sua senha.' : 'O link expirou ou já foi usado. Peça um novo.', link.type === 'error');
        });
      }
    }, 0);
  }

  // Volta do Mercado Pago (?pedido=N&pagamento=ok|pendente|falhou). O endereço é limpo na hora.
  handlePaymentReturn() {
    const params = new URLSearchParams(window.location.search);
    const number = params.get('pedido');
    const state = params.get('pagamento');
    if (!/^\d{1,12}$/.test(number ?? '') || !['ok', 'pendente', 'falhou'].includes(state) || !this.accountPanel) return;
    window.history.replaceState(null, '', window.location.pathname + window.location.hash);
    const text = {
      ok: `Pagamento do pedido #${number} recebido. A confirmação pode levar alguns instantes: acompanhe aqui.`,
      pendente: `Pedido #${number} aguardando a confirmação do pagamento. Acompanhe aqui.`,
      falhou: `O pagamento do pedido #${number} não foi concluído. Você pode tentar de novo pela sacola.`,
    }[state];
    if (state === 'ok') this.bagStore.clear();
    window.setTimeout(() => {
      this.accountPanel.open(() => this.accountPanel.showPaymentResult(number, state).catch(() => this.accountPanel.say(text)));
    }, 0);
  }

  isCameraInteractionLocked() {
    const detailsOpen = this.productDetails?.isOpen() || false;
    const bagOpen = this.isShopDialogOpen() || false;
    const catalogActive = document.body.classList.contains('is-catalog-mode');
    return (
      detailsOpen ||
      bagOpen ||
      this.isOpeningProductTransition ||
      this.isBottomSheetExpanded ||
      catalogActive
    );
  }

  syncModalBodyLock() {
    const modalOpen =
      (this.productDetails?.isOpen() || false) || (this.isShopDialogOpen() || false);
    document.documentElement.classList.toggle('is-dialog-open', modalOpen);
    document.body.classList.toggle('is-dialog-open', modalOpen);
  }

  /**
   * Jornada cinematográfica de abertura da Product Experience (PRODUCT_EXPERIENCE Seção 2):
   * Salva estação, progresso, scroll, variante e foco; aproxima suavemente a câmera (se 3D ativo
   * e sem redução de movimento), abre o painel HTML e suspende o loop WebGL.
   */
  openProductExperience(productId, triggerEl = null) {
    const product = getProductById(productId);
    if (!product || this.productDetails?.isOpen()) return;

    window.clearTimeout(this.openTransitionTimer);
    const returnFocusEl = triggerEl || document.activeElement;

    this.savedGallerySnapshot = {
      stationIndex: this.activeStationIndex,
      continuousProgress: this.continuousProgress,
      scrollY: window.scrollY,
      isManualZoomed: this.isManualZoomed,
    };

    const inCatalogMode = document.body.classList.contains('is-catalog-mode');
    const reducedMotion = this.preferences.getState().systemReducedMotion;

    if (!inCatalogMode && this.webglOperational && !reducedMotion) {
      this.isOpeningProductTransition = true;
      this.updateCameraTarget(false);
      this.requestRender(20);

      this.openTransitionTimer = window.setTimeout(() => {
        this.isOpeningProductTransition = false;
        this.productDetails.open(productId, { returnFocusEl });
        // Suspende renderização 3D enquanto o painel editorial estiver aberto (Seção 2.7 e 12)
        this.stopRenderLoop();
        this.publishDiagnostics();
      }, 210);
    } else {
      this.isOpeningProductTransition = false;
      this.productDetails.open(productId, { returnFocusEl });
      this.stopRenderLoop();
      this.publishDiagnostics();
    }
  }

  restoreGalleryFromProductExperience() {
    window.clearTimeout(this.openTransitionTimer);
    this.isOpeningProductTransition = false;
    this.isHoverZoomed = false;

    const snap = this.savedGallerySnapshot;
    const inCatalogMode = document.body.classList.contains('is-catalog-mode');

    if (snap && !inCatalogMode) {
      this.activeStationIndex = snap.stationIndex;
      this.continuousProgress = snap.continuousProgress;
      this.isManualZoomed = snap.isManualZoomed;
      window.scrollTo(0, snap.scrollY);
      this.updateCameraTarget(false);
      this.requestRender(24);
    }

    this.savedGallerySnapshot = null;
    this.refreshVisibleCards();
    this.publishDiagnostics();
  }

  initCommercialUI() {
    this.initAccount();
    this.header = new Header({
      container: this.headerEl,
      onNavigateStation: (stationIndex) => {
        // No catálogo os atalhos ficam no catálogo: o 3D só abre pelo botão "Galeria 3D".
        if (document.body.classList.contains('is-catalog-mode')) {
          const about = stationIndex >= STATIONS.length - 1 ? document.getElementById('catalog-about') : null;
          if (about) about.scrollIntoView({ behavior: 'smooth', block: 'start' });
          else window.scrollTo({ top: 0, behavior: 'smooth' });
          return;
        }
        this.navigateToStation(stationIndex);
      },
      onToggleCatalogMode: () => {
        const currentlyCatalog = document.body.classList.contains('is-catalog-mode');
        this.switchMode(currentlyCatalog ? '3d' : 'catalog');
      },
      onOpenBag: () => {
        this.shoppingBag.open();
      },
      onOpenAccount: this.accountPanel ? () => this.accountPanel.open() : null,
    });

    this.productDetails = new ProductDetails({
      container: this.detailsRoot,
      productSelection: this.productSelection,
      bagStore: this.bagStore,
      onAddToBag: (id) => this.handleBuyNow(id),
      onOpenBag: () => this.shoppingBag.open(),
      onOpenStateChange: (opened, productId) => {
        this.syncModalBodyLock();
        this.setProductInAddress(opened ? productId : null);
        if (!opened) {
          this.restoreGalleryFromProductExperience();
        }
      },
    });

    this.shoppingBag = new ShoppingBag({
      container: this.bagRoot,
      bagStore: this.bagStore,
      account: this.accountPanel?.service ?? null,
      onSignIn: () => { this.shoppingBag.close(); this.accountPanel.open(); },
      onAnnounce: (msg) => this.announce(msg),
      onOpenStateChange: (opened) => {
        this.syncModalBodyLock();
        if (opened) {
          this.stopRenderLoop();
        } else if (!this.productDetails?.isOpen()) {
          this.requestRender(16);
        }
      },
    });

    this.handlePaymentReturn();

    this.productCard = new ProductCard({
      container: this.desktopCardRoot,
      productSelection: this.productSelection,
      onAddToBag: (id) => this.handleAddToBag(id),
      onOpenDetails: (id, btnEl) => this.openProductExperience(id, btnEl),
    });

    this.bottomSheet = new BottomSheet({
      container: this.mobileSheetRoot,
      productSelection: this.productSelection,
      onAddToBag: (id) => this.handleAddToBag(id),
      onOpenDetails: (id, btnEl) => this.openProductExperience(id, btnEl),
      onExpandedChange: (expanded) => {
        this.isBottomSheetExpanded = expanded;
      },
    });

    this.fallbackCatalog = new FallbackCatalog({
      container: this.fallbackCatalogEl,
      productSelection: this.productSelection,
      onAddToBag: (id) => this.handleAddToBag(id),
      onOpenDetails: (id, btnEl) => this.openProductExperience(id, btnEl),
      onReturnTo3D: () => this.switchMode('3d'),
    });

    this.stationRail = new StationRail({
      container: this.stationRailEl,
      onSelectStation: (index) => this.navigateToStation(index),
    });

    // Reage a qualquer mudança de cor, tamanho ou feedback em ProductSelection
    this.productSelection.subscribe(({ productId, selection, reason }) => {
      if (reason === 'color' && this.exhibitions) {
        this.exhibitions.setProductColorVariant(productId, selection.colorId).then(() => {
          if (!this.productDetails?.isOpen()) {
            this.requestRender(16);
          }
        });
      }
      this.refreshVisibleCards();
    });

    // Sincroniza contador da sacola no cabeçalho
    const initialBag = this.bagStore.getDetailedSnapshot();
    this.header.updateBagCount(initialBag.totalItems);
    if (initialBag.recoveredFromCorruption) {
      this.announce('Dados inválidos anteriores da sacola foram limpos com segurança.');
    }

    this.bagStore.subscribe((snapshot) => {
      this.header.updateBagCount(snapshot.totalItems);
    });

    this.editorialPrimaryBtn?.addEventListener('click', () => {
      this.navigateToStation(1);
    });

    this.editorialCatalogBtn?.addEventListener('click', () => {
      this.switchMode('catalog');
    });

    this.prevStationBtn?.addEventListener('click', () => {
      this.navigateToStation(this.activeStationIndex - 1);
    });

    this.nextStationBtn?.addEventListener('click', () => {
      this.navigateToStation(this.activeStationIndex + 1);
    });

    this.zoomToggleBtn?.addEventListener('click', () => {
      this.isManualZoomed = !this.isManualZoomed;
      this.zoomToggleBtn.setAttribute('aria-pressed', this.isManualZoomed ? 'true' : 'false');
      this.zoomToggleBtn.textContent = this.isManualZoomed ? 'Recuar vista' : 'Aproximar peça';
      this.updateCameraTarget();
      this.requestRender(35);
    });
  }

  initEnvironment() {
    const params = new URLSearchParams(window.location.search);
    const forceNoWebGL = params.get('nowebgl') === '1';
    // A loja abre no catálogo; a Galeria 3D é opcional (botão "Galeria 3D" ou ?mode=3d).
    const want3d = params.get('mode') === '3d';
    const prefState = this.preferences.getState();

    this.breakpoints = new Breakpoints({
      stageElement: this.webglStageEl || document.documentElement,
      onChange: (vp) => this.handleViewportChange(vp),
    });

    if (forceNoWebGL || !isWebGLAvailable()) {
      this.webglOperational = false;
      this.activateCatalogFallback(
        'Aceleração 3D WebGL indisponível neste dispositivo ou navegador. O catálogo editorial completo foi ativado automaticamente.'
      );
      this.publishDiagnostics();
      return;
    }
    this.webglSupported = true;

    if (!want3d) {
      // Abre no catálogo sem baixar o 3D; o pacote vem quando o cliente clicar em "Galeria 3D".
      this.switchMode('catalog', { quiet: true });
    } else {
      this.ensure3D().then((ok) => {
        if (!ok) return;
        this.applyStationUI(0);
        if (prefState.systemReducedMotion) {
          this.setStatusBanner(
            'Movimento reduzido detectado: transições suavizadas. O Catálogo Convencional também está disponível no topo.'
          );
        }
      });
    }

    this.publishDiagnostics();
  }

  // Baixa e monta o motor 3D uma única vez. Falha (rede ou GPU) leva ao catálogo, nunca derruba a loja.
  ensure3D() {
    if (this.webglOperational) return Promise.resolve(true);
    if (!this.webglSupported) return Promise.resolve(false);
    if (!this.engineLoading) {
      this.engineLoading = load3DEngine()
        .then((engine) => {
          try {
            this.setup3DEngine(engine);
          } catch (error) {
            this.webglSupported = false; // a placa de vídeo recusou: não adianta tentar de novo
            throw error;
          }
          this.webglOperational = true;
          this.publishDiagnostics();
          return true;
        })
        .catch(() => {
          this.engineLoading = null;
          this.webglOperational = false;
          this.activateCatalogFallback(
            'Não foi possível carregar a Galeria 3D agora. Você está visualizando o catálogo editorial completo.'
          );
          this.publishDiagnostics();
          return false;
        });
    }
    return this.engineLoading;
  }

  setup3DEngine(E) {
    const vp = this.breakpoints.getState();
    const prefState = this.preferences.getState();
    const initialQuality = prefState.systemReducedMotion ? 'economy' : 'balanced';

    this.fpsMonitor = new E.FPSMonitor();
    this.qualityManager = new E.QualityManager({
      initialProfile: initialQuality,
      onProfileChange: (profile) => this.applyQualityProfile(profile),
    });

    const activeProfile = this.qualityManager.getProfile();

    this.galleryScene = new E.GalleryScene();
    this.galleryCamera = new E.GalleryCamera({ width: vp.width, height: vp.height });

    this.galleryRenderer = new E.GalleryRenderer({
      canvas: this.canvasEl,
      scene: this.galleryScene.scene,
      camera: this.galleryCamera.camera,
      onContextLost: () => {
        this.setStatusBanner(
          'Contexto WebGL pausado pelo sistema. Sua sacola e a Product Experience permanecem operacionais.'
        );
      },
      onContextRestored: () => {
        this.setStatusBanner(null);
        if (!this.productDetails?.isOpen()) {
          this.requestRender(30);
        }
      },
    });

    this.adaptiveResolution = new E.AdaptiveResolution(this.galleryRenderer);

    this.assetLoader = new E.AssetLoader({
      onAssetError: () => {
        this.setStatusBanner(
          'Alguma imagem de exposição não pôde ser carregada; consulte o Catálogo para visualização alternativa.'
        );
        if (!this.productDetails?.isOpen()) {
          this.requestRender(10);
        }
      },
      onTextureReady: () => {
        this.galleryRenderer?.requestShadowUpdate();
        if (!this.productDetails?.isOpen()) {
          this.requestRender(16);
        }
      },
    });

    this.architecture = new E.GalleryArchitecture({ textureSize: activeProfile.textureSize });
    this.lighting = new E.GalleryLighting();
    this.exhibitions = new E.GalleryExhibitions({ assetLoader: this.assetLoader });

    this.galleryScene.add(this.architecture.group);
    this.galleryScene.add(this.lighting.group);
    this.galleryScene.add(this.exhibitions.group);

    this.mobileCameraProfile = new E.MobileCameraProfile(this.exhibitions);
    this.desktopCameraProfile = new E.DesktopCameraProfile(this.exhibitions);

    this.applyQualityProfile(activeProfile);
    this.updateCameraTarget(true);

    this.exhibitions
      .loadProgressiveTextures({
        profileId: activeProfile.id,
        anisotropy: activeProfile.anisotropy,
      })
      .then(() => {
        if (!this.productDetails?.isOpen()) {
          this.requestRender(20);
        }
      });

    this.scrollController = new E.ScrollController({
      trackElement: this.scrollTrackEl,
      isLocked: () => this.isCameraInteractionLocked(),
      onProgressChange: (progress) => {
        this.continuousProgress = progress;
        this.updateCameraTarget(false);
        this.requestRender(25);
      },
      onSettledStationChange: (stationIdx) => {
        if (stationIdx !== this.activeStationIndex) {
          this.isManualZoomed = false;
          this.isHoverZoomed = false;
          this.applyStationUI(stationIdx);
          this.updateCameraTarget(false);
          this.requestRender(25);
        }
      },
    });

    this.touchController = new E.TouchController({
      canvas: this.canvasEl,
      camera: this.galleryCamera.camera,
      interactiveMeshes: this.exhibitions.interactiveMeshes,
      getActiveStation: () => this.activeStationIndex,
      isInteractionLocked: () => this.isCameraInteractionLocked(),
      onHoverZoomChange: (hovered) => {
        this.isHoverZoomed = hovered;
        this.updateCameraTarget(false);
        this.requestRender(30);
      },
      onFrameActivate: (productId) => {
        this.openProductExperience(productId, this.canvasEl);
      },
    });

    this.handleVisibilityChange = () => {
      if (document.hidden) {
        this.fpsMonitor.isActive = false;
        this.stopRenderLoop();
      } else {
        this.fpsMonitor.reset();
        this.fpsMonitor.isActive = true;
        if (!this.productDetails?.isOpen() && !this.isShopDialogOpen()) {
          this.requestRender(20);
        }
      }
    };
    document.addEventListener('visibilitychange', this.handleVisibilityChange);

    this.galleryRenderer.render();
    this.galleryInteractiveMs = Math.round(performance.now() - this.bootTimestamp);
    performance.mark('ramazzoni:gallery-interactive');
    this.requestRender(24);
  }

  applyQualityProfile(profile) {
    if (!this.galleryRenderer) return;
    this.lighting?.applyQualityProfile(profile);
    this.adaptiveResolution?.applyProfile(profile);
    this.galleryRenderer.applyQualityProfile(profile);
    this.assetLoader?.updateAnisotropy(profile.anisotropy);
    this.exhibitions?.applyQualityProfile(profile);
    this.publishDiagnostics();
    if (!this.productDetails?.isOpen()) {
      this.requestRender(12);
    }
  }

  handleViewportChange(vp) {
    if (this.galleryCamera && this.galleryRenderer) {
      this.galleryCamera.resize(vp.width, vp.height);
      this.adaptiveResolution?.sync();
      this.galleryRenderer.resize(vp.width, vp.height);
      if (!this.productDetails?.isOpen()) {
        this.scrollController?.preserveStationOnResize();
        this.updateCameraTarget(true);
        this.requestRender(18);
      }
    }
    this.refreshVisibleCards();
    if (this.productDetails?.isOpen()) {
      this.productDetails.renderPreservingScroll();
    }
    this.publishDiagnostics();
  }

  updateCameraTarget(immediate = false) {
    if (!this.galleryCamera || !this.mobileCameraProfile || !this.desktopCameraProfile) return;
    const vp = this.breakpoints.getState();
    const effectiveZoom =
      this.isOpeningProductTransition ||
      this.isManualZoomed ||
      (vp.isDesktop && this.isHoverZoomed);
    const cameraDriver = vp.isMobile ? this.mobileCameraProfile : this.desktopCameraProfile;
    const pose = cameraDriver.evaluateProgress(this.continuousProgress, vp, effectiveZoom);
    this.galleryCamera.setTarget(pose, immediate);
  }

  navigateToStation(stationIndex) {
    const safeIdx = Math.max(0, Math.min(STATIONS.length - 1, stationIndex));
    if (this.isBottomSheetExpanded) {
      this.bottomSheet.setExpanded(false);
    }
    const reduced = this.preferences.getState().systemReducedMotion;
    if (this.scrollController) {
      this.scrollController.goToStation(safeIdx, { reducedMotion: reduced });
    } else {
      this.applyStationUI(safeIdx);
    }
  }

  applyStationUI(stationIndex) {
    this.activeStationIndex = stationIndex;
    const station = getStationByIndex(stationIndex);
    const product = getProductByStation(stationIndex);

    this.stationRail?.setActiveStation(stationIndex);

    if (this.prevStationBtn) {
      this.prevStationBtn.disabled = stationIndex <= 0;
    }
    if (this.nextStationBtn) {
      this.nextStationBtn.disabled = stationIndex >= STATIONS.length - 1;
    }

    if (this.zoomToggleBtn) {
      this.zoomToggleBtn.hidden = !product;
      this.zoomToggleBtn.setAttribute('aria-pressed', this.isManualZoomed ? 'true' : 'false');
      this.zoomToggleBtn.textContent = this.isManualZoomed ? 'Recuar vista' : 'Aproximar peça';
    }

    if (this.editorialPanelEl) {
      if (station.kind === 'intro' || station.kind === 'outro') {
        this.editorialPanelEl.hidden = false;
        this.editorialKickerEl.textContent =
          station.kind === 'intro'
            ? 'ESTAÇÃO 00 · ENTRADA INSTITUCIONAL'
            : `ESTAÇÃO ${station.code} · ENCERRAMENTO`;
        this.editorialTitleEl.textContent = station.title;
        this.editorialSubtitleEl.textContent = station.subtitle;
        this.editorialDescEl.textContent = station.contactNote
          ? `${station.description} ${station.contactNote}`
          : station.description;
        if (this.editorialPrimaryBtn) {
          this.editorialPrimaryBtn.textContent =
            station.kind === 'intro' ? 'Explorar Galeria' : 'Rever Exposições';
        }
      } else {
        this.editorialPanelEl.hidden = true;
      }
    }

    this.stationOverlayEl?.classList.toggle('has-mobile-sheet', Boolean(product));
    this.productCard?.showProduct(product);
    this.bottomSheet?.showProduct(product);
    this.publishDiagnostics();
  }

  refreshVisibleCards() {
    const product = getProductByStation(this.activeStationIndex);
    this.productCard?.showProduct(product);
    this.bottomSheet?.showProduct(product);
    if (!this.fallbackCatalogEl?.hidden) {
      this.fallbackCatalog?.render();
    }
  }

  activateCatalogFallback(reasonMessage) {
    document.body.classList.add('is-catalog-mode');
    this.header?.updateCatalogMode(true, false);
    this.fallbackCatalog?.show({
      reasonMessage,
      webglAvailable: false,
    });
  }

  switchMode(mode, { quiet = false } = {}) {
    if (mode === 'catalog') {
      document.body.classList.add('is-catalog-mode');
      this.preferences.setViewMode('catalog');
      this.header?.updateCatalogMode(true, this.webglSupported);
      this.stopRenderLoop();
      this.fallbackCatalog?.show({
        webglAvailable: this.webglSupported,
      });
      window.scrollTo({ top: 0, behavior: 'auto' });
      if (!quiet) this.announce('Catálogo editorial acessível ativado.');
    } else if (!this.webglOperational && this.webglSupported) {
      if (!this.engineLoading) this.announce('Carregando a Galeria 3D…');
      this.ensure3D().then((ok) => { if (ok) this.switchMode('3d', { quiet }); });
      return;
    } else if (this.webglOperational) {
      document.body.classList.remove('is-catalog-mode');
      this.preferences.setViewMode('3d');
      this.header?.updateCatalogMode(false, true);
      this.fallbackCatalog?.hide();
      this.scrollController?.preserveStationOnResize();
      this.updateCameraTarget(true);
      this.requestRender(30);
      this.announce('Galeria 3D interativa ativada.');
    }
    this.publishDiagnostics();
  }

  requestRender(extraFrames = 16) {
    if (!this.webglOperational || document.hidden) return;
    if (document.body.classList.contains('is-catalog-mode')) return;
    if (this.productDetails?.isOpen() || this.isShopDialogOpen()) return;

    this.settleFramesRemaining = Math.max(this.settleFramesRemaining, extraFrames);
    if (this.rafId === null) {
      this.lastFrameTime = performance.now();
      this.rafId = window.requestAnimationFrame((ts) => this.tick(ts));
    }
  }

  stopRenderLoop() {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  tick(nowMs) {
    this.rafId = null;
    if (
      !this.webglOperational ||
      document.hidden ||
      document.body.classList.contains('is-catalog-mode') ||
      this.productDetails?.isOpen() ||
      this.isShopDialogOpen()
    ) {
      return;
    }

    const deltaSeconds = Math.max(0.001, (nowMs - this.lastFrameTime) / 1000);
    this.lastFrameTime = nowMs;

    const reducedMotion = this.preferences.getState().systemReducedMotion;
    const cameraMoving = this.galleryCamera.update(deltaSeconds, reducedMotion);
    this.galleryRenderer.render();

    if (cameraMoving) {
      const metrics = this.fpsMonitor.recordFrame(nowMs);
      this.qualityManager.evaluate(metrics, nowMs);
      this.settleFramesRemaining = Math.max(this.settleFramesRemaining, 10);
    } else {
      this.settleFramesRemaining -= 1;
    }

    if (cameraMoving || this.settleFramesRemaining > 0) {
      this.rafId = window.requestAnimationFrame((ts) => this.tick(ts));
    }
  }

  publishDiagnostics() {
    window.__RAMAZZONI_DIAGNOSTICS__ = Object.freeze({
      webglOperational: this.webglOperational,
      catalogMode: document.body.classList.contains('is-catalog-mode'),
      productExperienceOpen: this.productDetails?.isOpen() || false,
      renderLoopActive: this.rafId !== null,
      activeStation: this.activeStationIndex,
      viewport: this.breakpoints?.getState() || null,
      qualityProfile: this.qualityManager?.getProfile()?.id || 'none',
      galleryInteractiveMs: this.galleryInteractiveMs || null,
      drawCalls: this.galleryRenderer?.renderer?.info?.render?.calls ?? null,
    });
  }
}

// Catálogo publicado (Fase 6): se o Supabase estiver configurado, estações com produto publicado
// substituem o conteúdo demonstrativo. Sem configuração ou com falha, a loja segue com o catálogo embutido.
async function bootstrap() {
  performance.mark('ramazzoni:dom-ready');
  const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
  const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (supabaseUrl && publishableKey) {
    // Com o painel ligado, a loja só abre com a coleção real: internet lenta mostra "carregando" e tenta
    // de novo; se não der, aviso com "Tentar de novo" (nunca as peças de exemplo no lugar).
    const boot = new BootStatus();
    const baseProducts = [...PRODUCTS];
    const [remote, banners, sales, footer] = await Promise.all([
      loadCatalogWithRetry({ supabaseUrl, publishableKey, baseProducts, onRetry: (n) => boot.slow(n) }),
      loadBanners({ supabaseUrl, publishableKey, timeoutMs: 6000 }),
      loadFlashSales({ supabaseUrl, publishableKey, timeoutMs: 6000 }),
      loadFooter({ supabaseUrl, publishableKey, timeoutMs: 6000 }),
    ]);
    if (!remote) {
      boot.failed(() => { boot.done(); bootstrap(); });
      return;
    }
    boot.done();
    applyRemoteProducts(remote);
    try { applyFlashSales(PRODUCTS, sales); } catch { /* oferta nunca derruba a loja */ }
    BANNERS.push(...banners);
    Object.assign(FOOTER, footer);
  }
  const removed = removeRetiredSamples();
  for (let i = 0; i < removed; i += 1) document.querySelector('#scroll-track .scroll-segment:last-child')?.remove();
  new RamazzoniGalleryApp();
}

window.addEventListener('DOMContentLoaded', bootstrap);
