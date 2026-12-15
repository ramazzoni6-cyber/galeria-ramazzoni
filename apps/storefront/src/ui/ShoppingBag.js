import { BRAND_INFO } from '../data/products.js';
import { buildWhatsAppCheckoutUrl, formatCentsToBRL } from '../utils/Formatters.js';

import { Checkout } from './Checkout.js';
import { PaymentInfo } from './PaymentInfo.js';
import { ShippingQuote, shippingApiUrl } from './ShippingQuote.js';

export class ShoppingBag {
  constructor({
    container,
    bagStore,
    onOpenStateChange,
    onAnnounce,
    account = null,
    onSignIn = null,
  }) {
    this.container = container;
    this.bagStore = bagStore;
    this.onOpenStateChange = onOpenStateChange;
    this.onAnnounce = onAnnounce;

    this.opened = false;
    this.returnFocusEl = null;
    const api = shippingApiUrl(import.meta.env?.VITE_SHIPPING_API_URL);
    this.shipping = api ? new ShippingQuote(api) : null;
    this.payment = api ? new PaymentInfo(api) : null;
    // Pagamento pelo site: só liga se o servidor informar que o Mercado Pago está ativo.
    this.checkout = api && account ? new Checkout({ apiUrl: api, account, onSignIn }) : null;
    this.checkout?.init().then((on) => { if (on && this.opened) this.render(false); });

    this.unsubscribe = this.bagStore.subscribe(() => {
      if (this.opened) {
        this.render(false);
      }
    });

    this.handleKeyDown = (event) => {
      if (event.key === 'Escape' && this.opened) {
        event.preventDefault();
        this.close();
      }
    };
    window.addEventListener('keydown', this.handleKeyDown);
  }

  isOpen() {
    return this.opened;
  }

  open() {
    this.returnFocusEl = document.activeElement;
    this.opened = true;
    if (typeof this.onOpenStateChange === 'function') {
      this.onOpenStateChange(true);
    }
    this.render(true);
  }

  close() {
    if (!this.opened) return;
    this.opened = false;
    if (this.container) {
      this.container.replaceChildren();
    }
    if (typeof this.onOpenStateChange === 'function') {
      this.onOpenStateChange(false);
    }
    if (this.returnFocusEl && typeof this.returnFocusEl.focus === 'function') {
      this.returnFocusEl.focus();
    }
  }

  render(focusCloseButton = false) {
    if (!this.container || !this.opened) return;
    this.container.replaceChildren();

    const snapshot = this.bagStore.getDetailedSnapshot();

    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.addEventListener('click', (event) => {
      if (event.target === backdrop) {
        this.close();
      }
    });

    const dialog = document.createElement('div');
    dialog.className = 'modal-panel';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-labelledby', 'bag-modal-title');

    // Cabeçalho
    const header = document.createElement('div');
    header.className = 'modal-header';

    const title = document.createElement('h2');
    title.id = 'bag-modal-title';
    title.className = 'modal-title';
    title.textContent = `Sacola Demonstrativa (${snapshot.totalItems})`;

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'modal-close-btn';
    closeBtn.textContent = 'Fechar';
    closeBtn.setAttribute('aria-label', 'Fechar sacola demonstrativa');
    closeBtn.addEventListener('click', () => this.close());

    header.append(title, closeBtn);

    // Corpo
    const body = document.createElement('div');
    body.className = 'modal-body';

    const notice = document.createElement('p');
    notice.className = 'bag-notice';
    notice.textContent = BRAND_INFO.demonstrativeNotice;
    body.appendChild(notice);

    if (snapshot.items.length === 0) {
      const emptyMsg = document.createElement('p');
      emptyMsg.className = 'product-card-desc';
      emptyMsg.textContent =
        'Sua sacola demonstrativa está vazia. Explore as exposições da galeria para selecionar variantes.';
      body.appendChild(emptyMsg);
    } else {
      const list = document.createElement('ul');
      list.className = 'bag-list';

      for (const item of snapshot.items) {
        const li = document.createElement('li');
        li.className = 'bag-item';

        const thumb = document.createElement('img');
        thumb.className = 'bag-thumb';
        thumb.src = item.image?.src || '/brand/ramazzoni-crest.svg';
        thumb.alt = item.image?.alt || item.name;

        const info = document.createElement('div');

        const itemTitle = document.createElement('h3');
        itemTitle.className = 'bag-item-title';
        itemTitle.textContent = item.name;

        const itemMeta = document.createElement('p');
        itemMeta.className = 'bag-item-meta';
        itemMeta.textContent = `Cor: ${item.colorLabel} · Tam: ${item.size} · ${formatCentsToBRL(
          item.lineTotalCents
        )}`;

        const qtyRow = document.createElement('div');
        qtyRow.className = 'bag-qty-row';

        const qtyControls = document.createElement('div');
        qtyControls.className = 'qty-controls';

        const decBtn = document.createElement('button');
        decBtn.type = 'button';
        decBtn.className = 'qty-btn';
        decBtn.textContent = '−';
        decBtn.setAttribute('aria-label', `Reduzir quantidade de ${item.name} tamanho ${item.size}`);
        decBtn.addEventListener('click', () => {
          this.bagStore.updateQuantity(item.sku, item.quantity - 1);
          if (typeof this.onAnnounce === 'function') {
            this.onAnnounce(`Quantidade atualizada para ${item.name}.`);
          }
        });

        const qtyVal = document.createElement('span');
        qtyVal.textContent = String(item.quantity);
        qtyVal.setAttribute('aria-label', `Quantidade: ${item.quantity}`);

        const incBtn = document.createElement('button');
        incBtn.type = 'button';
        incBtn.className = 'qty-btn';
        incBtn.textContent = '+';
        incBtn.setAttribute('aria-label', `Aumentar quantidade de ${item.name} tamanho ${item.size}`);
        incBtn.addEventListener('click', () => {
          this.bagStore.updateQuantity(item.sku, item.quantity + 1);
          if (typeof this.onAnnounce === 'function') {
            this.onAnnounce(`Adicionada mais uma unidade de ${item.name}.`);
          }
        });

        qtyControls.append(decBtn, qtyVal, incBtn);

        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.className = 'remove-btn';
        removeBtn.textContent = 'Remover';
        removeBtn.setAttribute('aria-label', `Remover ${item.name} tamanho ${item.size} da sacola`);
        removeBtn.addEventListener('click', () => {
          this.bagStore.removeItem(item.sku);
          if (typeof this.onAnnounce === 'function') {
            this.onAnnounce(`${item.name} removido da sacola demonstrativa.`);
          }
        });

        qtyRow.append(qtyControls, removeBtn);
        info.append(itemTitle, itemMeta, qtyRow);
        li.append(thumb, info);
        list.appendChild(li);
      }

      body.appendChild(list);
      if (this.shipping) body.appendChild(this.shipping.render(snapshot.items));
    }

    // Rodapé com subtotal demonstrativo
    const footer = document.createElement('div');
    footer.className = 'modal-footer';

    const subtotalRow = document.createElement('div');
    subtotalRow.className = 'bag-subtotal-row';

    const subtotalLabel = document.createElement('span');
    subtotalLabel.textContent = 'Subtotal demonstrativo';

    const subtotalValue = document.createElement('span');
    subtotalValue.className = 'bag-subtotal-value';
    subtotalValue.textContent = formatCentsToBRL(snapshot.subtotalCents);

    subtotalRow.append(subtotalLabel, subtotalValue);
    footer.appendChild(subtotalRow);
    if (this.payment && snapshot.items.length) footer.appendChild(this.payment.render());

    const paySection = this.checkout?.render(snapshot.items);
    if (paySection) footer.appendChild(paySection);

    const checkoutData = buildWhatsAppCheckoutUrl(
      snapshot.items,
      BRAND_INFO.whatsappCheckoutUrl
    );

    if (checkoutData.valid && checkoutData.url) {
      const checkoutLink = document.createElement('a');
      checkoutLink.href = checkoutData.url;
      checkoutLink.target = '_blank';
      checkoutLink.rel = 'noopener noreferrer';
      checkoutLink.className = 'btn btn-gold bag-checkout-btn';
      checkoutLink.textContent = 'Finalizar compra';
      checkoutLink.setAttribute(
        'aria-label',
        'Finalizar compra e enviar pedido para confirmação no WhatsApp da Ramazzoni'
      );
      footer.appendChild(checkoutLink);
    } else {
      const disabledBtn = document.createElement('button');
      disabledBtn.type = 'button';
      disabledBtn.className = 'btn btn-gold bag-checkout-btn';
      disabledBtn.disabled = true;
      disabledBtn.textContent = 'Finalizar compra';
      footer.appendChild(disabledBtn);
    }

    const checkoutNote = document.createElement('p');
    checkoutNote.className = 'product-card-price-note';
    checkoutNote.textContent =
      'Ao finalizar, você será direcionado ao WhatsApp oficial para confirmação do pedido (nenhuma cobrança automática é realizada no site).';
    footer.appendChild(checkoutNote);

    dialog.append(header, body, footer);
    backdrop.appendChild(dialog);
    this.container.appendChild(backdrop);

    if (focusCloseButton) {
      closeBtn.focus();
    }
  }

  dispose() {
    window.removeEventListener('keydown', this.handleKeyDown);
    if (this.unsubscribe) {
      this.unsubscribe();
    }
    if (this.container) {
      this.container.replaceChildren();
    }
  }
}
