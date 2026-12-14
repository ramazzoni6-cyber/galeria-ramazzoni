// Funções puras do painel (testadas pelo BFF em tests/admin-format.test.js).
export const brl = (cents) => (cents == null ? '—' : (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));

// "R$ 1.234,56" -> 123456. Vazio -> null. Formato não reconhecido -> NaN (a tela recusa).
export function parseMoney(text) {
  let s = String(text ?? '').replace(/R\$|\s/g, '');
  if (s === '') return null;
  if (/^\d{1,3}(\.\d{3})*(,\d{1,2})?$|^\d+(,\d{1,2})?$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  else if (!/^\d+(\.\d{1,2})?$/.test(s)) return NaN;
  return Math.round(Number(s) * 100);
}

// CSV para Excel em português (";" e vírgula decimal). Texto que começa com = + - @ recebe apóstrofo:
// sem isso um nome de cliente poderia virar fórmula ao abrir a planilha.
export function toCsv(rows) {
  const cell = (v) => {
    let s = v == null ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
  };
  return `\uFEFF${rows.map((r) => r.map(cell).join(';')).join('\r\n')}\r\n`;
}
