import { getVariantForSelection } from '../../data/products.js';

/**
 * Seletor unificado e acessível de variantes (Cor e Tamanho).
 * Não depende apenas de cor para indicar seleção ou indisponibilidade (WCAG 2.2 AA).
 */
export function buildVariantSelectorDOM({
  product,
  selection,
  onSelectColor,
  onSelectSize,
  theme = 'editorial',
}) {
  const wrapper = document.createElement('div');
  wrapper.className = `pe-variants pe-variants-${theme}`;

  // 1. Cores com amostra circular + nome legível + estado explícito
  const colorBlock = document.createElement('div');
  colorBlock.className = 'pe-field-group';

  const activeColor = product.colors.find((c) => c.id === selection.colorId);
  const colorHeader = document.createElement('div');
  colorHeader.className = 'pe-field-label';
  colorHeader.textContent = activeColor
    ? `Cor: ${activeColor.label}`
    : 'Cor: selecione uma opção';
  colorBlock.appendChild(colorHeader);

  const colorList = document.createElement('div');
  colorList.className = 'pe-color-list';
  colorList.setAttribute('role', 'group');
  colorList.setAttribute('aria-label', `Cores de ${product.name}`);

  for (const color of product.colors) {
    const isSelected = selection.colorId === color.id;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pe-color-btn';
    if (isSelected) {
      btn.classList.add('is-selected');
    }
    btn.setAttribute('aria-pressed', isSelected ? 'true' : 'false');

    const dot = document.createElement('span');
    dot.className = `color-dot color-dot-${color.id}`;
    // Amostra cadastrada no painel (CSSOM: permitido pela CSP).
    if (/^#[0-9A-Fa-f]{6}$/.test(color.hex ?? '')) dot.style.setProperty('background', color.hex);
    dot.setAttribute('aria-hidden', 'true');

    const nameSpan = document.createElement('span');
    nameSpan.className = 'pe-color-name';
    nameSpan.textContent = color.label;

    btn.append(dot, nameSpan);
    btn.addEventListener('click', () => onSelectColor(color.id));
    colorList.appendChild(btn);
  }

  colorBlock.appendChild(colorList);
  wrapper.appendChild(colorBlock);

  // 2. Tamanhos com verificação de disponibilidade por combinação Cor + Tamanho
  const sizeBlock = document.createElement('div');
  sizeBlock.className = 'pe-field-group';

  const sizeHeader = document.createElement('div');
  sizeHeader.className = 'pe-field-label';
  sizeHeader.textContent = selection.size
    ? `Tamanho: ${selection.size}`
    : 'Tamanho: selecione uma opção';
  sizeBlock.appendChild(sizeHeader);

  const sizeList = document.createElement('div');
  sizeList.className = 'pe-size-list';
  sizeList.setAttribute('role', 'group');
  sizeList.setAttribute('aria-label', `Tamanhos de ${product.name}`);

  for (const size of product.sizes) {
    const variant = getVariantForSelection(product, selection.colorId, size);
    const isUnavailable = !variant || variant.availability === 'unavailable';
    const isSelected = !isUnavailable && selection.size === size;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pe-size-btn';
    if (isSelected) btn.classList.add('is-selected');
    if (isUnavailable) btn.classList.add('is-unavailable');

    btn.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
    btn.setAttribute('aria-disabled', isUnavailable ? 'true' : 'false');
    btn.setAttribute(
      'aria-label',
      isUnavailable ? `Tamanho ${size} (indisponível nesta cor)` : `Tamanho ${size}`
    );
    btn.textContent = isUnavailable ? `${size} · Indisp.` : size;

    btn.addEventListener('click', () => onSelectSize(size));
    sizeList.appendChild(btn);
  }

  sizeBlock.appendChild(sizeList);
  wrapper.appendChild(sizeBlock);

  return wrapper;
}
