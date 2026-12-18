const brlFormatter = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
});

export function formatCentsToBRL(cents) {
  if (!Number.isInteger(cents) || cents < 0) {
    return 'Sob consulta';
  }
  return brlFormatter.format(cents / 100);
}

export function formatStationCode(index) {
  const safeIndex = Number.isInteger(index) && index >= 0 ? index : 0;
  return String(safeIndex).padStart(2, '0');
}

export function formatBagCountLabel(totalItems) {
  if (!Number.isInteger(totalItems) || totalItems <= 0) {
    return 'Sacola demonstrativa vazia';
  }
  return totalItems === 1
    ? '1 item na sacola demonstrativa'
    : `${totalItems} itens na sacola demonstrativa`;
}
