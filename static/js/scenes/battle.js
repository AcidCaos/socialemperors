// Escaramuzas y asaltos: elegir tropas, combatir y cobrar.
import { app, go, register, veil } from '../core/app.js';
import { playMusic, sound } from '../core/audio.js';
import { clock, number } from '../core/format.js';
import { World } from '../engine/world.js';
import { sprite } from '../engine/assets.js';
import { Battle, canFight } from '../game/combat.js';
import * as eco from '../game/economy.js';
import * as api from '../net/api.js';
import { closeDialog, closeSheet, confirm, h, icon, openDialog, openSheet, price, sheetOpen, thumb, toast } from '../ui/dom.js';
import { drawMinimap, sceneBar, stat } from '../ui/hud.js';
import { refreshPanel, renderPanel } from '../ui/panel.js';
import { defaultZoom, effects, middle, mySelection, orderAttack, orderMove, problem } from './common.js';

const MAX_SQUAD = 40;
const home = params => go('home', { center: true, ...params }, { text: 'Volviendo a casa…' });

const scene = {
  map: true,
  enter({ setup }) {
    const { engine } = app;
    this.battle = new Battle(setup, app.catalog, World);
    this.world = this.battle.world;
    this.simulation = this.battle.simulation;
    this.closing = false;
    this.follow = false;
    this.timer = 0;
    Object.assign(this.simulation.handlers, effects);
    this.battle.onChange = entity => {
      engine.selection.delete(entity);
      const at = middle(entity);
      engine.particles.burst('dust', at.x, at.y, 8, 16);
      renderPanel(this);
      this.bar();
    };
    this.battle.onEnd = won => setTimeout(() => this.end(won), 1500);
    engine.bind({
      tap: tap => this.tap(tap),
      double: at => { const hit = engine.pick(at.x, at.y); if (hit?.unit && hit.side === 0) engine.select(engine.visible.filter(entity => entity.id === hit.id && entity.side === 0 && !entity.dead)); return true; },
      box: units => { engine.select(units.filter(unit => unit.side === 0)); app.boxTool(false); },
      select: () => renderPanel(this),
      moved: () => { this.follow = false; },
      update: (seconds, now) => this.update(seconds, now),
      key: name => {
        if (name === 'Escape') engine.select([]);
        else if (name === 'e') engine.select(this.battle.alive);
        else if (name === 'r') app.boxTool(!engine.boxTool);
        else if (name === 'h') this.home();
      },
    });
    const [x, y] = setup.spawn;
    engine.show(this.world, { x, y }, defaultZoom());
    for (const entity of this.battle.enemies) if (entity.item.sprite) sprite(entity.item.sprite);
    this.bar();
  },
  ready() {
    playMusic('BATALLA');
    app.engine.select(this.battle.squad);
    toast('Toca a un enemigo para atacarlo o el terreno para moverte.');
  },
  leave() { this.battle.finished = true; sceneBar(); },
  home() { const [unit] = this.battle.alive; if (unit) app.engine.camera.fly(unit.x, unit.y); },

  tap(tap) {
    const { engine } = app;
    const hit = engine.pick(tap.x, tap.y, tap.touch);
    const units = mySelection();
    this.follow = false;
    if (orderAttack(hit, units, this.simulation)) return;
    if (hit?.unit && hit.side === 0) {
      const set = tap.shift ? new Set(engine.selection) : new Set();
      if (tap.shift && set.has(hit)) set.delete(hit); else set.add(hit);
      engine.select(set);
    } else if (hit && hit.side !== 2) engine.select([hit]);
    else if (!orderMove(tap.tile, units, this.simulation)) engine.select([]);
  },

  update(seconds, now) {
    const { camera } = app.engine;
    const { alive } = this.battle;
    this.simulation.update(seconds, now);
    // La cámara acompaña a las tropas hasta que el jugador mueve el mapa.
    if (this.follow && alive.length) {
      const x = 54 * alive.reduce((sum, unit) => sum + unit.x - unit.y, 0) / alive.length;
      const y = 27 * alive.reduce((sum, unit) => sum + unit.x + unit.y, 0) / alive.length;
      const ease = Math.min(1, seconds * 2.5);
      camera.pan((x - camera.x) * ease, (y - camera.y) * ease);
    }
    this.timer += seconds;
    if (this.timer > 0.25) { this.timer = 0; refreshPanel(); drawMinimap(); }
  },

  autoAttack(units) {
    for (const unit of units.filter(canFight)) {
      let best = null;
      let bestDistance = Infinity;
      for (const enemy of this.battle.enemies) {
        const distance = enemy.dead ? Infinity : unit.distanceTo(enemy);
        if (distance < bestDistance) { best = enemy; bestDistance = distance; }
      }
      if (best) this.simulation.attack([unit], best);
    }
    this.follow = true;
  },

  bar() {
    const { battle } = this;
    sceneBar(h('strong', {}, battle.setup.name), stat('target', `${battle.left} enemigos`, 'battle-left'), stat('users', `${battle.alive.length} tropas`),
      h('button', { class: 'btn small', id: 'attack-all', onclick: () => { app.engine.select(battle.alive); this.autoAttack(battle.alive); } }, icon('swords'), 'Atacar todos'),
      h('button', { class: 'btn small quiet', id: 'retreat', onclick: () => confirm('Retirarse', 'Conservas las tropas vivas, pero no cobras el oro.', 'Retirarse', () => { battle.finished = true; this.end(false); }, { danger: true }) }, icon('flag'), 'Retirada'));
  },

  async end(won) {
    if (this.closing || app.scene !== this) return;
    this.closing = true;
    try {
      const { result } = await api.finishSkirmish(this.battle.result());
      const survivors = this.battle.alive.length;
      sound(result.won ? 'win' : 'lose');
      if (result.won) for (let index = 0; index < 3; index += 1) setTimeout(() => app.engine.world && app.engine.particles.burst('party', app.engine.camera.x + (index - 1) * 260, app.engine.camera.y - 60, 40, 40), index * 220);
      openDialog(result.won ? '¡Victoria!' : survivors ? 'Retirada' : 'Derrota', [
        h('p', {}, result.won ? 'Has derrotado a todos los enemigos.' : 'Vuelve con más tropas: el enemigo sigue ahí.'),
        h('dl', { class: 'loot' }, [['Oro', price('g', result.gold)], ['Experiencia', number(result.xp)], ['Enemigos derrotados', result.kills], ['Unidades perdidas', result.lost]]
          .map(([name, value]) => h('div', {}, h('dt', {}, name), h('dd', {}, typeof value === 'number' ? String(value) : value)))),
        h('div', { class: 'actions' }, h('button', { class: 'btn', id: 'battle-home', onclick: closeDialog }, 'Volver al imperio'))], { close: home, tone: result.won ? 'victory' : '' });
    } catch (error) {
      this.closing = false;
      openDialog('No se pudo guardar el resultado', [h('p', {}, error.message), h('div', { class: 'actions' },
        h('button', { class: 'btn quiet', onclick: () => { closeDialog(); home(); } }, 'Volver sin premio'),
        h('button', { class: 'btn', onclick: () => { closeDialog(); this.end(won); } }, 'Reintentar'))], { locked: true });
    }
  },
};
register('battle', scene);

// ------------------------------------------------------ antes de la batalla

export async function openBattles() {
  try {
    const { skirmishes } = await api.skirmishes();
    if (app.scene?.name !== 'home') return;
    openSheet('battles', 'Batallas', [h('p', { class: 'hint' }, 'Desembarca con tu ejército y derrota a todos los enemigos. Las unidades que caigan se pierden.'),
      h('div', { class: 'missions' }, skirmishes.map(entry => {
        const locked = eco.state.resources.level < entry.level;
        const until = eco.now() + entry.wait;
        return h('article', { class: `mission${locked ? ' off' : ''}` },
          h('div', { class: 'mission-top' }, h('strong', {}, entry.name), entry.won ? h('span', { class: 'won' }, icon('check'), 'Ganada') : null),
          h('div', { class: 'foes' }, entry.enemies.slice(0, 6).map(([id, amount]) => h('span', { title: app.catalog.get(id).name }, thumb(app.catalog.get(id), 44), h('b', {}, `${amount}`)))),
          h('div', { class: 'mission-foot' }, price('g', entry.gold), h('button', { class: 'btn small', 'data-mission': entry.id, disabled: locked, onclick: () => {
            if (eco.now() < until) toast(`Podrás volver en ${clock(until - eco.now())}.`); else openSquad(entry.name, { id: entry.id }, entry.enemies);
          } }, locked ? `Nivel ${entry.level}` : entry.wait ? `En ${clock(entry.wait)}` : 'Atacar')));
      }))]);
  } catch (error) { await problem(error); }
}

export function openSquad(name, target, enemies) {
  const soldiers = app.home.soldiers();
  if (!soldiers.length) {
    openDialog(name, [h('p', {}, 'Aún no tienes tropas. Construye un cuartel y entrena soldados antes de salir a combatir.'), h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: closeDialog }, 'Entendido'))]);
    return;
  }
  const groups = new Map();
  for (const unit of soldiers) groups.set(unit.id, [...(groups.get(unit.id) || []), unit]);
  const chosen = new Map();
  let room = MAX_SQUAD;
  for (const [id, list] of groups) { chosen.set(id, Math.min(list.length, room)); room -= chosen.get(id); }
  const count = () => [...chosen.values()].reduce((sum, value) => sum + value, 0);
  const total = h('span', { class: 'stat' });
  const odds = h('p', { class: 'odds' });
  const go_ = h('button', { class: 'btn', id: 'start-battle', onclick: () => start(target, [...groups].flatMap(([id, list]) => list.slice(0, chosen.get(id))), go_) }, icon('swords'), 'Al ataque');
  const foe = eco.strength(enemies.map(([id, amount]) => [app.catalog.get(id), amount]));
  const update = () => {
    total.replaceChildren(icon('users'), `${count()} de ${MAX_SQUAD}`);
    go_.disabled = !count();
    const ratio = eco.strength([...chosen].map(([id, amount]) => [app.catalog.get(id), amount])) / Math.max(1, foe);
    odds.className = `odds ${ratio < 0.8 ? 'bad' : ratio < 1.2 ? 'even' : 'good'}`;
    odds.textContent = ratio < 0.8 ? `Tu ejército tiene el ${Math.round(ratio * 100)} % de la fuerza enemiga. Entrena más tropas antes de ir.` : ratio < 1.2 ? 'Será una batalla igualada.' : 'Tu ejército es superior.';
  };
  const rows = [...groups].map(([id, list]) => {
    const label = h('b', {}, `${chosen.get(id)} / ${list.length}`);
    const change = delta => {
      if (delta > 0 && count() >= MAX_SQUAD) { toast(`Como máximo ${MAX_SQUAD} unidades por batalla.`); return; }
      chosen.set(id, Math.max(0, Math.min(list.length, chosen.get(id) + delta)));
      label.textContent = `${chosen.get(id)} / ${list.length}`;
      update();
    };
    return h('li', { class: 'person' }, thumb(list[0].item, 44), h('div', {}, h('strong', {}, list[0].item.name)),
      h('span', { class: 'stepper' }, h('button', { 'aria-label': `Quitar ${list[0].item.name}`, onclick: () => change(-1) }, icon('minus')), label, h('button', { 'aria-label': `Añadir ${list[0].item.name}`, onclick: () => change(1) }, icon('plus'))));
  });
  update();
  openDialog(name, [h('ul', { class: 'people' }, rows), odds, h('div', { class: 'actions' }, total, go_)]);
}

async function start(target, units, button) {
  button.disabled = true;
  try {
    await app.home.flushMoves();
    const { result } = await api.startSkirmish(() => ({ ...target, units: units.filter(unit => !unit.dead).map(unit => unit.row.slice(0, 3)) }));
    closeDialog();
    if (sheetOpen()) closeSheet();
    veil('Navegando hacia la batalla…', 0.2);
    await go('battle', { setup: result }, { text: 'Navegando hacia la batalla…', limit: 6000 });
  } catch (error) {
    closeDialog();
    if (document.body.dataset.view === 'loading' && app.scene?.map) document.body.dataset.view = 'game';
    await problem(error);
  }
}
