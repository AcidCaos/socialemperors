// Lo que comparten las escenas con mapa.
import { app, go } from '../core/app.js';
import { sound } from '../core/audio.js';
import { clamp } from '../core/format.js';
import { device } from '../core/settings.js';
import { toWorld } from '../engine/world.js';
import { canFight, comrades } from '../game/combat.js';
import { state } from '../game/economy.js';
import { closeDialog, closeSheet, h, openDialog, toast } from '../ui/dom.js';

export const defaultZoom = () => clamp(app.engine.width / 1500, 0.55, 0.95);
export const columnsOf = map => (map.expansions.some(land => land > 25) || map.items.some(row => Math.max(row[1], row[2]) >= 100) ? 9 : 5);
export const keepOf = world => world.entities.find(entity => state.config.townHalls.includes(entity.id));
export const anchorOf = world => keepOf(world) || { x: world.size / 2, y: world.size / 2 };
// Centro del dibujo de un edificio o unidad, en coordenadas del mundo.
export const middle = (entity, lift = 30) => {
  const point = toWorld(entity.x - (entity.unit ? 0 : (entity.width - 1) / 2), entity.y - (entity.unit ? 0 : (entity.height - 1) / 2));
  return { x: point.x, y: point.y - (entity.unit ? 30 : lift) };
};

// Onda que confirma dónde se ha dado la orden.
export class Ping {
  constructor(x, y, color, now) { Object.assign(this, { ...toWorld(x, y), color, now }); }
  done(now) { return now - this.now > 0.55; }
  draw(g, now) {
    const t = clamp((now - this.now) / 0.55, 0, 1);
    g.globalAlpha = 1 - t;
    g.lineWidth = 5 * (1 - t) + 1;
    g.strokeStyle = this.color;
    g.beginPath();
    g.ellipse(this.x, this.y, 14 + 34 * t, 7 + 17 * t, 0, 0, Math.PI * 2);
    g.stroke();
    g.globalAlpha = 1;
  }
}

export function ping(target) {
  const { engine } = app;
  const at = target.item && !target.unit ? { x: target.x - (target.width - 1) / 2, y: target.y - (target.height - 1) / 2 } : target;
  engine.world.effects.push(new Ping(at.x, at.y, target.side === 1 ? '#ff6a4d' : '#ffffff', engine.now));
  sound('tap');
}

export const mySelection = () => [...app.engine.selection].filter(entity => entity.unit && entity.side === 0 && !entity.dead);

// Un toque elige la unidad (con Mayús, la suma o la quita); dos, también a sus compañeras cercanas.
let touched = null;
export const forgetTouch = () => { touched = null; };
export function chooseUnit(hit, tap) {
  const { engine } = app;
  const set = tap.shift ? new Set(engine.selection) : new Set();
  if (tap.shift && set.has(hit)) set.delete(hit); else set.add(hit);
  engine.select(set);
  touched = hit;
}
export function chooseNear(at) {
  const { engine } = app;
  const hit = engine.pick(at.x, at.y, at.touch);
  // Si iba andando, el segundo toque ya no cae encima: vale la que eligió el primero.
  const unit = hit?.unit && hit.side === 0 ? hit : touched;
  touched = null;
  if (!unit || unit.dead) return false;
  engine.select(new Set([...(at.shift ? engine.selection : []), ...comrades(unit, engine.world.entities)]));
  sound('tap');
  return true;
}

// Órdenes a tropas comunes al imperio y a la batalla. Devuelve true si ya se atendió.
export function orderAttack(hit, units, simulation) {
  if (hit?.side !== 1 || !units.some(canFight)) return false;
  simulation.attack(units.filter(canFight), hit);
  ping(hit);
  return true;
}
export function orderMove(tile, units, simulation) {
  if (!units.length) return false;
  if (app.engine.world.inside(tile.x, tile.y)) {
    simulation.move(units, tile.x, tile.y);
    ping({ x: tile.x, y: tile.y });
  }
  return true;
}

export const effects = {
  sound,
  hurt(target, source) {
    const at = middle(target);
    app.engine.particles.burst(!target.unit ? 'dust' : device.blood ? 'blood' : 'spark', at.x, at.y, source.item.attack_range > 1 ? 3 : 4, 8);
  },
};

export async function problem(error) {
  if (error.status === 401) {
    closeDialog();
    closeSheet();
    await go('auth', { message: 'Tu sesión terminó. Vuelve a entrar.' });
    return;
  }
  if (error.code === 'game_reset' || error.code === 'csrf') {
    openDialog('Partida actualizada', [h('p', {}, error.message), h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: () => window.location.reload() }, 'Recargar'))], { locked: true });
    return;
  }
  toast(error.message || 'Algo salió mal.', 'error');
  if (!error.status && error.code !== 'offline') console.error(error);
}
