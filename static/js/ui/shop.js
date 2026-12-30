// Tienda y almacén en la hoja lateral, y colocación de edificios sobre el mapa.
import { app } from '../core/app.js';
import { clock, RESOURCE } from '../core/format.js';
import { affordable, freePopulation, missing, state } from '../game/economy.js';
import { $, closeSheet, h, icon, openSheet, price, thumb, toast } from './dom.js';

const ORDER = [1, 2, 3, 4, 5, 12];
const SHORT = { 5: 'Maravillas', 12: 'Nuevo' };
const groupOf = item => (item.category_id === 7 ? 3 : item.category_id);
const plain = text => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const PAGE = 48;

export class Shop {
  constructor({ buy, placeStored, move }) {
    Object.assign(this, { buy, placeStored, move });
    this.stored = {};
    this.view = { category: 1, sub: 0, text: '' };
    this.products = app.items.filter(item => item.in_store === 1 && ORDER.includes(groupOf(item)))
      .sort((a, b) => a.subcategory_id - b.subcategory_id || a.display_order - b.display_order || a.id - b.id);
  }

  open(view = {}) {
    Object.assign(this.view, view);
    const { categories } = state.config;
    const choose = change => () => this.open({ text: '', ...change });
    const { category: current, sub, text } = this.view;
    const amount = Object.values(this.stored).reduce((sum, value) => sum + value, 0);
    const search = h('input', { type: 'search', id: 'shop-search', placeholder: 'Buscar edificio o unidad', value: text, 'aria-label': 'Buscar en la tienda',
      oninput: event => { this.view.text = event.target.value; this.fill(); } });
    const category = categories.find(entry => entry.id === current);
    const mine = this.products.filter(item => groupOf(item) === current);
    openSheet('shop', 'Construir', [
      h('label', { class: 'search' }, icon('search'), search),
      h('div', { class: 'tabs', role: 'tablist' }, ORDER.map(id => categories.find(entry => entry.id === id)).filter(Boolean).map(entry => h('button', {
        class: 'tab', role: 'tab', 'aria-selected': String(entry.id === current), onclick: choose({ category: entry.id, sub: 0 }) }, SHORT[entry.id] || entry.name)),
      h('button', { class: 'tab', role: 'tab', id: 'tab-storage', 'aria-selected': String(current === 'stored'), onclick: choose({ category: 'stored', sub: 0 }) }, `Almacén${amount ? ` (${amount})` : ''}`)),
      category ? h('div', { class: 'chips' }, [[0, 'Todo'], ...category.sub.filter(([id]) => mine.some(item => item.subcategory_id === id))].map(([id, name]) => h('button', {
        class: 'chip', 'aria-pressed': String(id === sub), onclick: choose({ sub: id }) }, name))) : null,
      h('div', { class: 'cards', id: 'shop-cards' })]);
    this.fill();
    // Deja a la vista la pestaña elegida sin mover nada más que su propia fila.
    const tab = document.querySelector('.tab[aria-selected="true"]');
    if (tab) tab.parentElement.scrollLeft = tab.offsetLeft - tab.parentElement.offsetLeft - 60;
    $('sheet-body').scrollTop = 0;
  }

  fill() {
    const { category, sub, text } = this.view;
    const box = $('shop-cards');
    const wanted = plain(text.trim());
    if (category === 'stored' && !wanted) {
      const entries = Object.entries(this.stored).map(([id, amount]) => [app.catalog.get(Number(id)), amount]).filter(([item]) => item);
      box.replaceChildren(...(entries.length ? entries.map(([item, amount]) => h('button', { class: 'card', 'data-item': item.id, onclick: () => this.start(item, 'stored') },
        thumb(item), h('strong', {}, item.name), h('span', { class: 'price' }, `× ${amount}`)))
        : [h('p', { class: 'empty' }, 'Aquí se guardan los edificios que retires del mapa. Selecciona uno y pulsa «Guardar».')]));
      return;
    }
    const list = this.products.filter(item => (wanted ? plain(item.name).includes(wanted) : groupOf(item) === category && (!sub || item.subcategory_id === sub)));
    if (!list.length) { box.replaceChildren(h('p', { class: 'empty' }, `No hay nada que se llame «${text.trim()}».`)); return; }
    // Por tandas: hay categorías con cientos de artículos.
    const add = from => {
      box.append(...list.slice(from, from + PAGE).map(item => this.card(item)));
      if (from + PAGE >= list.length) return;
      const more = h('button', { class: 'btn quiet more', onclick: () => { more.remove(); add(from + PAGE); } }, `Ver ${Math.min(PAGE, list.length - from - PAGE)} más`);
      box.append(more);
    };
    box.replaceChildren();
    add(0);
  }

  // Pone al día qué se puede pagar sin rehacer la lista ni perder el desplazamiento.
  refresh() {
    if (this.view.category === 'stored' && !this.view.text) { this.fill(); return; }
    for (const node of document.querySelectorAll('#shop-cards .card')) node.replaceWith(this.card(app.catalog.get(Number(node.dataset.item))));
  }

  card(item) {
    const cost = [[item.cost_type, item.cost]];
    const locked = state.resources.level < item.min_level;
    const canPay = affordable(cost);
    const facts = [];
    if (item.population && item.type === 'b') facts.push(`+${item.population} población`);
    if (item.collect && item.activation) facts.push(`${item.collect} de ${RESOURCE[item.collect_type]?.name ?? 'recursos'} cada ${clock(item.activation)}`.replace(' 0 min', '').replace(' 0 s', ''));
    if (item.trains) facts.push(`Entrena ${app.catalog.get(item.trains)?.name ?? ''}`);
    if (item.attack) facts.push(`Ataque ${item.attack}`);
    return h('button', { class: `card${canPay && !locked ? '' : ' off'}`, 'data-item': item.id, title: item.name, onclick: () => {
      if (locked) toast(`Necesitas el nivel ${item.min_level}.`, 'error');
      else if (!canPay) toast(missing(cost), 'error');
      else if (item.type === 'u' && freePopulation() < item.population) toast('No hay población libre. Construye más casas.', 'error');
      else this.start(item, 'buy');
    } }, thumb(item), h('strong', {}, item.name), facts.length ? h('small', {}, facts.join(' · ')) : null,
    locked ? h('span', { class: 'price missing' }, icon('lock'), `Nivel ${item.min_level}`) : price(...cost[0], canPay));
  }

  // ------------------------------------------------------------- colocación

  start(item, mode, entity = null) {
    const { engine } = app;
    closeSheet();
    engine.select([]);
    const from = entity || engine.tileAt(engine.width / 2, engine.height / 2);
    engine.ghost = { item, mode, moving: entity, orientation: entity?.row[3] || 0, x: from.x, y: from.y, ok: false };
    if (!entity) this.suggest(item, from);
    this.aim(engine.ghost);
    this.render();
  }

  // Hueco válido más cercano al centro: en móvil no hace falta buscarlo a mano.
  suggest(item, from) {
    const { world, ghost } = app.engine;
    let best = Infinity;
    for (let dy = -22; dy <= 22; dy += 1) {
      for (let dx = -22; dx <= 22; dx += 1) {
        const x = from.x + dx;
        const y = from.y + dy;
        const distance = Math.hypot(dx, dy);
        if (distance >= best || !world.canPlace(item, x, y)) continue;
        // Detrás de un edificio alto quedaría tapado: mejor uno despejado.
        const score = distance + (this.hidden(item, x, y) ? 9 : 0);
        if (score < best) { best = score; ghost.x = x; ghost.y = y; }
      }
    }
  }
  hidden(item, x, y) {
    const { world } = app.engine;
    for (let step = 1; step <= 7; step += 1) {
      const cx = x - Math.floor(item.width / 2) + step;
      const cy = y - Math.floor(item.height / 2) + step;
      if (world.inside(cx, cy) && world.solid[cy * world.size + cx]) return true;
    }
    return false;
  }

  aim(tile) {
    const { ghost, world } = app.engine;
    if (!ghost) return;
    ghost.x = tile.x;
    ghost.y = tile.y;
    ghost.ok = world.canPlace(ghost.item, tile.x, tile.y, ghost.moving);
  }

  // En táctil el primer toque apunta y el segundo sobre el mismo sitio coloca.
  tap(tile, touch) {
    const { ghost } = app.engine;
    const same = ghost.x === tile.x && ghost.y === tile.y;
    this.aim(tile);
    if (!touch || same) this.confirm();
  }

  confirm() {
    const { ghost } = app.engine;
    if (!ghost) return;
    if (!ghost.ok) { toast('Aquí no cabe: necesitas espacio libre en tu territorio.', 'error'); return; }
    const { item, x, y, mode, moving } = ghost;
    if (mode === 'move') { this.cancel(); this.move(moving, x, y); return; }
    if (mode === 'stored') { this.cancel(); this.placeStored(item, x, y); return; }
    const cost = [[item.cost_type, item.cost]];
    if (!affordable(cost)) { this.cancel(); toast(missing(cost), 'error'); return; }
    this.buy(item, x, y);
    // Murallas y adornos se suelen poner en serie: el cursor sigue armado.
    if (![221, 411].includes(item.subcat_functional)) this.cancel();
    else ghost.ok = false;
  }

  cancel() {
    app.engine.ghost = null;
    this.render();
  }

  render() {
    const { ghost } = app.engine;
    const bar = $('placing');
    bar.hidden = !ghost;
    document.body.classList.toggle('placing', Boolean(ghost));
    if (!ghost) return;
    bar.replaceChildren(thumb(ghost.item, 44), h('div', { class: 'who' }, h('strong', {}, ghost.item.name),
      ghost.mode === 'buy' ? price(ghost.item.cost_type, ghost.item.cost) : h('small', {}, ghost.mode === 'move' ? 'Elige el nuevo sitio' : 'Desde el almacén')),
    h('button', { class: 'btn quiet', id: 'place-cancel', onclick: () => this.cancel() }, 'Cancelar'),
    h('button', { class: 'btn', id: 'place-ok', onclick: () => this.confirm() }, 'Colocar'));
  }
}
