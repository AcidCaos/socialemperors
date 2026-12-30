// Cliente HTML5 de Social Empires: acceso, imperio, batallas y visitas.
import * as api from './api.js';
import { sprite, progress as spriteProgress } from './animator.js';
import { BIG, Engine, toWorld, World } from './engine.js';
import { Battle, canFight, Floating, isSoldier, isWorker, Simulation } from './combat.js';
import * as eco from './economy.js';
import { image, Shop } from './shop.js';
import { $, clock, closeDialog, confirm, dialogOpen, h, icon, number, openDialog, price, RESOURCE, toast } from './ui.js';

const game = { mode: 'home', catalog: new Map(), items: [], preferences: {}, save: null };
const engine = new Engine($('map'));
let shop;
let home; // { world, simulation }
let battle = null;

// ------------------------------------------------------------- sonido

const audio = { music: new Audio(), context: null };
audio.music.loop = true;
audio.music.preload = 'none';
function playMusic(name) {
  audio.track = name;
  const { music, volume } = game.preferences;
  audio.music.volume = (volume ?? 65) / 100 * 0.6;
  if (!music) { audio.music.pause(); return; }
  const url = `/assets/music/${encodeURIComponent(name)}.mp3`;
  if (!audio.music.src.endsWith(url)) audio.music.src = url;
  audio.music.play().catch(() => {}); // Chrome espera al primer clic del jugador.
}
const TONES = { hit: [140, 0.07, 'square', 0.05], shot: [520, 0.09, 'triangle', 0.05], collect: [880, 0.16, 'sine', 0.12],
  build: [220, 0.18, 'triangle', 0.14], level: [660, 0.5, 'sine', 0.16], error: [160, 0.16, 'sawtooth', 0.05] };
let lastTone = 0;
function sound(name) {
  if (!game.preferences.effects || document.hidden) return;
  const time = performance.now();
  if ((name === 'hit' || name === 'shot') && time - lastTone < 90) return;
  lastTone = time;
  audio.context ??= window.AudioContext ? new AudioContext() : null;
  if (!audio.context || audio.context.state !== 'running') { audio.context?.resume().catch(() => {}); return; }
  const [frequency, seconds, type, gain] = TONES[name];
  const oscillator = audio.context.createOscillator();
  const envelope = audio.context.createGain();
  const at = audio.context.currentTime;
  oscillator.type = type;
  oscillator.frequency.setValueAtTime(frequency, at);
  oscillator.frequency.exponentialRampToValueAtTime(frequency * (name === 'hit' ? 0.5 : 1.4), at + seconds);
  envelope.gain.setValueAtTime(gain * (game.preferences.volume ?? 65) / 100, at);
  envelope.gain.exponentialRampToValueAtTime(0.0001, at + seconds);
  oscillator.connect(envelope).connect(audio.context.destination);
  oscillator.start(at);
  oscillator.stop(at + seconds);
}
window.addEventListener('pointerdown', () => {
  audio.context?.resume().catch(() => {});
  if (game.preferences.music && audio.track && audio.music.paused) playMusic(audio.track);
});

// ------------------------------------------------------------- acceso

function view(name) { document.body.dataset.view = name; }

function loading(text, ratio) {
  view('loading');
  $('loading-text').textContent = text;
  $('loading-bar').style.width = `${Math.round(ratio * 100)}%`;
  $('loading-retry').hidden = true;
}

let registering = false;
function authMode(register) {
  registering = register;
  $('tab-login').setAttribute('aria-selected', String(!register));
  $('tab-register').setAttribute('aria-selected', String(register));
  $('email-field').hidden = !register;
  $('auth-hint').hidden = !register;
  $('username-label').textContent = register ? 'Usuario' : 'Usuario o correo';
  $('password').autocomplete = register ? 'new-password' : 'current-password';
  $('auth-submit').textContent = register ? 'Crear cuenta y jugar' : 'Entrar';
  $('auth-error').textContent = '';
}

function authProblem(fields) {
  if (!fields.username) return 'Escribe tu usuario.';
  if (registering && !/^[a-z0-9_]{3,32}$/i.test(fields.username)) return 'El usuario debe tener de 3 a 32 letras, números o guiones bajos.';
  if (registering && !/^\S+@\S+\.\S+$/.test(fields.email)) return 'Escribe un correo electrónico válido.';
  if (fields.password.length < 10) return 'La contraseña debe tener al menos 10 caracteres.';
  return '';
}

function setupAuth() {
  $('tab-login').onclick = () => authMode(false);
  $('tab-register').onclick = () => authMode(true);
  $('auth-form').addEventListener('submit', async event => {
    event.preventDefault();
    const fields = { username: $('username').value.trim(), password: $('password').value, email: $('email').value.trim() };
    const problem = authProblem(fields);
    $('auth-error').textContent = problem;
    if (problem) return;
    $('auth-submit').disabled = true;
    try {
      const session = await (registering ? api.register : api.login)(fields);
      api.setSession(session);
      game.preferences = session.preferences || {};
      $('password').value = '';
      if (session.admin) { showAuth(true); return; }
      await start();
    } catch (error) {
      if (error.code === 'csrf') api.setSession(await api.session());
      $('auth-error').textContent = error.code === 'csrf' ? 'La página llevaba mucho tiempo abierta. Pulsa otra vez.' : error.message;
    } finally {
      $('auth-submit').disabled = false;
    }
  });
}

function showAuth(admin = false) {
  view('auth');
  $('admin-link').hidden = !admin;
  if (matchMedia('(hover: hover)').matches) $('username').focus();
}

// -------------------------------------------------------------- arranque

async function boot() {
  loading('Conectando…', 0.1);
  try {
    const session = await api.session();
    api.setSession(session);
    game.preferences = session.preferences || {};
    if (!session.authenticated) { showAuth(session.admin); return; }
    await start();
  } catch (error) {
    failed(error);
  }
}

function failed(error) {
  view('loading');
  $('loading-text').textContent = error.message || 'No se pudo cargar el juego.';
  $('loading-retry').hidden = false;
}

async function start() {
  loading('Cargando tu imperio…', 0.25);
  if (!game.items.length) {
    const [catalog, config] = await Promise.all([api.catalog(), api.config()]);
    game.items = catalog;
    game.catalog = new Map(catalog.map(item => [item.id, item]));
    eco.state.config = config;
    shop = new Shop({ engine, catalog: game.catalog, items: catalog, buy, placeStored, move: moveBuilding });
  }
  await loadHome({ center: true });
  await waitSprites();
  view('game');
  playMusic('Spirit of Eternity');
}

// Espera a lo que se ve en pantalla, sin bloquear si algo tarda demasiado.
async function waitSprites(limit = 8000) {
  const until = performance.now() + limit;
  await new Promise(resolve => setTimeout(resolve, 120));
  for (;;) {
    const [done, total] = spriteProgress();
    if (document.body.dataset.view === 'loading') loading('Preparando el mapa…', 0.35 + 0.65 * (total ? done / total : 1));
    if (done >= total || performance.now() > until) return;
    await new Promise(resolve => setTimeout(resolve, 80));
  }
}

const enemyIds = () => eco.state.config.enemies;
const columnsOf = map => (map.expansions.some(land => land > 25) || map.items.some(row => Math.max(row[1], row[2]) >= 100) ? 9 : 5);
const keepOf = world => world.entities.find(entity => eco.state.config.townHalls.includes(entity.id));

async function loadHome({ center = false } = {}) {
  const save = await api.gameSave();
  api.setSession({ generation: save.generation });
  game.save = save;
  const world = new World({ items: save.map.items, columns: columnsOf(save.map), expansions: save.map.expansions, skin: Number(save.map.skin) || 0,
    catalog: game.catalog, sideOf: row => (enemyIds().includes(row[0]) ? 1 : 0) });
  const simulation = new Simulation(world, homeHandlers);
  home = { world, simulation, moved: 0 };
  game.mode = 'home';
  battle = null;
  applyState(save);
  const anchor = keepOf(world) || { x: world.size / 2, y: world.size / 2 };
  engine.show(world, center ? { x: anchor.x - 2, y: anchor.y - 1 } : null, center ? defaultZoom() : null);
  scene();
}

const defaultZoom = () => Math.max(0.5, Math.min(0.9, engine.width / 1500));

function applyState(data) {
  if (data.timestamp) eco.syncClock(data.timestamp);
  eco.setResources(data.resources);
  eco.state.market = data.market;
  eco.state.expansionPrice = data.expansionPrice;
  shop.stored = data.stored;
  game.objective = data.objective;
  $('empire-name').textContent = data.name;
  renderObjective();
}

// ----------------------------------------------------- acciones del imperio

// Aplica los cambios [antes, después] confirmados por el servidor.
function applyChanges(changes) {
  const { world } = home;
  for (const [before, after] of changes) {
    if (!before) { world.add(after); continue; }
    const entity = world.find(before);
    if (!entity) continue;
    if (!after) { engine.selection.delete(entity); world.remove(entity); continue; }
    entity.row = after;
    if (!entity.unit || after[1] !== before[1] || after[2] !== before[2]) { entity.x = after[1]; entity.y = after[2]; }
    if (after[0] !== before[0]) {
      entity.item = game.catalog.get(after[0]);
      entity.maxHp = Math.max(1, entity.item.life);
      entity.hp = entity.maxHp;
    }
    if (!entity.unit) world.dirty = true;
  }
}

function applyEvents(events) {
  for (const event of events) {
    if (event.type === 'collect') {
      const { icon: name } = RESOURCE[event.resource];
      if (engine.world === home.world) home.world.effects.push(new Floating(event.x, event.y, `+${number(event.amount)}`, '#fff6d2', engine.now, eco.uiImage(name)));
      sound('collect');
    } else if (event.type === 'level') {
      sound('level');
      toast(`¡Nivel ${event.level}! Recompensa: ${number(event.amount)} de ${RESOURCE[event.reward]?.name ?? 'premio'}.`, 'good');
    } else if (event.type === 'objective') {
      sound('level');
      toast(`Objetivo completado: ${event.title} (+${number(event.amount)} de oro)`, 'good');
    }
  }
}

const RESYNC = new Set(['not_found', 'occupied', 'offline', 'http_500']);
async function act(cmd, args = {}) {
  try {
    const answer = await api.command(cmd, args);
    if (!answer) return null;
    if (answer.duplicate) { await loadHome(); return answer; }
    applyChanges(answer.changes);
    applyState(answer);
    applyEvents(answer.events);
    renderPanel();
    return answer;
  } catch (error) {
    await problem(error);
    return null;
  }
}

async function problem(error) {
  sound('error');
  if (error.status === 401) { showAuth(); $('auth-error').textContent = 'Tu sesión terminó. Vuelve a entrar.'; return; }
  if (error.code === 'game_reset' || error.code === 'csrf') {
    openDialog('Partida actualizada', [h('p', {}, error.message), h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: () => location.reload() }, 'Recargar'))], { locked: true });
    return;
  }
  toast(error.message || 'Algo salió mal.', 'error');
  if (!error.status && error.code !== 'offline') console.error(error);
  if (RESYNC.has(error.code) && game.mode === 'home') await loadHome().catch(() => {});
}

const key = entity => ({ id: entity.row[0], x: entity.row[1], y: entity.row[2] });
const alive = (entity, args) => () => (entity.dead ? null : args());

function buy(item, x, y) {
  sound('build');
  act('buy', { id: item.id, x, y });
}
function placeStored(item, x, y) {
  sound('build');
  act('place_stored', { id: item.id, x, y });
}
function moveBuilding(entity, x, y) {
  if (entity.x === x && entity.y === y) return;
  act('move', alive(entity, () => ({ ...key(entity), nx: x, ny: y })));
}

// Guarda en bloque dónde se quedaron las tropas.
async function flushMoves() {
  if (!home || home.moving) return;
  const current = home;
  current.moving = true;
  let sent = [];
  try {
    await api.moveUnits(() => {
      sent = current.world.entities.filter(entity => entity.unit && entity.side === 0 && !entity.dead)
        .map(entity => [entity, Math.round(entity.x), Math.round(entity.y)])
        .filter(([entity, x, y]) => entity.row[1] !== x || entity.row[2] !== y).slice(0, 200);
      return sent.map(([entity, x, y]) => [entity.row[0], entity.row[1], entity.row[2], x, y]);
    });
    for (const [entity, x, y] of sent) { entity.row[1] = x; entity.row[2] = y; }
  } catch (error) {
    if (error.status === 401 || error.code === 'game_reset') await problem(error);
  } finally {
    current.moving = false;
  }
}

const homeHandlers = {
  sound,
  harvest(worker, target) {
    act('harvest', alive(target, () => key(target))).then(answer => {
      if (worker.dead) return;
      const order = worker.order;
      if (!answer) { if (order) order.sent = false; if (order) order.since = 1.6; return; }
      home.simulation.stop(worker);
      nextNode(worker, target);
    });
  },
  idle(worker, order) { if (order.kind === 'harvest') nextNode(worker, order.target); },
  enter(unit, building) {
    if (building.row[6].length + (building.entering || 0) >= building.item.unit_capacity) { toast('El edificio está lleno.', 'error'); return; }
    building.entering = (building.entering || 0) + 1;
    unit.entering = true;
    act('push_unit', () => (unit.dead || building.dead ? null : { ...key(unit), bid: building.row[0], bx: building.row[1], by: building.row[2] }))
      .finally(() => { building.entering -= 1; unit.entering = false; });
  },
  unreachable(unit) { toast(`${unit.item.name} no puede llegar hasta ahí.`, 'error'); },
  killed(entity) {
    engine.selection.delete(entity);
    renderPanel();
    if (entity.side === 1) act('kill', () => key(entity));
    else { toast(`Has perdido: ${entity.item.name}.`, 'error'); act('unit_lost', () => key(entity)); }
  },
};

// El aldeano sigue con el recurso igual más cercano, como en el juego original.
function nextNode(worker, last) {
  const kinds = [eco.state.config.trees, eco.state.config.stones, eco.state.config.golds].find(ids => ids.includes(last.id) || (last.id === 80 && ids.includes(73)) || (last.id === 81 && ids.includes(69)));
  const node = kinds && nearestNode(worker, kinds, 9);
  if (node) home.simulation.work(worker, node, 'harvest');
}

function nearestNode(from, ids, range = 200) {
  const taken = new Set(home.world.entities.filter(entity => entity.order?.kind === 'harvest').map(entity => entity.order.target));
  let best = null;
  let bestDistance = range;
  for (const entity of home.world.entities) {
    if (entity.unit || !ids.includes(entity.id) || taken.has(entity)) continue;
    const distance = Math.hypot(entity.x - from.x, entity.y - from.y);
    if (distance < bestDistance) { best = entity; bestDistance = distance; }
  }
  return best;
}

function sendHarvest(workers, node) {
  const ids = [eco.state.config.trees, eco.state.config.stones, eco.state.config.golds].find(list => list.includes(node.id));
  workers.forEach((worker, index) => {
    const target = index ? nearestNode(node, ids, 12) || node : node;
    home.simulation.work(worker, target, 'harvest');
  });
}

const freeWorkers = () => home.world.entities.filter(entity => isWorker(entity) && !entity.dead && !entity.order && !entity.entering);

function sendWorker(building, kind) {
  const workers = freeWorkers().sort((a, b) => a.distanceTo(building) - b.distanceTo(building));
  if (!workers.length) { toast('No hay aldeanos libres. Entrena más en el ayuntamiento.', 'error'); return; }
  home.simulation.work(workers[0], building, kind);
  toast(kind === 'enter' ? 'Un aldeano va hacia allí.' : 'Un aldeano va a recogerlo.');
}

// --------------------------------------------------------------- entrada

const mySelection = () => [...engine.selection].filter(entity => entity.unit && entity.side === 0 && !entity.dead);
const simulation = () => (battle ? battle.simulation : home.simulation);

engine.on('tap', tap => {
  if (engine.ghost) {
    if (tap.button === 2) shop.cancel(); else shop.tap(tap.tile, tap.touch);
    return;
  }
  const hit = engine.pick(tap.x, tap.y, tap.touch);
  const units = game.mode === 'visit' ? [] : mySelection();
  if (hit?.side === 1 && units.some(canFight)) { simulation().attack(units.filter(canFight), hit); ping(hit); return; }
  if (hit && hit.side !== 2) {
    if (hit.unit && hit.side === 0) {
      const set = tap.shift ? new Set(engine.selection) : new Set();
      if (tap.shift && set.has(hit)) set.delete(hit); else set.add(hit);
      engine.select(set);
      return;
    }
    if (game.mode === 'home' && hit.side === 0 && useBuilding(hit, units)) return;
    engine.select([hit]);
    return;
  }
  const land = game.mode === 'home' && landForSale(tap);
  if (land) { expandDialog(land); return; }
  if (units.length) {
    if (engine.world.inside(tap.tile.x, tap.tile.y)) {
      simulation().move(units, tap.tile.x, tap.tile.y);
      ping({ x: tap.tile.x, y: tap.tile.y, unit: true });
    }
    return;
  }
  engine.select([]);
});

function useBuilding(building, units) {
  const workers = units.filter(isWorker);
  if (eco.isNode(building)) {
    if (!workers.length) return false;
    sendHarvest(workers, building);
    ping(building);
    return true;
  }
  if (eco.ready(building)) { collect(building); return true; }
  const { unit_capacity: capacity, collect: yields } = building.item;
  const guests = yields > 0 ? workers : units;
  if (capacity && guests.length) {
    const room = capacity - building.row[6].length;
    if (room <= 0) { toast('El edificio está lleno.', 'error'); return true; }
    guests.slice(0, room).forEach(unit => home.simulation.work(unit, building, 'enter'));
    ping(building);
    return true;
  }
  return false;
}

function collect(building) {
  if (building.collecting) return;
  if (building.item.subcat_functional === 122) {
    const cost = [['w', Math.round(building.item.collect / 3)]];
    if (!eco.affordable(cost)) { toast(`Replantar cuesta madera. ${eco.missing(cost)}`, 'error'); return; }
  }
  building.collecting = true;
  act('collect', alive(building, () => key(building))).finally(() => { building.collecting = false; });
}

engine.on('double', at => {
  const hit = engine.pick(at.x, at.y);
  if (hit?.unit && hit.side === 0 && game.mode !== 'visit') engine.select(engine.visible.filter(entity => entity.id === hit.id && entity.side === 0 && !entity.dead));
});
engine.on('box', units => {
  const mine = units.filter(entity => entity.side === 0);
  const soldiers = mine.filter(isSoldier);
  engine.select(soldiers.length ? soldiers : mine);
  boxTool(false);
});
engine.on('ghost', tile => shop.aim(tile));
engine.on('select', () => renderPanel());
engine.on('key', name => {
  if (document.body.dataset.view !== 'game' || dialogOpen()) return;
  if (name === 'Escape') { if (engine.ghost) shop.cancel(); else { engine.select([]); boxTool(false); } }
  else if (name === 'Enter' && engine.ghost) shop.confirm();
  else if (name === 'b') tool('shop');
  else if (name === 'e') tool('army');
  else if (name === 'r') tool('box');
  else if (name === 'h') tool('home');
});

let pinged = null;
function ping(target) { pinged = { target, at: engine.now }; }

function boxTool(on) {
  engine.boxTool = on;
  document.querySelector('[data-tool="box"]').setAttribute('aria-pressed', String(on));
}

// ------------------------------------------------------- bucle y capas extra

let uiTimer = 0;
engine.on('update', (seconds, now) => {
  if (game.mode === 'visit') return;
  simulation().update(seconds, now);
  if (follow && battle?.alive.length) followSquad(seconds);
  if (game.mode === 'home') {
    home.simulation.rest(seconds);
    home.moved += seconds;
    if (home.moved > 4) {
      home.moved = 0;
      if (home.world.entities.some(entity => entity.unit && entity.side === 0 && !entity.dead && !entity.path
        && (entity.row[1] !== Math.round(entity.x) || entity.row[2] !== Math.round(entity.y)))) flushMoves();
    }
  }
  uiTimer += seconds;
  if (uiTimer > 0.5) {
    uiTimer = 0;
    everyHalfSecond();
  }
});

// La cámara acompaña a las tropas hasta que el jugador mueve el mapa.
let follow = false;
function followSquad(seconds) {
  const { alive: squad } = battle;
  const middle = toWorld(squad.reduce((sum, unit) => sum + unit.x, 0) / squad.length, squad.reduce((sum, unit) => sum + unit.y, 0) / squad.length);
  const ease = Math.min(1, seconds * 2.5);
  engine.camera.x += (middle.x - engine.camera.x) * ease;
  engine.camera.y += (middle.y - engine.camera.y) * ease;
  engine.clamp();
}
for (const type of ['pointerdown', 'wheel']) $('map').addEventListener(type, () => { follow = false; }, { passive: true });
$('minimap').addEventListener('pointerdown', () => { follow = false; });

let settling = false;
function everyHalfSecond() {
  if (game.mode === 'home') {
    const time = eco.now();
    const due = home.world.entities.some(entity => !entity.unit && (entity.row[7].queue?.some(([, at]) => at <= time - 0.3)
      || (eco.isRegrowing(entity) && entity.row[4] && time - entity.row[4] > entity.item.activation + 1)));
    if (due && !settling) {
      settling = true;
      act('settle').finally(() => { settling = false; });
    }
    refreshPanel();
  }
  drawMinimap();
}

engine.on('overlay', (g, now) => {
  if (pinged && now - pinged.at < 0.6) {
    const { target } = pinged;
    const point = toWorld(target.x - (target.unit ? 0 : ((target.width || 1) - 1) / 2), target.y - (target.unit ? 0 : ((target.height || 1) - 1) / 2));
    const t = (now - pinged.at) / 0.6;
    g.globalAlpha = 1 - t;
    g.lineWidth = 4;
    g.strokeStyle = target.side === 1 ? '#ff5a3c' : '#fff7a8';
    g.beginPath();
    g.ellipse(point.x, point.y, 20 + 30 * t, 10 + 15 * t, 0, 0, Math.PI * 2);
    g.stroke();
    g.globalAlpha = 1;
  }
  if (game.mode !== 'home') return;
  for (const entity of engine.visible) {
    if (entity.unit) continue;
    const queue = entity.row[7].queue;
    if (queue?.length) {
      const time = game.catalog.get(queue[0][0])?.training_time || 5;
      eco.drawBar(g, entity, 1 - (queue[0][1] - eco.now()) / Math.max(1, time), '#7ec8ff');
    } else {
      const ratio = eco.progress(entity);
      if (ratio === 1) eco.drawBubble(g, entity, now);
      else if (ratio !== null) eco.drawBar(g, entity, ratio, '#8edc4a');
    }
  }
  const sign = eco.uiImage('forsale');
  if (sign.complete && sign.naturalWidth) {
    for (const land of landsForSale()) {
      const width = 150;
      g.drawImage(sign, land.at.x - width / 2, land.at.y - width * sign.naturalHeight / sign.naturalWidth, width, width * sign.naturalHeight / sign.naturalWidth);
    }
  }
});

function landsForSale() {
  const { world } = home;
  const { columns, expansions } = world;
  if (world.saleSize === expansions.size) return world.sale;
  world.saleSize = expansions.size;
  world.sale = [];
  for (let number_ = 1; number_ <= columns * columns; number_ += 1) {
    if (expansions.has(number_)) continue;
    const column = (number_ - 1) % columns;
    const row = Math.floor((number_ - 1) / columns);
    const next = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => column + dx >= 0 && column + dx < columns && expansions.has((row + dy) * columns + column + dx + 1));
    if (next) world.sale.push({ number: number_, at: toWorld(column * BIG + BIG / 2, row * BIG + BIG / 2) });
  }
  return world.sale;
}

function landForSale(tap) {
  const point = engine.toWorld(tap.x, tap.y);
  return landsForSale().find(land => Math.abs(point.x - land.at.x) < 80 && point.y < land.at.y + 10 && point.y > land.at.y - 130);
}

function drawMinimap() {
  const canvas = $('minimap');
  if (!canvas.offsetParent || !engine.world) return;
  const g = canvas.getContext('2d');
  const { world } = engine;
  const scale = canvas.width / (world.size * 2);
  const at = (x, y) => [canvas.width / 2 + (x - y) * scale, (x + y) * scale / 2];
  g.clearRect(0, 0, canvas.width, canvas.height);
  for (let land = 1; land <= world.columns ** 2; land += 1) {
    const column = (land - 1) % world.columns * BIG;
    const row = Math.floor((land - 1) / world.columns) * BIG;
    const sea = world.tiles?.[land - 1] === 5;
    g.fillStyle = sea ? '#2f86ad' : !world.expansions || world.expansions.has(land) ? '#8cbc4f' : '#4c6d2e';
    g.beginPath();
    g.moveTo(...at(column, row));
    g.lineTo(...at(column + BIG, row));
    g.lineTo(...at(column + BIG, row + BIG));
    g.lineTo(...at(column, row + BIG));
    g.fill();
  }
  for (const entity of world.entities) {
    if (entity.dead) continue;
    const [x, y] = at(entity.x, entity.y);
    g.fillStyle = entity.side === 1 ? '#e8412a' : entity.unit ? '#ffffff' : entity.item.category_id === 4 || entity.side === 2 ? '#2f6b2a' : '#f3d36b';
    const size = entity.unit || entity.width < 2 ? 2 : 4;
    g.fillRect(x - size / 2, y - size / 2, size, size);
  }
  const { camera } = engine;
  const width = engine.width / camera.zoom / 54 * scale;
  const height = engine.height / camera.zoom / 27 * scale / 2;
  g.strokeStyle = '#fff';
  g.strokeRect(canvas.width / 2 + camera.x / 54 * scale - width / 2, camera.y / 27 * scale / 2 - height / 2, width, height);
}
$('minimap').addEventListener('pointerdown', event => {
  const bounds = $('minimap').getBoundingClientRect();
  const scale = bounds.width / (engine.world.size * 2);
  engine.camera.x = (event.clientX - bounds.left - bounds.width / 2) / scale * 54;
  engine.camera.y = (event.clientY - bounds.top) / scale * 2 * 27;
  engine.clamp();
  drawMinimap();
});

// ------------------------------------------------------ panel de selección

let panelLive = null; // actualiza cifras sin rehacer los botones
function refreshPanel() { panelLive?.(); }

const action = (label, name, run, extra = {}) => h('button', { class: `act${extra.off ? ' off' : ''}`, 'data-action': extra.id || label, title: extra.title || label, onclick: run },
  icon(name), h('span', {}, label), extra.price ? extra.price.map(([kind, amount]) => price(kind, amount, eco.enough(kind, amount))) : null);

function renderPanel() {
  const panel = $('panel');
  const chosen = [...engine.selection].filter(entity => !entity.dead);
  panelLive = null;
  panel.hidden = !chosen.length;
  if (!chosen.length) return;
  const units = chosen.filter(entity => entity.unit);
  panel.replaceChildren(...(units.length ? unitPanel(units) : buildingPanel(chosen[0])));
  refreshPanel();
}

function unitPanel(units) {
  const mine = units[0].side === 0 && game.mode !== 'visit';
  const groups = new Map();
  for (const unit of units) groups.set(unit.id, [...(groups.get(unit.id) || []), unit]);
  const first = units[0];
  const life = h('small', {});
  panelLive = () => { life.textContent = units.length === 1 ? `Vida ${Math.ceil(first.hp)}/${first.maxHp} · Ataque ${first.item.attack} · Alcance ${first.item.attack_range}` : `${units.filter(unit => !unit.dead).length} unidades`; };
  const actions = [];
  if (mine) {
    const workers = units.filter(isWorker);
    if (workers.length && game.mode === 'home') {
      actions.push(action('Talar', 'axe', () => {
        const node = nearestNode(workers[0], eco.state.config.trees);
        if (node) sendHarvest(workers, node); else toast('No quedan árboles en tu imperio.');
      }));
    }
    if (battle && units.some(canFight)) actions.push(action('Atacar', 'sword', () => { autoAttack(units); follow = true; }));
    actions.push(action('Detener', 'remove', () => units.forEach(unit => simulation().stop(unit))));
    if (units.length === 1 && game.mode === 'home') actions.push(action('Despedir', 'back', () => confirm(`Despedir a ${first.item.name}`, 'La unidad se marchará para siempre.', 'Despedir', () => sell(first), { danger: true })));
  }
  return [h('div', { class: 'who' }, [...groups.values()].slice(0, 5).map(list => h('button', { class: 'group', title: list[0].item.name, onclick: () => engine.select(list) }, image(list[0].item), h('b', {}, `${list.length}`)))),
    h('div', { class: 'info' }, h('strong', {}, groups.size === 1 ? first.item.name : 'Ejército'), life), h('div', { class: 'acts' }, actions)];
}

async function sell(entity) {
  if (entity.unit) await flushMoves();
  engine.select([]);
  await act('sell', alive(entity, () => key(entity)));
}

function buildingPanel(entity) {
  const { item } = entity;
  const info = h('small', {});
  const extra = h('div', { class: 'queue' });
  const actions = [];
  const parts = [h('div', { class: 'who' }, image(item)), h('div', { class: 'info' }, h('strong', {}, item.name), info, extra), h('div', { class: 'acts' }, actions)];
  const own = game.mode === 'home' && entity.side === 0;
  if (!own) {
    panelLive = () => { info.textContent = item.attack ? `Vida ${Math.max(0, Math.ceil(entity.hp))}/${entity.maxHp} · Ataque ${item.attack}` : `Vida ${Math.max(0, Math.ceil(entity.hp))}/${entity.maxHp}`; };
    return parts;
  }
  const push = node => parts[2].append(node);
  if (eco.isNode(entity)) {
    const names = { w: 'Talar', s: 'Picar piedra', g: 'Picar oro' };
    info.textContent = `Un aldeano obtiene ${item.collect || eco.state.config.treeWood} de ${RESOURCE[item.collect_type].name}.`;
    push(action(names[item.collect_type], item.collect_type === 'w' ? 'axe' : 'pick', () => sendWorker(entity, 'harvest')));
    if (eco.state.config.trees.includes(entity.id)) push(action('Quitar', 'remove', () => sell(entity)));
    return parts;
  }
  if (eco.isRegrowing(entity)) {
    panelLive = () => { info.textContent = `Vuelve a crecer en ${clock(item.activation - (eco.now() - entity.row[4]))}.`; };
    return parts;
  }
  const unit = game.catalog.get(item.trains);
  if (unit?.type === 'u') push(action(`Entrenar ${unit.name}`, 'units', () => train(entity, unit), { id: 'train', price: eco.unitCost(home.world, unit) }));
  if (eco.produces(entity)) push(action('Recoger', 'collect', () => { if (eco.ready(entity)) collect(entity); else toast('Todavía no está listo.'); }, { id: 'collect' }));
  if (item.unit_capacity) {
    push(action('Enviar aldeano', 'pointer', () => {
      if (entity.row[6].length >= item.unit_capacity) toast('El edificio está lleno.', 'error'); else sendWorker(entity, 'enter');
    }, { id: 'enter' }));
    if (entity.row[6].length) push(action('Sacar', 'back', () => act('pop_unit', alive(entity, () => key(entity))), { id: 'pop' }));
  }
  if (item.subcat_functional === 132) push(action('Comerciar', 'gold', marketDialog, { id: 'trade' }));
  const next = game.catalog.get(item.upgrades_to);
  if (next) push(action(`Mejorar a ${next.name}`, 'xp', () => upgrade(entity, next), { id: 'upgrade', price: [[next.cost_type, next.cost]] }));
  push(action('Mover', 'pointer', () => shop.start(item, 'move', entity), { id: 'move' }));
  if (item.max_frame > 1) push(action('Girar', 'back', () => act('orient', alive(entity, () => key(entity))), { id: 'orient' }));
  if (!eco.state.config.townHalls.includes(entity.id)) {
    push(action('Guardar', 'chest', () => { engine.select([]); act('store', alive(entity, () => key(entity))); }, { id: 'store' }));
    const refund = item.cost_type === 'c' ? 0 : Math.floor(item.cost * eco.state.config.sellRatio);
    push(action('Vender', 'remove', () => confirm(`Vender ${item.name}`, refund ? `Recibirás ${number(refund)} de ${RESOURCE[item.cost_type].name}.` : 'No recibirás nada a cambio.', 'Vender', () => sell(entity), { danger: true }), { id: 'sell' }));
  }
  panelLive = () => {
    const facts = [];
    if (item.population) facts.push(`+${item.population} de población`);
    if (item.attack) facts.push(`Ataque ${item.attack} · Alcance ${item.attack_range}`);
    if (item.unit_capacity) facts.push(`Dentro: ${entity.row[6].length}/${item.unit_capacity}`);
    if (eco.produces(entity)) {
      const ratio = eco.progress(entity);
      facts.push(ratio === null ? 'Necesita un aldeano para producir' : ratio === 1 ? `¡Listo! ${number(eco.yieldOf(entity))} de ${RESOURCE[item.collect_type].name}` : `${number(eco.yieldOf(entity))} de ${RESOURCE[item.collect_type].name} en ${clock(eco.timeLeft(entity))}`);
    }
    info.textContent = facts.join(' · ');
    const queue = entity.row[7].queue || [];
    extra.replaceChildren(...queue.slice(0, 5).map(([id, at], index) => h('span', { class: 'slot' }, image(game.catalog.get(id)), index ? '' : h('b', {}, clock(at - eco.now())))), queue.length > 5 ? h('b', {}, `+${queue.length - 5}`) : '');
  };
  return parts;
}

function train(entity, unit) {
  const cost = eco.unitCost(home.world, unit);
  if ((entity.row[7].queue?.length || 0) >= eco.state.config.maxQueue) toast('La cola de entrenamiento está llena.', 'error');
  else if (eco.freePopulation() < unit.population) toast('No hay población libre. Construye más casas.', 'error');
  else if (!eco.affordable(cost)) toast(eco.missing(cost), 'error');
  else act('train', alive(entity, () => key(entity)));
}

function upgrade(entity, next) {
  const cost = [[next.cost_type, next.cost]];
  if (entity.row[7].queue?.length) { toast('Espera a que termine el entrenamiento.', 'error'); return; }
  if (!eco.affordable(cost)) { toast(eco.missing(cost), 'error'); return; }
  confirm(`Mejorar a ${next.name}`, `Costará ${number(next.cost)} de ${RESOURCE[next.cost_type].name}.`, 'Mejorar', () => { sound('build'); act('upgrade', alive(entity, () => key(entity))); });
}

// -------------------------------------------------------------- diálogos

function marketDialog() {
  const render = () => openDialog('Mercado', [h('p', {}, 'Compra y vende por oro. Los precios cambian con cada trato y se restablecen cada día.'),
    ...['w', 's', 'f'].map(kind => {
      const { buy: cost, sell: value, left } = eco.state.market[kind];
      const trade = async (amount, selling) => { await act('trade', { resource: kind, amount, sell: selling }); render(); };
      const button = (amount, selling) => {
        const pays = selling ? eco.enough(kind, amount) : eco.enough('g', cost * amount / 100);
        return h('button', { class: `btn small${selling ? ' soft' : ''}`, disabled: !left || !pays, onclick: () => trade(amount, selling) }, `${selling ? 'Vender' : 'Comprar'} ${amount} · ${number((selling ? value : cost) * amount / 100)}`);
      };
      return h('div', { class: 'trade' }, h('strong', {}, icon(RESOURCE[kind].icon), RESOURCE[kind].name), h('div', {}, button(100, false), button(300, false), button(100, true), button(300, true)));
    })]);
  render();
}

function exchangeDialog() {
  const [cash, gold] = eco.state.config.exchange;
  if (game.mode !== 'home') return;
  confirm('Cambiar cash por oro', `Cambias ${cash} de cash por ${number(gold)} de oro.`, 'Cambiar', () => {
    if (eco.enough('c', cash)) act('exchange'); else toast(eco.missing([['c', cash]]), 'error');
  });
}

function expandDialog(land) {
  const [gold, cash] = eco.state.expansionPrice;
  const pay = (kind, amount, mode) => h('button', { class: 'btn', 'data-expand': mode, onclick: async () => {
    if (!eco.enough(kind, amount)) { toast(eco.missing([[kind, amount]]), 'error'); return; }
    closeDialog();
    if (await act('expand', { land: land.number, with: mode })) { home.world.expansions.add(land.number); toast('¡Tu imperio ha crecido!', 'good'); }
  } }, price(kind, amount, eco.enough(kind, amount)));
  openDialog('Territorio en venta', [h('p', {}, 'Amplía tu imperio con esta parcela de 20 × 20 casillas.'), h('div', { class: 'actions' }, pay('g', gold, 'gold'), pay('c', cash, 'cash'))]);
}

function nameDialog() {
  if (game.mode !== 'home') return;
  const input = h('input', { maxLength: 24, value: $('empire-name').textContent, 'aria-label': 'Nombre del imperio' });
  openDialog('Nombre del imperio', h('form', { onsubmit: event => {
    event.preventDefault();
    if (!input.value.trim()) return;
    closeDialog();
    act('name_map', { name: input.value });
  } }, input, h('div', { class: 'actions' }, h('button', { class: 'btn' }, 'Guardar'))));
  input.select();
}

function settingsDialog() {
  const values = game.preferences;
  const save = (name, value) => {
    values[name] = value;
    playMusic(audio.track);
    api.savePreferences({ [name]: value }).catch(error => toast(error.message, 'error'));
  };
  const toggle = (label, name) => h('label', { class: 'row' }, label, h('input', { type: 'checkbox', checked: values[name], onchange: event => save(name, event.target.checked) }));
  openDialog('Ajustes', [toggle('Música', 'music'), toggle('Efectos de sonido', 'effects'),
    h('label', { class: 'row' }, 'Volumen', h('input', { type: 'range', min: 0, max: 100, value: values.volume ?? 65, onchange: event => save('volume', Number(event.target.value)) })),
    h('p', { class: 'hint' }, 'Arrastra para mover el mapa y usa la rueda para acercar. Mayús + arrastrar selecciona tropas. Teclas: B construir, E ejército, R recuadro, H ayuntamiento, Esc cancelar.'),
    h('div', { class: 'actions' },
      h('button', { class: 'btn soft', onclick: () => { closeDialog(); (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {}); } }, 'Pantalla completa'),
      h('a', { class: 'btn soft', href: '/account' }, 'Mi cuenta'),
      h('button', { class: 'btn danger', id: 'logout', onclick: logout }, 'Cerrar sesión'))]);
}

async function logout() {
  closeDialog();
  await flushMoves();
  try {
    api.setSession(await api.logout());
    audio.music.pause();
    engine.world = null;
    shop.cancel();
    engine.select([]);
    authMode(false);
    showAuth();
  } catch (error) { toast(error.message, 'error'); }
}

function renderObjective() {
  const box = $('objective');
  const { objective } = game;
  box.hidden = !objective || game.mode !== 'home';
  if (box.hidden) return;
  const done = objective.progress >= objective.goal;
  box.classList.toggle('done', done);
  box.replaceChildren(h('small', {}, `Objetivo ${objective.step} de ${objective.total}`), h('strong', {}, objective.title),
    done ? h('button', { class: 'btn small', id: 'claim', onclick: event => { event.currentTarget.disabled = true; act('objective', { id: objective.id }); } }, 'Cobrar ', price('g', objective.reward))
      : h('span', {}, objective.goal > 1 ? `${objective.progress}/${objective.goal} · ` : '', objective.hint));
}

// ------------------------------------------------------ batallas y visitas

const soldiersAtHome = () => home.world.entities.filter(entity => isSoldier(entity) && entity.side === 0 && !entity.dead);

async function battlesDialog() {
  openDialog('Batallas', h('p', {}, 'Cargando…'), { wide: true });
  try {
    const { skirmishes } = await api.skirmishes();
    if (!dialogOpen()) return;
    openDialog('Batallas', [h('p', {}, 'Desembarca con tu ejército y derrota a todos los enemigos. Las unidades que caigan se pierden.'),
      h('div', { class: 'missions' }, skirmishes.map(entry => {
        const locked = eco.state.resources.level < entry.level;
        const until = eco.now() + entry.wait;
        return h('article', { class: `mission${locked ? ' off' : ''}` }, h('strong', {}, entry.name, entry.won ? ' ✓' : ''),
          h('div', { class: 'foes' }, entry.enemies.slice(0, 6).map(([id, amount]) => h('span', { title: game.catalog.get(id).name }, image(game.catalog.get(id)), `×${amount}`))),
          price('g', entry.gold),
          h('button', { class: 'btn', 'data-mission': entry.id, disabled: locked, onclick: () => {
            if (eco.now() < until) toast(`Podrás volver en ${clock(until - eco.now())}.`); else squadDialog(entry.name, { id: entry.id }, entry.enemies);
          } }, locked ? `Nivel ${entry.level}` : entry.wait ? `En ${clock(entry.wait)}` : 'Atacar'));
      }))], { wide: true });
  } catch (error) { closeDialog(); await problem(error); }
}

// Fuerza de un grupo (ley de Lanchester): sirve para avisar antes de una derrota segura.
const strength = list => list.reduce((sum, [item, amount]) => sum + amount * Math.sqrt(item.life * item.attack), 0);

function squadDialog(name, target, enemies) {
  const soldiers = soldiersAtHome();
  if (!soldiers.length) {
    openDialog(name, h('p', {}, 'No tienes tropas. Construye un cuartel y entrena soldados antes de salir a combatir.'));
    return;
  }
  const groups = new Map();
  for (const unit of soldiers) groups.set(unit.id, [...(groups.get(unit.id) || []), unit]);
  const chosen = new Map([...groups].map(([id, list]) => [id, list.length]));
  let room = 40;
  for (const [id, amount] of chosen) { chosen.set(id, Math.min(amount, room)); room -= chosen.get(id); }
  const total = h('b', {});
  const count = () => [...chosen.values()].reduce((sum, value) => sum + value, 0);
  const rows = [...groups].map(([id, list]) => {
    const label = h('b', {}, `${chosen.get(id)}/${list.length}`);
    const change = delta => {
      const value = Math.max(0, Math.min(list.length, chosen.get(id) + delta));
      if (delta > 0 && count() >= 40) { toast('Como máximo 40 unidades por batalla.'); return; }
      chosen.set(id, value);
      label.textContent = `${value}/${list.length}`;
      update();
    };
    return h('div', { class: 'squad' }, image(list[0].item), h('span', {}, list[0].item.name), h('button', { class: 'btn small soft', 'aria-label': 'Menos', onclick: () => change(-1) }, '−'), label, h('button', { class: 'btn small soft', 'aria-label': 'Más', onclick: () => change(1) }, '+'));
  });
  const go = h('button', { class: 'btn', id: 'start-battle', onclick: () => startBattle(target, [...groups].flatMap(([id, list]) => list.slice(0, chosen.get(id)))) }, 'Al ataque');
  const odds = h('p', { class: 'hint' });
  const foe = strength(enemies.map(([id, amount]) => [game.catalog.get(id), amount]));
  const update = () => {
    total.textContent = `${count()} unidades`;
    go.disabled = !count();
    const ratio = strength([...chosen].map(([id, amount]) => [game.catalog.get(id), amount])) / Math.max(1, foe);
    odds.textContent = ratio < 0.8 ? `Aviso: tu ejército tiene el ${Math.round(ratio * 100)} % de la fuerza enemiga. Entrena más tropas o ataca en grupo.`
      : ratio < 1.2 ? 'Será una batalla igualada.' : 'Tu ejército es superior.';
  };
  update();
  openDialog(name, [...rows, odds, h('div', { class: 'actions' }, total, go)]);
}

async function startBattle(target, units) {
  $('start-battle').disabled = true;
  await flushMoves();
  try {
    const answer = await api.startSkirmish(() => ({ ...target, units: units.filter(unit => !unit.dead).map(unit => unit.row.slice(0, 3)) }));
    closeDialog();
    loading('Navegando hacia la batalla…', 0.4);
    follow = false;
    battle = new Battle(answer.result, game.catalog, World);
    game.mode = 'battle';
    const [x, y] = answer.result.spawn;
    engine.show(battle.world, { x, y }, defaultZoom());
    battle.onChange = scene;
    battle.onEnd = won => setTimeout(() => endBattle(won), 1600);
    battle.simulation.handlers.sound = sound;
    for (const entity of battle.enemies) if (entity.item.sprite) sprite(entity.item.sprite);
    await waitSprites(6000);
    view('game');
    engine.select(battle.squad);
    scene();
    playMusic('BATALLA');
    toast('Toca a un enemigo para atacarlo o el terreno para moverte.');
  } catch (error) {
    closeDialog();
    if (document.body.dataset.view === 'loading') view('game');
    await problem(error);
  }
}

function autoAttack(units) {
  for (const unit of units.filter(canFight)) {
    const target = battle.enemies.filter(entity => !entity.dead).sort((a, b) => unit.distanceTo(a) - unit.distanceTo(b))[0];
    if (target) battle.simulation.attack([unit], target);
  }
}

async function endBattle(won) {
  if (!battle || battle.closing) return;
  battle.closing = true;
  const send = async () => {
    try {
      const { result } = await api.finishSkirmish(battle.result());
      sound(won ? 'level' : 'error');
      openDialog(result.won ? '¡Victoria!' : battle.alive.length ? 'Retirada' : 'Derrota', [
        h('p', {}, result.won ? 'Has derrotado a todos los enemigos.' : 'Vuelve con más tropas: el enemigo sigue ahí.'),
        h('ul', { class: 'loot' }, h('li', {}, 'Oro: ', price('g', result.gold)), h('li', {}, `Experiencia: ${number(result.xp)}`), h('li', {}, `Enemigos derrotados: ${result.kills}`), h('li', {}, `Unidades perdidas: ${result.lost}`)),
        h('div', { class: 'actions' }, h('button', { class: 'btn', id: 'battle-home', onclick: closeDialog }, 'Volver al imperio'))], { close: returnHome });
    } catch (error) {
      openDialog('No se pudo guardar el resultado', [h('p', {}, error.message), h('div', { class: 'actions' },
        h('button', { class: 'btn', onclick: () => { closeDialog(); send(); } }, 'Reintentar'), h('button', { class: 'btn soft', onclick: () => { closeDialog(); returnHome(); } }, 'Volver sin premio'))], { locked: true });
    }
  };
  await send();
}

async function returnHome() {
  loading('Volviendo a casa…', 0.6);
  try {
    await loadHome({ center: true });
    await waitSprites(4000);
    view('game');
    playMusic('Spirit of Eternity');
  } catch (error) { failed(error); }
}

function neighborsDialog() {
  const list = game.save.neighbors;
  openDialog('Vecinos', h('div', { class: 'neighbors' }, list.map(neighbor => h('button', { class: 'neighbor', 'data-pid': neighbor.pid, onclick: () => visit(neighbor) },
    h('img', { src: neighbor.pic, alt: '', width: 48, height: 48 }), h('strong', {}, neighbor.name), h('small', {}, `Nivel ${neighbor.level}`)))), { wide: true });
}

async function visit(neighbor) {
  closeDialog();
  await flushMoves();
  try {
    loading(`Viajando a ${neighbor.name}…`, 0.4);
    const data = await api.village(neighbor.pid);
    const map = data.map;
    const world = new World({ items: map.items, columns: columnsOf(map), expansions: map.expansions, skin: map.skin, catalog: game.catalog, sideOf: () => 0 });
    game.mode = 'visit';
    game.visited = data;
    const anchor = keepOf(world) || { x: world.size / 2, y: world.size / 2 };
    engine.show(world, anchor, defaultZoom());
    await waitSprites(6000);
    view('game');
    scene();
  } catch (error) {
    view('game');
    toast(error.message, 'error');
  }
}

function scene() {
  document.body.dataset.mode = game.mode;
  const box = $('scene');
  box.hidden = game.mode === 'home';
  renderObjective();
  if (game.mode === 'battle') {
    box.replaceChildren(h('strong', {}, battle.setup.name), h('span', { id: 'battle-left' }, icon('target'), `Enemigos: ${battle.left}`), h('span', {}, icon('units'), `Tropas: ${battle.alive.length}`),
      h('button', { class: 'btn small', id: 'attack-all', onclick: () => { engine.select(battle.alive); autoAttack(battle.alive); follow = true; } }, 'Atacar todos'),
      h('button', { class: 'btn small danger', id: 'retreat', onclick: () => confirm('Retirarse', 'Conservarás las tropas vivas, pero sin recompensa de oro.', 'Retirarse', () => { battle.finished = true; endBattle(false); }, { danger: true }) }, 'Retirada'));
  } else if (game.mode === 'visit') {
    const { visited } = game;
    box.replaceChildren(h('strong', {}, `Imperio de ${visited.name}`), h('span', {}, `Nivel ${visited.level}`),
      visited.enemies.length ? h('button', { class: 'btn small danger', id: 'attack-village', onclick: () => squadDialog(`Atacar a ${visited.name}`, { village: visited.pid }, visited.enemies) }, icon('sword'), 'Atacar · ', price('g', visited.gold)) : null,
      h('button', { class: 'btn small', id: 'leave', onclick: returnHome }, 'Volver'));
  }
}

// ------------------------------------------------------ barra de herramientas

function tool(name) {
  if (name === 'home') {
    if (game.mode === 'visit') { returnHome(); return; }
    const anchor = game.mode === 'battle' ? battle.alive[0] : keepOf(engine.world);
    if (anchor) engine.center(anchor.x, anchor.y);
    return;
  }
  if (name === 'box') { if (game.mode !== 'visit') { boxTool(!engine.boxTool); if (engine.boxTool) toast('Arrastra sobre el mapa para seleccionar tropas.'); } return; }
  if (name === 'army') {
    const soldiers = game.mode === 'battle' ? battle.alive : game.mode === 'home' ? soldiersAtHome() : [];
    if (soldiers.length) engine.select(soldiers); else toast('No tienes tropas. Entrena soldados en un cuartel.');
    return;
  }
  if (game.mode !== 'home') { toast('Vuelve a tu imperio para usar esta opción.'); return; }
  if (engine.ghost) shop.cancel();
  if (name === 'shop') shop.open();
  else if (name === 'storage') shop.openStorage();
  else if (name === 'battles') battlesDialog();
  else if (name === 'neighbors') neighborsDialog();
}

for (const button of document.querySelectorAll('[data-tool]')) button.addEventListener('click', () => tool(button.dataset.tool));
$('open-settings').addEventListener('click', settingsDialog);
$('empire-name').addEventListener('click', nameDialog);
$('res-cash').parentElement.addEventListener('click', exchangeDialog);
$('loading-retry').addEventListener('click', boot);
document.addEventListener('visibilitychange', () => { if (document.hidden) { audio.music.pause(); if (game.mode === 'home') flushMoves(); } else playMusic(audio.track); });

setupAuth();
authMode(false);

// Punto de apoyo para las pruebas automáticas de navegador; no concede ventajas:
// cada acción se valida en el servidor.
window.socialEmpires = { engine, game, get home() { return home; }, get battle() { return battle; }, eco, spriteProgress };
boot();
