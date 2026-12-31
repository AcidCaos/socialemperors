// Formato de cifras y recursos. Sin DOM.
export const RESOURCE = {
  g: { key: 'coins', name: 'oro', art: 'gold' }, w: { key: 'wood', name: 'madera', art: 'wood' },
  s: { key: 'stone', name: 'piedra', art: 'stone' }, f: { key: 'food', name: 'comida', art: 'food' },
  c: { key: 'cash', name: 'cash', art: 'cash' },
};

let formatter = new Intl.NumberFormat('es', { useGrouping: 'always' });
let point = ',';
export function setLocale(locale) {
  formatter = new Intl.NumberFormat(locale, { useGrouping: 'always' });
  point = locale === 'es' ? ',' : '.';
}
export const number = value => formatter.format(Math.floor(value));
export const short = value => (value >= 1e6 ? `${(value / 1e6).toFixed(value >= 1e7 ? 0 : 1).replace('.', point)} M`
  : value >= 1e5 ? `${Math.floor(value / 1e3)} k` : number(value));

export function clock(seconds) {
  const left = Math.max(0, Math.ceil(seconds));
  if (left >= 3600) return `${Math.floor(left / 3600)} h ${Math.floor(left % 3600 / 60)} min`;
  if (left >= 60) return `${Math.floor(left / 60)} min ${left % 60} s`;
  return `${left} s`;
}

export const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
