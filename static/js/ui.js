// Piezas de interfaz compartidas: nodos, avisos, diálogo único y formato.

export const $ = id => document.getElementById(id);

// Crea nodos con textContent: los nombres de jugadores nunca pasan por innerHTML.
export function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'class') node.className = value;
    else if (key === 'style') node.style.cssText = value;
    else if (key in node && key !== 'list') node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.flat().filter(child => child !== null && child !== undefined && child !== false));
  return node;
}

export const icon = name => h('img', { src: `/assets/html5/ui/${name}.webp`, alt: '', class: 'ico' });
export const RESOURCE = {
  g: { key: 'coins', name: 'oro', icon: 'gold' }, w: { key: 'wood', name: 'madera', icon: 'wood' },
  s: { key: 'stone', name: 'piedra', icon: 'stone' }, f: { key: 'food', name: 'comida', icon: 'food' },
  c: { key: 'cash', name: 'cash', icon: 'cash' },
};

const formatter = new Intl.NumberFormat('es');
export const number = value => formatter.format(Math.floor(value));
export const short = value => (value >= 1e6 ? `${(value / 1e6).toFixed(value >= 1e7 ? 0 : 1)} M` : value >= 1e5 ? `${Math.floor(value / 1e3)} k` : number(value));

export function clock(seconds) {
  const left = Math.max(0, Math.ceil(seconds));
  if (left >= 3600) return `${Math.floor(left / 3600)} h ${Math.floor(left % 3600 / 60)} min`;
  if (left >= 60) return `${Math.floor(left / 60)} min ${left % 60} s`;
  return `${left} s`;
}

export function price(kind, amount, enough = true) {
  return h('span', { class: enough ? 'price' : 'price missing', title: RESOURCE[kind]?.name }, icon(RESOURCE[kind]?.icon || 'gold'), number(amount));
}

export function toast(message, kind = 'info') {
  const box = $('toasts');
  if ([...box.children].some(node => node.textContent === message)) return;
  const node = h('div', { class: `toast ${kind}` }, message);
  box.append(node);
  while (box.children.length > 4) box.firstChild.remove();
  setTimeout(() => node.classList.add('out'), 3200);
  setTimeout(() => node.remove(), 3600);
}

let onClose = null;
export function openDialog(title, body, { close = null, wide = false, locked = false } = {}) {
  const dialog = $('dialog');
  onClose = null;
  $('dialog-title').textContent = title;
  $('dialog-body').replaceChildren(...[body].flat());
  $('dialog-body').scrollTop = 0;
  dialog.classList.toggle('wide', wide);
  $('dialog-close').hidden = locked;
  dialog.dataset.locked = locked ? '1' : '';
  if (!dialog.open) dialog.showModal();
  onClose = close;
}
export function closeDialog() { if ($('dialog').open) $('dialog').close(); }
export const dialogOpen = () => $('dialog').open;

$('dialog-close').addEventListener('click', closeDialog);
$('dialog').addEventListener('cancel', event => { if ($('dialog').dataset.locked) event.preventDefault(); });
$('dialog').addEventListener('click', event => { if (event.target === $('dialog') && !$('dialog').dataset.locked) closeDialog(); });
$('dialog').addEventListener('close', () => {
  const handler = onClose;
  onClose = null;
  handler?.();
});

// Confirmación dentro del juego, sin las ventanas nativas del navegador.
export function confirm(title, text, action, run, { danger = false } = {}) {
  openDialog(title, [h('p', {}, text), h('div', { class: 'actions' },
    h('button', { class: danger ? 'btn danger' : 'btn', onclick: () => { closeDialog(); run(); } }, action),
    h('button', { class: 'btn soft', onclick: closeDialog }, 'Cancelar'))]);
}
