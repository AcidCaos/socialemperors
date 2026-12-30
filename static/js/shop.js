// Tienda, almacén y colocación de edificios sobre el mapa.
import { $, closeDialog, h, icon, openDialog, price, toast } from './ui.js';
import { affordable, freePopulation, missing, state } from './economy.js';

const ORDER = [1, 2, 3, 4, 5, 12];
let tab = { category: 1, sub: 0 };

export const image = item => (item.thumb ? h('img', { class: 'thumb', src: item.thumb, alt: '', loading: 'lazy', width: 90, height: 90 }) : spriteThumb(item));

// Sin miniatura JPG se dibuja el primer fotograma del sprite.
function spriteThumb(item) {
  const canvas = h('canvas', { class: 'thumb', width: 90, height: 90 });
  if (item.sprite) {
    import('./animator.js').then(({ sprite, frameOf }) => sprite(item.sprite).done.then(entry => {
      if (!entry.ready) return;
      const { frame } = frameOf(entry, item.type === 'u' ? 3 : 0, 0);
      if (!frame) return;
      const [x, y, w, height] = frame;
      const scale = Math.min(84 / w, 84 / height);
      canvas.getContext('2d').drawImage(entry.image, x, y, w, height, 45 - w * scale / 2, 45 - height * scale / 2, w * scale, height * scale);
    }));
  }
  return canvas;
}

export class Shop {
  constructor({ engine, catalog, items, buy, placeStored, move }) {
    Object.assign(this, { engine, catalog, items, buy, placeStored, move });
    this.stored = {};
    this.products = items.filter(item => item.in_store === 1 && ORDER.includes(item.category_id === 7 ? 3 : item.category_id));
  }

  open() {
    const { categories } = state.config;
    const tabs = h('div', { class: 'tabs' }, ORDER.map(id => categories.find(category => category.id === id)).filter(Boolean).map(category => h('button', {
      class: 'tab', 'aria-selected': String(category.id === tab.category), onclick: () => { tab = { category: category.id, sub: 0 }; this.open(); },
    }, category.name)));
    const category = categories.find(entry => entry.id === tab.category);
    const mine = this.products.filter(item => (item.category_id === 7 ? 3 : item.category_id) === tab.category);
    const subs = h('div', { class: 'subs' }, [[0, 'Todo'], ...category.sub.filter(([id]) => mine.some(item => item.subcategory_id === id))].map(([id, name]) => h('button', {
      class: 'sub', 'aria-selected': String(id === tab.sub), onclick: () => { tab.sub = id; this.open(); },
    }, name)));
    const list = mine.filter(item => !tab.sub || item.subcategory_id === tab.sub)
      .sort((a, b) => a.subcategory_id - b.subcategory_id || a.display_order - b.display_order || a.id - b.id);
    openDialog('Tienda', [tabs, subs, h('div', { class: 'cards', id: 'shop-cards' }, list.map(item => this.card(item)))], { wide: true });
  }

  card(item) {
    const cost = [[item.cost_type, item.cost]];
    const locked = state.resources.level < item.min_level;
    const canPay = affordable(cost);
    const facts = [];
    if (item.population && item.type === 'b') facts.push(`+${item.population} población`);
    if (item.collect && item.activation) facts.push(`${item.collect} cada ${item.activation >= 3600 ? `${Math.round(item.activation / 3600)} h` : `${Math.round(item.activation)} s`}`);
    if (item.trains) facts.push(`Entrena: ${this.catalog.get(item.trains)?.name ?? '—'}`);
    if (item.attack) facts.push(`Ataque ${item.attack}`);
    return h('button', { class: `card${canPay && !locked ? '' : ' off'}`, 'data-item': item.id, title: item.name, onclick: () => {
      if (locked) toast(`Necesitas el nivel ${item.min_level}.`, 'error');
      else if (!canPay) toast(missing(cost), 'error');
      else if (item.type === 'u' && freePopulation() < item.population) toast('No hay población libre. Construye más casas.', 'error');
      else { closeDialog(); this.start(item, 'buy'); }
    } }, image(item), h('strong', {}, item.name), h('small', {}, facts.join(' · ')), locked ? h('span', { class: 'price missing' }, `Nivel ${item.min_level}`) : price(...cost[0], canPay));
  }

  openStorage() {
    const entries = Object.entries(this.stored).map(([id, amount]) => [this.catalog.get(Number(id)), amount]).filter(([item]) => item);
    openDialog('Almacén', entries.length ? h('div', { class: 'cards' }, entries.map(([item, amount]) => h('button', {
      class: 'card', 'data-item': item.id, onclick: () => { closeDialog(); this.start(item, 'stored'); },
    }, image(item), h('strong', {}, item.name), h('span', { class: 'price' }, `× ${amount}`))))
      : h('p', { class: 'empty' }, 'El almacén está vacío. Selecciona un edificio y pulsa «Guardar» para traerlo aquí.'), { wide: true });
  }

  // ------------------------------------------------------------- colocación

  start(item, mode, entity = null) {
    const { engine } = this;
    engine.select([]);
    const from = entity || engine.tileAt(engine.width / 2, engine.height / 2);
    engine.ghost = { item, mode, moving: entity, orientation: entity?.row[3] || 0, x: from.x, y: from.y, ok: false };
    if (!entity) this.suggest(item, from);
    this.aim({ x: engine.ghost.x, y: engine.ghost.y });
    this.render();
  }

  // Primer hueco válido cerca del centro: en móvil no hace falta buscarlo a mano.
  suggest(item, from) {
    const { world, ghost } = this.engine;
    for (let ring = 0; ring < 22; ring += 1) {
      for (let dy = -ring; dy <= ring; dy += 1) {
        for (let dx = -ring; dx <= ring; dx += 1) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) === ring && world.canPlace(item, from.x + dx, from.y + dy)) {
            ghost.x = from.x + dx;
            ghost.y = from.y + dy;
            return;
          }
        }
      }
    }
  }

  aim(tile) {
    const { ghost, world } = this.engine;
    if (!ghost) return;
    ghost.x = tile.x;
    ghost.y = tile.y;
    ghost.ok = world.canPlace(ghost.item, tile.x, tile.y, ghost.moving);
  }

  // En táctil el primer toque apunta y el segundo sobre el mismo sitio coloca.
  tap(tile, touch) {
    const { ghost } = this.engine;
    const same = ghost.x === tile.x && ghost.y === tile.y;
    this.aim(tile);
    if (!touch || same) this.confirm();
  }

  confirm() {
    const { engine } = this;
    const { ghost } = engine;
    if (!ghost) return;
    if (!ghost.ok) { toast('No se puede colocar aquí: necesitas espacio libre en tu territorio.', 'error'); return; }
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
    this.engine.ghost = null;
    this.render();
  }

  render() {
    const { ghost } = this.engine;
    const bar = $('placing');
    bar.hidden = !ghost;
    document.body.classList.toggle('placing', Boolean(ghost));
    if (!ghost) return;
    bar.replaceChildren(h('span', {}, ghost.mode === 'move' ? 'Mover ' : 'Colocar ', h('b', {}, ghost.item.name)),
      ghost.mode === 'buy' ? price(ghost.item.cost_type, ghost.item.cost) : '',
      h('button', { class: 'btn', id: 'place-ok', onclick: () => this.confirm() }, 'Colocar'),
      h('button', { class: 'btn soft', id: 'place-cancel', onclick: () => this.cancel() }, icon('remove'), 'Cancelar'));
  }
}
