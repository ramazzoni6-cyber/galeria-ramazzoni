// Banners no topo do catálogo. Com mais de um, passam sozinhos a cada 6 s (param com o mouse em cima,
// com foco do teclado, com a aba escondida e para quem pediu menos movimento). Só createElement.
const INTERVAL_MS = 6000;

export function createBannerCarousel(banners, { win = window } = {}) {
  if (!Array.isArray(banners) || !banners.length) return null;
  const el = (tag, className, text) => {
    const n = document.createElement(tag);
    if (className) n.className = className;
    if (text !== undefined) n.textContent = text;
    return n;
  };
  const root = el('section', 'site-banners');
  root.setAttribute('aria-roledescription', 'carrossel');
  root.setAttribute('aria-label', 'Destaques da loja');
  const first = banners[0];
  root.style.setProperty('--banner-ratio', `${first.width} / ${first.height}`);
  const track = el('div', 'site-banners-track');
  track.setAttribute('aria-live', 'off');

  const slides = banners.map((b, i) => {
    const slide = el('div', 'site-banner');
    slide.setAttribute('role', 'group');
    slide.setAttribute('aria-roledescription', 'banner');
    slide.setAttribute('aria-label', `${i + 1} de ${banners.length}`);
    const picture = document.createElement('picture');
    const source = document.createElement('source');
    source.type = 'image/webp';
    source.srcset = b.srcsetWebp;
    source.sizes = '(min-width: 1240px) 1240px, 100vw';
    const img = document.createElement('img');
    Object.assign(img, { src: b.fallbackSrc, alt: b.alt, width: b.width, height: b.height, decoding: 'async', loading: 'eager' });
    img.setAttribute('fetchpriority', i === 0 ? 'high' : 'low'); // todos carregam já: a troca não pisca
    picture.append(source, img);
    if (b.link) {
      const a = document.createElement('a');
      a.href = b.link;
      a.className = 'site-banner-link';
      if (b.external) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
      a.append(picture);
      slide.append(a);
    } else {
      slide.append(picture);
    }
    slide.hidden = i !== 0;
    track.append(slide);
    return slide;
  });
  root.append(track);
  if (banners.length === 1) return root;

  let index = 0;
  const dots = el('div', 'site-banners-dots');
  const dotBtns = banners.map((b, i) => {
    const d = el('button', 'site-banners-dot');
    d.type = 'button';
    d.setAttribute('aria-label', `Mostrar banner ${i + 1}`);
    d.addEventListener('click', () => { show(i); restart(); });
    dots.append(d);
    return d;
  });
  const arrow = (cls, label, text, dir) => {
    const b = el('button', `site-banners-arrow ${cls}`, text);
    b.type = 'button';
    b.setAttribute('aria-label', label);
    b.addEventListener('click', () => { show(index + dir); restart(); });
    return b;
  };
  root.append(arrow('is-prev', 'Banner anterior', '‹', -1), arrow('is-next', 'Próximo banner', '›', 1), dots);

  function show(i) {
    index = (i + slides.length) % slides.length;
    slides.forEach((s, k) => { s.hidden = k !== index; });
    dotBtns.forEach((d, k) => d.setAttribute('aria-current', String(k === index)));
  }
  show(0);

  // Celular: arrastar o dedo para o lado troca o banner.
  let startX = null;
  track.addEventListener('touchstart', (e) => { startX = e.touches[0]?.clientX ?? null; }, { passive: true });
  track.addEventListener('touchend', (e) => {
    const endX = e.changedTouches[0]?.clientX;
    if (startX !== null && typeof endX === 'number' && Math.abs(endX - startX) > 40) { show(index + (endX < startX ? 1 : -1)); restart(); }
    startX = null;
  }, { passive: true });

  const reduced = win.matchMedia?.('(prefers-reduced-motion: reduce)');
  let timer = null;
  let paused = false;
  const stop = () => { if (timer) win.clearInterval(timer); timer = null; };
  function restart() {
    stop();
    if (paused || reduced?.matches || document.hidden || !root.isConnected) return;
    timer = win.setInterval(() => {
      if (!root.isConnected) { stop(); return; }
      show(index + 1);
    }, INTERVAL_MS);
  }
  const pause = (v) => () => { paused = v; restart(); };
  root.addEventListener('mouseenter', pause(true));
  root.addEventListener('mouseleave', pause(false));
  root.addEventListener('focusin', pause(true));
  root.addEventListener('focusout', pause(false));
  document.addEventListener('visibilitychange', restart);
  root.startAutoplay = restart; // o catálogo chama depois de pôr o carrossel na página
  root.stopAutoplay = stop;
  return root;
}
