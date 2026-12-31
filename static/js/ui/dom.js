// Piezas de interfaz: nodos, iconos, avisos, diálogo y hoja lateral.
import { sound } from '../core/audio.js';
import { number, RESOURCE } from '../core/format.js';
import { calm } from '../core/settings.js';
import { asset } from '../net/site.js';
import { PATHS } from './icons.js';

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
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.flat().filter(child => child !== null && child !== undefined && child !== false));
  return node;
}

const templates = {};
export function icon(name) {
  templates[name] ??= new DOMParser().parseFromString(`<svg xmlns="http://www.w3.org/2000/svg" class="icon" viewBox="0 0 24 24" aria-hidden="true">${PATHS[name]}</svg>`, 'image/svg+xml').documentElement;
  return document.importNode(templates[name], true);
}
// Los <i data-icon="…"> de la plantilla se sustituyen al arrancar.
export function hydrate(root = document) {
  for (const node of root.querySelectorAll('i[data-icon]')) node.replaceWith(icon(node.dataset.icon));
}

export const art = name => h('img', { src: asset(`/assets/html5/ui/${name}.webp`), alt: '', class: 'art' });
export const price = (kind, amount, enough = true) => h('span', { class: enough ? 'price' : 'price missing', title: RESOURCE[kind]?.name },
  art(RESOURCE[kind]?.art || 'gold'), number(amount));

// Miniatura del original; si no existe, el primer fotograma del sprite.
export function thumb(item, size = 96) {
  if (item.thumb) return h('img', { class: 'thumb', src: asset(item.thumb), alt: '', loading: 'lazy', decoding: 'async', width: size, height: size });
  const canvas = h('canvas', { class: 'thumb', width: 96, height: 96 });
  if (item.sprite) {
    import('../engine/assets.js').then(({ sprite, frameOf }) => sprite(item.sprite).done.then(entry => {
      const frame = entry.ready && frameOf(entry, item.type === 'u' ? 3 : 0, 0).frame;
      if (!frame) return;
      const [x, y, w, height] = frame;
      const scale = Math.min(88 / w, 88 / height);
      canvas.getContext('2d').drawImage(entry.image, x, y, w, height, 48 - w * scale / 2, 48 - height * scale / 2, w * scale, height * scale);
    }));
  }
  return canvas;
}

export function toast(message, kind = 'info') {
  const box = $('toasts');
  if ([...box.children].some(node => node.dataset.text === message)) return;
  const node = h('div', { class: `toast ${kind}`, 'data-text': message }, icon({ error: 'info', good: 'sparkles', info: 'info' }[kind]), h('span', {}, message));
  box.append(node);
  while (box.children.length > 3) box.firstChild.remove();
  if (kind === 'error') sound('error');
  setTimeout(() => node.classList.add('out'), 3400);
  setTimeout(() => node.remove(), 3800);
}

// ------------------------------------------------------------------ diálogo

let onClose = null;
let onBack = null;
export function openDialog(title, body, { close = null, locked = false, tone = '', back = null } = {}) {
  const dialog = $('dialog');
  onClose = null;
  $('dialog-title').textContent = title;
  $('dialog-body').replaceChildren(...[body].flat().filter(Boolean));
  dialog.className = tone;
  $('dialog-close').hidden = locked;
  $('dialog-back').hidden = !back;
  onBack = back;
  dialog.dataset.locked = locked ? '1' : '';
  if (!dialog.open) { dialog.showModal(); sound('open'); }
  onClose = close;
}
export function closeDialog() { if ($('dialog').open) $('dialog').close(); }
export const dialogOpen = () => $('dialog').open;

// Confirmación dentro del juego, sin las ventanas nativas del navegador.
export function confirm(title, text, action, run, { danger = false } = {}) {
  openDialog(title, [h('p', {}, text), h('div', { class: 'actions' },
    h('button', { class: 'btn quiet', onclick: closeDialog }, 'Cancelar'),
    h('button', { class: danger ? 'btn danger' : 'btn', id: 'confirm', onclick: () => { closeDialog(); run(); } }, action))]);
}

// ------------------------------------------------------------- hoja lateral

// Panel a la derecha en escritorio y desde abajo en móvil. No bloquea el mapa.
let sheetName = null;
let opener = null;
export function openSheet(name, title, body) {
  const sheet = $('sheet');
  if (!sheetName) { opener = document.activeElement; sound('open'); }
  const same = sheetName === name;
  sheetName = name;
  $('sheet-title').textContent = title;
  $('sheet-body').replaceChildren(...[body].flat().filter(Boolean));
  if (!same) $('sheet-body').scrollTop = 0;
  sheet.inert = false;
  document.body.dataset.sheet = name;
  for (const button of document.querySelectorAll('[data-tool]')) button.setAttribute('aria-expanded', String(button.dataset.tool === name));
}
export function closeSheet() {
  if (!sheetName) return;
  sheetName = null;
  $('sheet').inert = true;
  delete document.body.dataset.sheet;
  for (const button of document.querySelectorAll('[data-tool]')) button.setAttribute('aria-expanded', 'false');
  if (opener?.isConnected && document.activeElement === document.body) opener.focus({ preventScroll: true });
}
export const sheetOpen = () => sheetName;

export function setupOverlays() {
  hydrate();
  const dialog = $('dialog');
  $('dialog-close').addEventListener('click', closeDialog);
  $('dialog-back').addEventListener('click', () => onBack?.());
  dialog.addEventListener('cancel', event => { if (dialog.dataset.locked) event.preventDefault(); });
  dialog.addEventListener('click', event => { if (event.target === dialog && !dialog.dataset.locked) closeDialog(); });
  dialog.addEventListener('close', () => {
    const handler = onClose;
    onClose = null;
    handler?.();
  });
  $('sheet-close').addEventListener('click', closeSheet);
  $('sheet').addEventListener('keydown', event => { if (event.key === 'Escape') { event.stopPropagation(); closeSheet(); } });
}

// Monedas que vuelan desde el mapa hasta su contador.
export function flyTo(name, from, target, amount = 5) {
  const goal = target.getBoundingClientRect();
  if (calm.matches || !goal.width || !document.body.animate) return;
  for (let index = 0; index < amount; index += 1) {
    const coin = art(name);
    coin.className = 'fly';
    document.body.append(coin);
    const x = from.x + (Math.random() - 0.5) * 60;
    const y = from.y + (Math.random() - 0.5) * 40;
    const flight = coin.animate([
      { transform: `translate(${from.x}px, ${from.y}px) scale(.4)`, opacity: 0 },
      { transform: `translate(${x}px, ${y - 30}px) scale(1)`, opacity: 1, offset: 0.3 },
      { transform: `translate(${goal.x + 6}px, ${goal.y + 4}px) scale(.7)`, opacity: 0.9 },
    ], { duration: 650 + index * 70, easing: 'cubic-bezier(.4,0,.6,1)', fill: 'forwards' });
    flight.finished.catch(() => {}).then(() => coin.remove());
  }
}
