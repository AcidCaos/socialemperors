// El imperio propio: construir, producir, entrenar y defenderse de los trolls.
import { app, register } from '../core/app.js';
import { playMusic, sound } from '../core/audio.js';
import { number, RESOURCE } from '../core/format.js';
import { art } from '../engine/assets.js';
import { BIG, toWorld, World } from '../engine/world.js';
import { isSoldier, isWorker, Simulation } from '../game/combat.js';
import * as eco from '../game/economy.js';
import * as api from '../net/api.js';
import { asset } from '../net/site.js';
import { stopAllies, watchAllies } from '../ui/allies.js';
import { $, closeDialog, closeSheet, confirm, flyTo, h, openDialog, price, sheetOpen, toast } from '../ui/dom.js';
import { drawMinimap, resetHud, updateHud, updateObjective } from '../ui/hud.js';
import { menuOf } from '../ui/machines.js';
import { refreshPanel, renderPanel } from '../ui/panel.js';
import { Shop } from '../ui/shop.js';
import { advance, hideTutorial, offerTutorial, placeTutorial } from '../ui/tutorial.js';
import { anchorOf, chooseNear, chooseUnit, columnsOf, defaultZoom, effects, forgetTouch, keepOf, middle, mySelection, orderAttack, orderMove, ping, problem } from './common.js';

// Errores que indican que el mapa local ya no coincide con el del servidor.
const RESYNC = new Set(['not_found', 'occupied', 'offline', 'http_500']);
const key = entity => ({ id: entity.row[0], x: entity.row[1], y: entity.row[2] });

// El catálogo se pide una sola vez por visita, antes de abrir el primer mapa.
async function loadCatalog() {
  if (app.items.length) return;
  const [catalog, config] = await Promise.all([api.catalog(), api.config()]);
  app.catalog = new Map(catalog.map(item => [item.id, item]));
  app.items = catalog;
  eco.state.config = config;
  // Edificios con ventanas encendidas en modo noche.
  for (const item of catalog) item.lit = item.type === 'b' && item.category_id !== 4 && item.width > 1 && (item.trains > 0 || item.population > 0 || item.attack > 1);
  app.shop = new Shop({
    buy: (item, x, y) => home.buy(item, x, y),
    placeStored: (item, x, y) => home.placeStored(item, x, y),
    move: (entity, x, y) => home.moveBuilding(entity, x, y),
  });
}

export const home = {
  map: true,
  world: null,
  simulation: null,
  objective: null,
  key,
  // La acción se cancela sola si la entidad desaparece mientras espera su turno.
  alive: (entity, args) => () => (entity.dead ? null : args()),

  async enter({ center = true } = {}) {
    if (!app.scene?.map) resetHud();
    await loadCatalog();
    await this.reload({ center });
    app.engine.bind(input);
    playMusic('Spirit of Eternity');
    watchAllies();
  },
  ready() { offerTutorial(this.objective); },
  leave() {
    app.shop.cancel();
    app.boxTool(false);
    closeSheet();
    hideTutorial();
    stopAllies();
    app.engine.bind({});
    renderPanel(this);
  },

  async reload({ center = false } = {}) {
    const save = await api.gameSave();
    api.setSession({ generation: save.generation });
    app.save = save;
    const { enemies } = eco.state.config;
    this.world = new World({ items: save.map.items, columns: columnsOf(save.map), expansions: save.map.expansions, skin: Number(save.map.skin) || 0,
      catalog: app.catalog, sideOf: row => (enemies.includes(row[0]) ? 1 : 0) });
    this.simulation = new Simulation(this.world, handlers);
    this.moved = 0;
    this.timer = 0;
    this.applyState(save);
    const anchor = anchorOf(this.world);
    app.engine.show(this.world, center ? { x: anchor.x - 2, y: anchor.y - 1 } : null, center ? defaultZoom() : null);
  },

  home() { const { x, y } = anchorOf(this.world); app.engine.camera.fly(x - 2, y - 1, Math.max(app.engine.camera.zoom, 0.6)); },
  soldiers() { return this.world.entities.filter(entity => isSoldier(entity) && entity.side === 0 && !entity.dead); },

  // --------------------------------------------------------- servidor → mapa

  applyState(data) {
    if (data.timestamp) eco.syncClock(data.timestamp);
    Object.assign(eco.state, { resources: data.resources, market: data.market, expansionPrice: data.expansionPrice, hourglasses: data.hourglasses, skin: data.skin, skins: data.skins });
    app.shop.stored = data.stored;
    this.objective = data.objective;
    $('empire-name').textContent = data.name;
    updateHud();
    updateObjective(data.objective, objective => this.act('objective', { id: objective.id }));
    if (sheetOpen() === 'shop') app.shop.refresh();
  },

  // Aplica los cambios [antes, después] confirmados por el servidor.
  applyChanges(changes) {
    const { world } = this;
    const { engine } = app;
    const puff = (entity, kind, amount) => { const at = middle(entity, 10); engine.particles.burst(kind, at.x, at.y, amount, 14 + 14 * entity.width); };
    for (const [before, after] of changes) {
      if (!before) {
        const entity = world.add(after);
        if (entity && !entity.unit) { entity.bornAt = engine.now; puff(entity, 'dust', 10); }
        continue;
      }
      const entity = world.find(before);
      if (!entity) continue;
      if (!after) {
        engine.selection.delete(entity);
        if (!entity.unit) puff(entity, eco.isNode(entity) ? NODE_CHIPS[entity.item.collect_type] : 'dust', 12);
        world.remove(entity);
        continue;
      }
      entity.row = after;
      const moved = after[1] !== before[1] || after[2] !== before[2];
      if (!entity.unit || moved) { entity.x = after[1]; entity.y = after[2]; }
      if (!entity.unit && moved) entity.bornAt = engine.now;
      if (after[0] !== before[0]) {
        entity.item = app.catalog.get(after[0]);
        entity.maxHp = Math.max(1, entity.item.life);
        entity.hp = entity.maxHp;
        if (entity.item.upgrades_to !== undefined && !eco.isRegrowing(entity) && !eco.isNode(entity)) { entity.bornAt = engine.now; puff(entity, 'shine', 16); }
      }
      if (!entity.unit) world.dirty = true;
    }
  },

  applyEvents(events) {
    const { engine } = app;
    for (const event of events) {
      if (event.type === 'collect') {
        const { art: name, key: resource } = RESOURCE[event.resource];
        const point = toWorld(event.x, event.y);
        engine.particles.burst(event.resource === 'g' ? 'gold' : 'shine', point.x, point.y - 60, 10, 20);
        const at = engine.toScreen(point.x, point.y - 60);
        flyTo(name, at, $(`res-${resource}`));
        this.gains.push({ x: point.x, y: point.y - 110, text: `+${number(event.amount)}`, at: engine.now });
        sound('collect');
      } else if (event.type === 'level') {
        sound('level');
        const { camera } = engine;
        for (const side of [-1, 1]) engine.particles.burst('party', camera.x + side * 180, camera.y + 40, 45, 30);
        toast(`¡Nivel ${event.level}! Ganas ${number(event.amount)} de ${RESOURCE[event.reward]?.name ?? 'premio'}.`, 'good');
      } else if (event.type === 'objective') {
        sound('level');
        const box = $('objective').getBoundingClientRect();
        flyTo('gold', { x: box.left + box.width / 2, y: box.top + box.height / 2 }, $('res-coins'), 8);
        toast(`Objetivo cumplido: ${event.title}. +${number(event.amount)} de oro.`, 'good');
      }
    }
  },
  gains: [],

  async act(cmd, args = {}) {
    try {
      const answer = await api.command(cmd, args);
      if (!answer) return null;
      if (answer.duplicate) { await this.reload(); return answer; }
      this.applyChanges(answer.changes);
      this.applyState(answer);
      if (app.scene === this) { this.applyEvents(answer.events); renderPanel(this); }
      return answer;
    } catch (error) {
      await problem(error);
      if (RESYNC.has(error.code) && app.scene === this) await this.reload().catch(() => {});
      return null;
    }
  },

  // Guarda en bloque dónde se quedaron las tropas.
  async flushMoves() {
    const { world } = this;
    if (!world || this.moving) return;
    this.moving = true;
    let sent = [];
    try {
      await api.moveUnits(() => {
        sent = world.entities.filter(entity => entity.unit && entity.side === 0 && !entity.dead)
          .map(entity => [entity, Math.round(entity.x), Math.round(entity.y)])
          .filter(([entity, x, y]) => entity.row[1] !== x || entity.row[2] !== y).slice(0, 200);
        return sent.map(([entity, x, y]) => [entity.row[0], entity.row[1], entity.row[2], x, y]);
      });
      for (const [entity, x, y] of sent) { entity.row[1] = x; entity.row[2] = y; }
    } catch (error) {
      if (error.status === 401 || error.code === 'game_reset') await problem(error);
    } finally {
      this.moving = false;
    }
  },

  // ---------------------------------------------------------------- acciones

  buy(item, x, y) { sound('build'); this.act('buy', { id: item.id, x, y }); },
  placeStored(item, x, y) { sound('build'); this.act('place_stored', { id: item.id, x, y }); },
  moveBuilding(entity, x, y) {
    if (entity.x === x && entity.y === y) return;
    sound('build');
    this.act('move', this.alive(entity, () => ({ ...key(entity), nx: x, ny: y })));
  },
  store(entity) {
    confirm(`Llevar al almacén: ${entity.item.name}`, 'Saldrá del mapa. Puedes volver a colocarlo desde Construir → Almacén.', 'Llevar al almacén', async () => {
      app.engine.select([]);
      if (await this.act('store', this.alive(entity, () => key(entity)))) toast(`${entity.item.name} está en Construir → Almacén.`, 'good');
    });
  },
  async sell(entity) {
    if (entity.unit) await this.flushMoves();
    app.engine.select([]);
    await this.act('sell', this.alive(entity, () => key(entity)));
  },
  train(entity, unit) {
    const cost = eco.unitCost(this.world, unit);
    if ((entity.row[7].queue?.length || 0) >= eco.state.config.maxQueue) toast('La cola de entrenamiento está llena.', 'error');
    else if (eco.freePopulation() < unit.population) toast('No hay población libre. Construye más casas.', 'error');
    else if (!eco.affordable(cost)) toast(eco.missing(cost), 'error');
    else { sound('tap'); this.act('train', this.alive(entity, () => key(entity))); }
  },
  upgrade(entity, next) {
    const cost = [[next.cost_type, next.cost]];
    if (entity.row[7].queue?.length) { toast('Espera a que termine el entrenamiento.', 'error'); return; }
    if (!eco.affordable(cost)) { toast(eco.missing(cost), 'error'); return; }
    confirm(`Mejorar a ${next.name}`, `Costará ${number(next.cost)} de ${RESOURCE[next.cost_type].name}.`, 'Mejorar', () => { sound('build'); this.act('upgrade', this.alive(entity, () => key(entity))); });
  },
  collect(building) {
    if (building.collecting) return;
    if (building.item.subcat_functional === 122) {
      const cost = [['w', Math.round(building.item.collect / 3)]];
      if (!eco.affordable(cost)) { toast(`Replantar cuesta madera. ${eco.missing(cost)}`, 'error'); return; }
    }
    building.collecting = true;
    this.act('collect', this.alive(building, () => key(building))).finally(() => { building.collecting = false; });
  },

  // ---------------------------------------------------------------- aldeanos

  nodeKinds(id) {
    const { trees, stones, golds } = eco.state.config;
    return [trees, stones, golds].find(ids => ids.includes(id) || (id === 80 && ids.includes(73)) || (id === 81 && ids.includes(69)));
  },
  nearestNode(from, ids, range = 200) {
    const taken = new Set(this.world.entities.filter(entity => entity.order?.kind === 'harvest').map(entity => entity.order.target));
    let best = null;
    let bestDistance = range;
    for (const entity of this.world.entities) {
      if (entity.unit || !ids.includes(entity.id) || taken.has(entity)) continue;
      const distance = Math.hypot(entity.x - from.x, entity.y - from.y);
      if (distance < bestDistance) { best = entity; bestDistance = distance; }
    }
    return best;
  },
  // El aldeano sigue con el recurso igual más cercano, como en el juego original.
  nextNode(worker, last) {
    const kinds = this.nodeKinds(last.id);
    const node = kinds && this.nearestNode(worker, kinds, 9);
    if (node) this.simulation.work(worker, node, 'harvest');
  },
  sendHarvest(workers, node) {
    const ids = this.nodeKinds(node.id);
    workers.forEach((worker, index) => this.simulation.work(worker, index ? this.nearestNode(node, ids, 12) || node : node, 'harvest'));
  },
  chop(workers) {
    const node = this.nearestNode(workers[0], eco.state.config.trees);
    if (node) this.sendHarvest(workers, node); else toast('No quedan árboles cerca.');
  },
  sendWorker(building, kind) {
    const [worker] = this.world.entities.filter(entity => isWorker(entity) && !entity.dead && !entity.order && !entity.entering)
      .sort((a, b) => a.distanceTo(building) - b.distanceTo(building));
    if (!worker) { toast('No hay aldeanos libres. Entrena más en el ayuntamiento.', 'error'); return; }
    this.simulation.work(worker, building, kind);
    ping(building);
    toast(kind === 'enter' ? 'Un aldeano va hacia allí.' : 'Un aldeano va a recogerlo.');
  },

  // Pulsar un edificio con aldeanos elegidos los pone a trabajar; si está listo, se recoge.
  useBuilding(building, units) {
    const workers = units.filter(isWorker);
    if (eco.isNode(building)) {
      if (!workers.length) return false;
      this.sendHarvest(workers, building);
      ping(building);
      return true;
    }
    if (eco.ready(building)) { this.collect(building); return true; }
    const { unit_capacity: capacity, collect: yields } = building.item;
    const guests = yields > 0 ? workers : units;
    if (!capacity || !guests.length) return false;
    const room = capacity - building.row[6].length;
    if (room <= 0) { toast('El edificio está lleno.', 'error'); return true; }
    guests.slice(0, room).forEach(unit => this.simulation.work(unit, building, 'enter'));
    ping(building);
    return true;
  },

  // --------------------------------------------------------------- territorio

  landsForSale() {
    const { world } = this;
    const { columns, expansions } = world;
    if (world.saleSize === expansions.size) return world.sale;
    world.saleSize = expansions.size;
    world.sale = [];
    for (let land = 1; land <= columns * columns; land += 1) {
      if (expansions.has(land)) continue;
      const column = (land - 1) % columns;
      const row = Math.floor((land - 1) / columns);
      const next = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => column + dx >= 0 && column + dx < columns && expansions.has((row + dy) * columns + column + dx + 1));
      if (next) world.sale.push({ number: land, at: toWorld(column * BIG + BIG / 2, row * BIG + BIG / 2) });
    }
    return world.sale;
  },
  landAt(tap) {
    const point = app.engine.toWorld(tap.x, tap.y);
    return this.landsForSale().find(land => Math.abs(point.x - land.at.x) < 80 && point.y < land.at.y + 10 && point.y > land.at.y - 130);
  },
  expand(land) {
    const [gold, cash] = eco.state.expansionPrice;
    const pay = (kind, amount, mode) => h('button', { class: mode === 'gold' ? 'btn' : 'btn quiet', 'data-expand': mode, onclick: async () => {
      if (!eco.enough(kind, amount)) { toast(eco.missing([[kind, amount]]), 'error'); return; }
      closeDialog();
      if (await this.act('expand', { land: land.number, with: mode })) {
        this.world.expansions.add(land.number);
        app.engine.particles.burst('shine', land.at.x, land.at.y, 40, 220);
        toast('¡Tu imperio ha crecido!', 'good');
      }
    } }, price(kind, amount, eco.enough(kind, amount)));
    openDialog('Territorio en venta', [h('p', {}, 'Amplía tu imperio con esta parcela de 20 × 20 casillas.'), h('div', { class: 'actions' }, pay('c', cash, 'cash'), pay('g', gold, 'gold'))]);
  },
  market() {
    const render = () => openDialog('Mercado', [h('p', {}, 'Compra y vende por oro. Los precios cambian con cada trato y se restablecen cada día.'),
      ...['w', 's', 'f'].map(kind => {
        const { buy: cost, sell: value, left } = eco.state.market[kind];
        const trade = async (amount, selling) => { await this.act('trade', { resource: kind, amount, sell: selling }); render(); };
        const button = (amount, selling) => {
          const pays = selling ? eco.enough(kind, amount) : eco.enough('g', cost * amount / 100);
          return h('button', { class: `btn small${selling ? ' quiet' : ''}`, disabled: !left || !pays, onclick: () => trade(amount, selling) },
            `${selling ? 'Vender' : 'Comprar'} ${amount} por ${number((selling ? value : cost) * amount / 100)}`);
        };
        return h('div', { class: 'trade' }, h('strong', {}, h('img', { class: 'art', src: asset(`/assets/html5/ui/${RESOURCE[kind].art}.webp`), alt: '' }), RESOURCE[kind].name),
          h('div', {}, button(100, false), button(300, false), button(100, true), button(300, true)));
      })]);
    render();
  },
  exchange() {
    if (app.scene !== this) return;
    const [cash, gold] = eco.state.config.exchange;
    confirm('Cambiar cash por oro', `Cambias ${cash} de cash por ${number(gold)} de oro.`, 'Cambiar', () => {
      if (eco.enough('c', cash)) this.act('exchange'); else toast(eco.missing([['c', cash]]), 'error');
    });
  },
  rename() {
    if (app.scene !== this) return;
    const input = h('input', { maxLength: 24, value: $('empire-name').textContent, 'aria-label': 'Nombre del imperio' });
    openDialog('Nombre del imperio', h('form', { onsubmit: event => {
      event.preventDefault();
      if (!input.value.trim()) return;
      closeDialog();
      this.act('name_map', { name: input.value });
    } }, input, h('div', { class: 'actions' }, h('button', { class: 'btn' }, 'Guardar nombre'))));
    input.select();
  },

  // ------------------------------------------------------------------- bucle

  update(seconds, now) {
    this.simulation.update(seconds, now);
    this.simulation.rest(seconds);
    this.moved += seconds;
    if (this.moved > 4) {
      this.moved = 0;
      if (this.world.entities.some(entity => entity.unit && entity.side === 0 && !entity.dead && !entity.path
        && (entity.row[1] !== Math.round(entity.x) || entity.row[2] !== Math.round(entity.y)))) this.flushMoves();
    }
    placeTutorial();
    this.timer += seconds;
    if (this.timer < 0.25) return;
    this.timer = 0;
    const hall = keepOf(this.world);
    this.pace = (hall ? HALL_SPEED[hall.id] || 6 : 3) + (this.world.entities.some(entity => entity.id === GYM) ? 2 : 0);
    const time = eco.now();
    const due = this.world.entities.some(entity => !entity.unit && (entity.row[7].queue?.some(([, at]) => at <= time - 0.3)
      || (eco.isRegrowing(entity) && entity.row[4] && time - entity.row[4] > entity.item.activation + 1)));
    if (due && !this.settling) {
      this.settling = true;
      this.act('settle').finally(() => { this.settling = false; });
    }
    refreshPanel();
    drawMinimap();
  },

  overlay(g, now) {
    const { engine } = app;
    for (const entity of engine.visible) {
      if (entity.unit) continue;
      const { queue } = entity.row[7];
      if (queue?.length) {
        const time = app.catalog.get(queue[0][0])?.training_time || 5;
        engine.bar(g, entity, 1 - (queue[0][1] - eco.now()) / Math.max(1, time), '#5b8cff');
      } else {
        const ratio = eco.progress(entity);
        if (ratio === 1) engine.bubble(g, entity, RESOURCE[entity.item.collect_type].art);
        else if (ratio !== null) engine.bar(g, entity, ratio, '#46d17b');
      }
    }
    const sign = art('forsale');
    if (sign.complete && sign.naturalWidth) {
      const height = 150 * sign.naturalHeight / sign.naturalWidth;
      for (const land of this.landsForSale()) g.drawImage(sign, land.at.x - 75, land.at.y - height, 150, height);
    }
    if (!this.gains.length) return;
    this.gains = this.gains.filter(gain => now - gain.at < 1.3);
    for (const gain of this.gains) {
      const t = (now - gain.at) / 1.3;
      g.globalAlpha = Math.max(0, 1 - t ** 3);
      engine.label(g, gain.text, gain.x, gain.y - 50 * (1 - (1 - t) ** 2), 30);
      g.globalAlpha = 1;
    }
  },
};

const NODE_CHIPS = { w: 'wood', s: 'rock', g: 'gold' };

// Velocidad original del aldeano según el nivel del ayuntamiento; el gimnasio suma 2.
const HALL_SPEED = { 26: 5, 289: 5, 139: 5, 321: 5, 140: 6, 322: 6, 141: 6 };
const GYM = 221;

const handlers = {
  ...effects,
  workerSpeed: () => home.pace,
  chop(worker, target) {
    const at = middle(target);
    app.engine.particles.burst(NODE_CHIPS[target.item.collect_type] || 'dust', at.x, at.y, 4, 8);
  },
  harvest(worker, target) {
    home.act('harvest', home.alive(target, () => key(target))).then(answer => {
      if (worker.dead) return;
      if (!answer) { if (worker.order) Object.assign(worker.order, { sent: false, since: 1.6 }); return; }
      home.simulation.stop(worker);
      home.nextNode(worker, target);
    });
  },
  idle(worker, order) { if (order.kind === 'harvest') home.nextNode(worker, order.target); },
  enter(unit, building) {
    if (building.row[6].length + (building.entering || 0) >= building.item.unit_capacity) { toast('El edificio está lleno.', 'error'); return; }
    building.entering = (building.entering || 0) + 1;
    unit.entering = true;
    home.act('push_unit', () => (unit.dead || building.dead ? null : { ...key(unit), bid: building.row[0], bx: building.row[1], by: building.row[2] }))
      .finally(() => { building.entering -= 1; unit.entering = false; });
  },
  unreachable(unit) { toast(`${unit.item.name} no puede llegar hasta ahí.`, 'error'); },
  killed(entity) {
    app.engine.selection.delete(entity);
    if (app.scene === home) renderPanel(home);
    if (entity.side === 1) home.act('kill', () => key(entity));
    else { home.simulation.knockOut(entity); toast(`${entity.item.name} ha caído. Se recuperará en unos segundos.`); }
  },
};

const input = {
  tap(tap) {
    const { engine, shop } = app;
    if (engine.ghost) {
      if (tap.button === 2) shop.cancel(); else shop.tap(tap.tile, tap.touch);
      return;
    }
    const hit = engine.pick(tap.x, tap.y, tap.touch);
    const units = mySelection();
    forgetTouch();
    if (orderAttack(hit, units, home.simulation)) return;
    if (hit) {
      if (hit.unit && hit.side === 0) {
        chooseUnit(hit, tap);
        return;
      }
      if (hit.side === 0 && home.useBuilding(hit, units)) return;
      engine.select([hit]);
      sound('tap');
      if (hit === keepOf(home.world)) advance('town');
      return;
    }
    const land = home.landAt(tap);
    if (land) { home.expand(land); return; }
    if (!orderMove(tap.tile, units, home.simulation)) engine.select([]);
  },
  double(at) {
    if (chooseNear(at)) return true;
    const hit = app.engine.pick(at.x, at.y, at.touch);
    const menu = hit && menuOf(hit);
    if (!menu) return false;
    menu[2]();
    return true;
  },
  box(units) {
    const mine = units.filter(entity => entity.side === 0);
    const soldiers = mine.filter(isSoldier);
    app.engine.select(soldiers.length ? soldiers : mine);
    app.boxTool(false);
  },
  ghost: tile => app.shop.aim(tile),
  select: () => renderPanel(home),
  moved: () => advance('moved'),
  update: (seconds, now) => home.update(seconds, now),
  overlay: (g, now) => home.overlay(g, now),
  key(name) {
    const { engine, shop } = app;
    if (name === 'Escape') {
      if (engine.ghost) shop.cancel(); else if (sheetOpen()) closeSheet(); else { engine.select([]); app.boxTool(false); }
    } else if (name === 'Enter' && engine.ghost) shop.confirm();
    else if (name === 'b') app.tool('shop');
    else if (name === 'e') app.tool('army');
    else if (name === 'r') app.tool('box');
    else if (name === 'v') app.tool('allies');
    else if (name === 'h') app.tool('home');
  },
};

app.home = home;
register('home', home);
