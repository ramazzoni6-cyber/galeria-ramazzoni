import { getVariantForSelection } from '../../data/products.js';
import { formatCentsToBRL } from '../../utils/Formatters.js';
import { startCountdown } from '../../data/FlashSales.js';
import { validateExternalUrl } from '../../utils/Validation.js';
import { buildVariantSelectorDOM } from './VariantSelector.js';
import { shippingApiUrl } from '../ShippingQuote.js';
import { cachedPayment, loadPayment, methodsText, percentText, pixPriceCents } from '../PaymentInfo.js';

// Preço com as formas de pagamento do painel. Com desconto no Pix, o preço no Pix vem em destaque.
export function fillPaymentPrice({ priceMain, extra, priceCents, payment }) {
  extra.replaceChildren();
  if (!payment?.methods?.length || !Number.isInteger(priceCents)) return false;
  const pct = payment.pixDiscountPercent;
  const card = payment.methods.find((m) => m.kind === 'credit_card');
  if (pct > 0) {
    const value = priceMain.querySelector('.pe-price-value') ?? priceMain;
    value.textContent = formatCentsToBRL(pixPriceCents(priceCents, pct));
    const tag = document.createElement('span');
    tag.className = 'pe-price-pix';
    tag.textContent = ' no Pix';
    value.append(tag);
    const badge = document.createElement('p');
    badge.className = 'pe-pix-badge';
    badge.textContent = `${percentText(pct)} de desconto pagando com Pix`;
    const others = payment.methods.filter((m) => m.kind !== 'pix');
    extra.append(badge);
    if (others.length) {
      const full = document.createElement('p');
      full.className = 'pe-price-card';
      full.textContent = `ou ${formatCentsToBRL(priceCents)} ${card ? `no cartão${card.maxInstallments > 1 ? ` em até ${card.maxInstallments}x` : ''}` : `em ${others.map((m) => m.name).join(' ou ')}`}`;
      extra.append(full);
    }
  }
  const line = document.createElement('p');
  line.className = 'pe-payment-note';
  line.textContent = `Formas de pagamento: ${methodsText(payment.methods)}`;
  extra.append(line);
  return true;
}

export class ProductInformation {
  constructor({ sizeGuide }) {
    this.sizeGuide = sizeGuide;
    this.openAccordions = new Set(['description']);
  }

  createAccordion({ id, title, bodyNodes }) {
    const item = document.createElement('section');
    item.className = 'pe-accordion-item';

    const isOpen = this.openAccordions.has(id);
    const panelId = `pe-acc-panel-${id}`;

    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'pe-accordion-trigger';
    trigger.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    trigger.setAttribute('aria-controls', panelId);

    const titleSpan = document.createElement('span');
    titleSpan.textContent = title;

    const iconSpan = document.createElement('span');
    iconSpan.className = 'pe-accordion-icon';
    iconSpan.setAttribute('aria-hidden', 'true');
    iconSpan.textContent = isOpen ? '−' : '+';

    trigger.append(titleSpan, iconSpan);

    const panel = document.createElement('div');
    panel.id = panelId;
    panel.className = 'pe-accordion-panel';
    panel.hidden = !isOpen;
    for (const node of bodyNodes) {
      panel.appendChild(node);
    }

    trigger.addEventListener('click', () => {
      const nextOpen = !this.openAccordions.has(id);
      if (nextOpen) {
        this.openAccordions.add(id);
      } else {
        this.openAccordions.delete(id);
      }
      trigger.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
      iconSpan.textContent = nextOpen ? '−' : '+';
      panel.hidden = !nextOpen;
    });

    item.append(trigger, panel);
    return item;
  }

  render({
    product,
    selection,
    onSelectColor,
    onSelectSize,
    onAddToBag,
    onRequestRedraw,
  }) {
    const column = document.createElement('div');
    column.className = 'pe-info-column';

    // 1. Coleção (se cadastrada)
    if (product.collection) {
      const collectionEl = document.createElement('p');
      collectionEl.className = 'pe-collection';
      collectionEl.textContent = product.collection;
      column.appendChild(collectionEl);
    }

    // 2. Nome do produto (título principal)
    const titleEl = document.createElement('h1');
    titleEl.id = 'pe-product-title';
    titleEl.className = 'pe-title';
    titleEl.textContent = product.name;
    column.appendChild(titleEl);

    // 3. Descrição curta
    if (product.shortDescription) {
      const shortEl = document.createElement('p');
      shortEl.className = 'pe-short-desc';
      shortEl.textContent = product.shortDescription;
      column.appendChild(shortEl);
    }

    // 4. Preço e condições de pagamento (sem inventar valores nem converter null em R$ 0,00)
    const activeVariant = selection.size
      ? getVariantForSelection(product, selection.colorId, selection.size)
      : null;
    const effectivePriceCents =
      activeVariant && Number.isInteger(activeVariant.priceCents)
        ? activeVariant.priceCents
        : product.priceCents;

    const priceBox = document.createElement('div');
    priceBox.className = 'pe-price-box';

    const priceMain = document.createElement('div');
    priceMain.className = 'pe-price-main';
    const priceValue = document.createElement('span');
    priceValue.className = 'pe-price-value';
    priceValue.textContent = Number.isInteger(effectivePriceCents)
      ? formatCentsToBRL(effectivePriceCents)
      : 'Preço sob consulta';
    priceMain.appendChild(priceValue);
    priceBox.appendChild(priceMain);
    const oldPrice = activeVariant?.compareAtPriceCents ?? product.compareAtPriceCents;
    if (product.flashSale && Number.isInteger(oldPrice) && oldPrice > effectivePriceCents) {
      const old = document.createElement('s');
      old.className = 'pe-price-old';
      old.textContent = formatCentsToBRL(oldPrice);
      priceMain.prepend(old, ' ');
      const flash = document.createElement('p');
      flash.className = 'pe-flash';
      const badge = document.createElement('strong');
      badge.textContent = `⚡ Oferta relâmpago · ${product.flashSale.percent}% OFF`;
      const clock = document.createElement('span');
      clock.className = 'pe-flash-clock';
      clock.setAttribute('aria-live', 'off');
      startCountdown(clock, product.flashSale.endsAt);
      flash.append(badge, clock);
      priceBox.appendChild(flash);
    }

    const paymentNote = document.createElement('p');
    paymentNote.className = 'pe-payment-note';
    if (product.payment && product.payment.summary) {
      paymentNote.textContent = product.payment.summary;
    } else if (product.isProvisionalPrice) {
      paymentNote.textContent =
        'Valor demonstrativo para homologação · Condições de PIX e parcelamento aguardam definição comercial.';
    } else {
      paymentNote.textContent = 'Condições de pagamento informadas na confirmação do pedido.';
    }
    priceBox.appendChild(paymentNote);
    // Formas de pagamento reais (painel). Enquanto não chegam, fica o aviso acima.
    const paymentBox = document.createElement('div');
    paymentBox.className = 'pe-payment';
    priceBox.appendChild(paymentBox);
    const api = shippingApiUrl(import.meta.env?.VITE_SHIPPING_API_URL);
    const apply = (payment) => {
      if (fillPaymentPrice({ priceMain, extra: paymentBox, priceCents: effectivePriceCents, payment })) paymentNote.remove();
    };
    const known = cachedPayment(api);
    if (known) apply(known);
    else if (known === undefined && api) loadPayment(api).then((p) => { if (p && paymentBox.isConnected) apply(p); });
    column.appendChild(priceBox);

    // 5. Seleção de cor e tamanho + Guia de medidas
    const variantControls = buildVariantSelectorDOM({
      product,
      selection,
      onSelectColor,
      onSelectSize,
      theme: 'editorial',
    });
    column.appendChild(variantControls);

    if (this.sizeGuide) {
      column.appendChild(this.sizeGuide.render(product, onRequestRedraw));
    }

    // 6. Disponibilidade real/demonstrativa sem urgência fictícia
    const stockRow = document.createElement('p');
    stockRow.className = 'pe-stock-status';
    const skuText = activeVariant ? `SKU ${activeVariant.sku}` : `Ref. ${product.sku}`;
    stockRow.textContent = `${product.availabilityLabel} · ${skuText}`;
    column.appendChild(stockRow);

    // Feedback acessível de validação / sacola
    const feedbackEl = document.createElement('p');
    feedbackEl.className = 'pe-feedback';
    feedbackEl.setAttribute('role', 'status');
    if (selection.feedbackMessage) {
      feedbackEl.textContent = selection.feedbackMessage;
      feedbackEl.classList.add(
        selection.feedbackType === 'error' ? 'is-error' : 'is-success'
      );
    }
    column.appendChild(feedbackEl);

    // 7. Ação principal (desktop inline; no mobile também espelhada na barra inferior fixa)
    const ctaBox = document.createElement('div');
    ctaBox.className = 'pe-cta-desktop';

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'pe-btn-primary';
    addBtn.textContent = 'Comprar agora';
    addBtn.addEventListener('click', () => onAddToBag());
    ctaBox.appendChild(addBtn);

    if (Array.isArray(product.approvedLinks) && product.approvedLinks.length > 0) {
      for (const link of product.approvedLinks) {
        const check = validateExternalUrl(link.url);
        if (!check.valid) continue;
        const buyAnchor = document.createElement('a');
        buyAnchor.href = check.url;
        buyAnchor.target = '_blank';
        buyAnchor.rel = 'noopener noreferrer';
        buyAnchor.className = 'pe-btn-secondary';
        buyAnchor.textContent = link.label || 'Comprar agora';
        ctaBox.appendChild(buyAnchor);
      }
    }

    column.appendChild(ctaBox);

    // 8. Accordions editoriais complementares
    const accordionsWrap = document.createElement('div');
    accordionsWrap.className = 'pe-accordions';

    // Descrição completa
    const descP = document.createElement('p');
    descP.textContent =
      product.description || 'Descrição editorial detalhada indisponível no momento.';
    accordionsWrap.appendChild(
      this.createAccordion({
        id: 'description',
        title: 'Descrição completa',
        bodyNodes: [descP],
      })
    );

    // Composição e origem
    const compP = document.createElement('p');
    compP.textContent = product.composition
      ? `Composição: ${product.composition}`
      : 'Composição têxtil: informação aguardando ficha técnica oficial da Ramazzoni.';
    const origP = document.createElement('p');
    origP.textContent = `Origem: ${product.origin || 'Informação indisponível.'}`;
    accordionsWrap.appendChild(
      this.createAccordion({
        id: 'composition',
        title: 'Composição e origem',
        bodyNodes: [compP, origP],
      })
    );

    // Cuidados
    const careNodes = [];
    if (Array.isArray(product.care) && product.care.length > 0) {
      const ul = document.createElement('ul');
      ul.className = 'pe-care-list';
      for (const instruction of product.care) {
        const li = document.createElement('li');
        li.textContent = instruction;
        ul.appendChild(li);
      }
      careNodes.push(ul);
    } else {
      const p = document.createElement('p');
      p.textContent =
        'Instruções oficiais de lavagem e conservação pendentes de cadastro da etiqueta física.';
      careNodes.push(p);
    }
    accordionsWrap.appendChild(
      this.createAccordion({
        id: 'care',
        title: 'Cuidados e conservação',
        bodyNodes: careNodes,
      })
    );

    // Frete, trocas e devoluções
    const shipP = document.createElement('p');
    shipP.textContent = product.shipping
      ? product.shipping
      : 'Frete e prazo: cálculo automático por CEP indisponível no MVP (confirmado junto ao atendimento oficial).';
    const retP = document.createElement('p');
    retP.textContent = product.returnsPolicy
      ? product.returnsPolicy
      : 'Trocas e devoluções: política comercial oficial em publicação pela Ramazzoni antes da abertura de vendas.';
    accordionsWrap.appendChild(
      this.createAccordion({
        id: 'shipping',
        title: 'Entrega, trocas e devoluções',
        bodyNodes: [shipP, retP],
      })
    );

    column.appendChild(accordionsWrap);
    return column;
  }
}
