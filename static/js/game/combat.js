// Movimiento, órdenes y combate de las unidades. Lo usan el imperio y las batallas.
import { ANIM } from '../engine/assets.js';
import { animate, dyingTime, face, TILE_X, TILE_Y, toWorld } from '../engine/world.js';

const LOGIC_FPS = 30; // attack_interval del juego original va en fotogramas a 30 por segundo
const AGGRO = 10; // AGGRO_RANGE del original.

export const isWorker = entity => entity.unit && entity.item.subcat_functional === 71;
export const canFight = entity => entity.item.attack > 0 && entity.item.attack_range > 0;
export const isSoldier = entity => entity.unit && canFight(entity) && !isWorker(entity);

// Doble clic del juego original: elige hasta 20 unidades del mismo oficio a 10 casillas o menos.
const NEAR = 10;
const MOST = 20;
const CRAFT = { 502: 'healer', 590: 'healer', 866: 'healer', 886: 'healer', 569: 'monk', 570: 'engineer' };
export const craftOf = ({ id, item }) => CRAFT[id] || ([72, 77, 78, 79, 80].includes(item.subcat_functional) ? (item.attack_range <= 1 ? 'melee' : 'ranged') : item.subcat_functional);
export function comrades(entity, entities) {
  const craft = craftOf(entity);
  const away = other => Math.hypot(other.x - entity.x, other.y - entity.y);
  return entities.filter(other => other.unit && !other.dead && other.side === entity.side && craftOf(other) === craft && away(other) <= NEAR)
    .sort((a, b) => away(a) - away(b)).slice(0, MOST);
}
const reachOf = entity => (entity.item.attack_range <= 1 ? 1.5 : entity.item.attack_range + 0.5);

class Projectile {
  constructor(from, to, item, now, onHit) {
    const start = toWorld(from.x, from.y);
    const end = toWorld(to.x, to.y);
    Object.assign(this, { x0: start.x, y0: start.y - (from.unit ? 40 : 110), x1: end.x, y1: end.y - (to.unit ? 32 : 45), now, onHit });
    const distance = Math.hypot(this.x1 - this.x0, this.y1 - this.y0);
    this.heavy = item.groups.includes('siege');
    this.magic = !this.heavy && item.type === 'u' && item.attack_range >= 8;
    this.time = Math.max(0.12, distance / (this.heavy ? 520 : 800));
    this.arc = this.heavy ? distance * 0.35 : distance * 0.1;
  }

  point(t) {
    return { x: this.x0 + (this.x1 - this.x0) * t, y: this.y0 + (this.y1 - this.y0) * t - Math.sin(t * Math.PI) * this.arc };
  }

  done(now) { return now - this.now >= this.time; }

  draw(g, now) {
    const t = Math.min(1, (now - this.now) / this.time);
    const at = this.point(t);
    if (this.heavy || this.magic) {
      g.beginPath();
      g.arc(at.x, at.y, this.heavy ? 9 : 7, 0, Math.PI * 2);
      g.fillStyle = this.heavy ? '#4a4540' : '#8fe3ff';
      g.strokeStyle = this.heavy ? '#241f1b' : '#ffffff';
      g.lineWidth = 2;
      g.fill();
      g.stroke();
      return;
    }
    const before = this.point(Math.max(0, t - 0.08 / Math.max(this.time, 0.1)));
    const angle = Math.atan2(at.y - before.y, at.x - before.x);
    g.strokeStyle = '#5b3414';
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(at.x - Math.cos(angle) * 24, at.y - Math.sin(angle) * 24);
    g.lineTo(at.x, at.y);
    g.stroke();
  }
}

export class Floating {
  constructor(tx, ty, text, color, now, icon = null) {
    const point = toWorld(tx, ty);
    Object.assign(this, { x: point.x + (Math.random() - 0.5) * 20, y: point.y - 90, text, color, now, icon });
  }

  done(now) { return now - this.now > 1.3; }

  draw(g, now) {
    const t = (now - this.now) / 1.3;
    const y = this.y - t * 46;
    g.globalAlpha = Math.max(0, 1 - t * t);
    g.font = '800 24px "Inter Variable", system-ui, sans-serif';
    g.textAlign = 'center';
    g.lineWidth = 5;
    g.lineJoin = 'round';
    g.strokeStyle = 'rgba(12,20,34,.85)';
    g.strokeText(this.text, this.x, y);
    g.fillStyle = this.color;
    g.fillText(this.text, this.x, y);
    if (this.icon?.complete && this.icon.naturalWidth) g.drawImage(this.icon, this.x + g.measureText(this.text).width / 2 + 4, y - 24, 28, 28);
    g.globalAlpha = 1;
  }
}

export class Simulation {
  constructor(world, handlers = {}, { battle = false } = {}) {
    this.world = world;
    this.handlers = handlers;
    this.battle = battle;
    this.now = 0;
    this.scan = 0;
  }

  // -------------------------------------------------------------- órdenes

  stop(entity) {
    entity.path = null;
    entity.target = null;
    entity.order = null;
    entity.goal = null;
    entity.resume = null;
  }

  go(entity, goal, reach = 0) {
    // Lo que vuela va en línea recta, por encima de todo.
    entity.path = entity.item.flying ? [{ x: goal.x, y: goal.y }] : this.world.path(entity, goal, reach);
    entity.goal = goal;
  }

  // Formación del juego original: un cuadro que crece desde la casilla pulsada, una unidad por casilla.
  formation(units, x, y) {
    const { world } = this;
    const { size } = world;
    const moving = new Set(units);
    const taken = new Set(world.entities.filter(entity => entity.unit && !entity.dead && !moving.has(entity) && !entity.path)
      .map(entity => Math.round(entity.y) * size + Math.round(entity.x)));
    const start = world.nearestFree(Math.max(0, Math.min(size - 1, x)), Math.max(0, Math.min(size - 1, y)), taken);
    const cells = [];
    const add = (cx, cy) => {
      if (cells.length < units.length && world.inside(cx, cy) && !world.solid[cy * size + cx] && !taken.has(cy * size + cx)) cells.push({ x: cx, y: cy });
    };
    for (let ring = 0; start && ring < size && cells.length < units.length; ring += 1) {
      for (let cy = start.y; cy <= start.y + ring; cy += 1) add(start.x + ring, cy);
      for (let cx = start.x + ring - 1; cx >= start.x; cx -= 1) add(cx, start.y + ring);
    }
    return cells;
  }

  move(units, x, y) {
    const cells = this.formation(units, x, y);
    const sorted = [...units].sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y));
    for (const [index, unit] of sorted.entries()) {
      const cell = cells[index];
      if (!cell) continue;
      this.stop(unit);
      unit.order = { kind: 'move' };
      this.go(unit, cell);
    }
  }

  attack(units, target) {
    for (const unit of units) {
      if (!canFight(unit)) continue;
      this.stop(unit);
      unit.target = target;
      unit.order = { kind: 'attack' };
      unit.repath = 0;
    }
  }

  // Trabajo junto a un edificio o recurso: talar, picar o entrar.
  work(unit, target, kind) {
    this.stop(unit);
    unit.order = { kind, target, since: 0 };
    this.go(unit, this.approach(unit, target));
  }

  // Casilla libre pegada a la huella más cercana a la unidad.
  approach(unit, target) {
    let best = null;
    let bestDistance = Infinity;
    for (let y = target.y - target.height; y <= target.y + 1; y += 1) {
      for (let x = target.x - target.width; x <= target.x + 1; x += 1) {
        const edge = x === target.x - target.width || x === target.x + 1 || y === target.y - target.height || y === target.y + 1;
        if (!edge || !this.world.inside(x, y) || this.world.solid[y * this.world.size + x]) continue;
        const distance = Math.hypot(unit.x - x, unit.y - y);
        if (distance < bestDistance) { best = { x, y }; bestDistance = distance; }
      }
    }
    return best || { x: target.x, y: target.y };
  }

  // -------------------------------------------------------------- simulación

  update(seconds, now) {
    this.now = now;
    const { world } = this;
    this.scan -= seconds;
    const scanning = this.scan <= 0;
    if (scanning) this.scan = 0.35;
    const fighters = scanning ? world.entities.filter(entity => !entity.dead && entity.side !== 2) : null;
    for (const entity of [...world.entities]) {
      if (entity.dead) { this.decay(entity, seconds); continue; }
      if (entity.side === 2) continue;
      if (entity.cooldown > 0) entity.cooldown -= seconds;
      if (scanning && !entity.target && canFight(entity) && !isWorker(entity) && (!entity.order || entity.order.kind === 'idle')) this.acquire(entity, fighters);
      if (entity.unit) this.updateUnit(entity, seconds, now);
      else if (entity.target) this.shoot(entity, now);
    }
    if (world.effects.length) {
      world.effects = world.effects.filter(effect => {
        if (!effect.done(now)) return true;
        effect.onHit?.();
        return false;
      });
    }
  }

  decay(entity, seconds) {
    if (!entity.unit) return;
    entity.left -= seconds;
    if (entity.recovers) {
      if (entity.left <= 0) this.revive(entity);
      return;
    }
    if (entity.left < 0.6) entity.fade = entity.left / 0.6;
    if (entity.left <= 0) this.world.remove(entity);
  }

  acquire(entity, fighters) {
    const range = entity.unit ? Math.max(AGGRO, entity.item.attack_range + 1) : entity.item.attack_range;
    let best = null;
    let bestScore = Infinity;
    for (const other of fighters) {
      if (other.side === entity.side || other.dead) continue;
      // En casa los trolls solo persiguen tropas; los edificios no sufren daños.
      if (!other.unit && (!this.battle || (!canFight(other) && !other.keep))) continue;
      const distance = entity.distanceTo(other);
      const score = distance + (other.unit ? 0 : 3);
      if (distance <= range && score < bestScore) { best = other; bestScore = score; }
    }
    if (best) {
      entity.target = best;
      entity.repath = 0;
      entity.home ??= { x: Math.round(entity.x), y: Math.round(entity.y) };
    }
  }

  updateUnit(entity, seconds, now) {
    const { target } = entity;
    if (target) {
      if (target.dead) {
        const next = entity.resume;
        entity.resume = null;
        entity.target = null;
        entity.path = null;
        entity.order = null;
        // Tras derribar una muralla se retoma lo que se estaba haciendo.
        if (next?.item && !next.dead) { entity.target = next; entity.repath = 0; }
        else if (next && !next.item) { entity.order = { kind: 'move' }; this.go(entity, next); }
      } else {
        const distance = entity.distanceTo(target);
        if (distance <= reachOf(entity)) {
          entity.path = null;
          this.shoot(entity, now);
          return;
        }
        // Las patrullas de casa abandonan la persecución si se alejan demasiado.
        if (!this.battle && entity.side === 1 && entity.home && Math.hypot(entity.x - entity.home.x, entity.y - entity.home.y) > 22) {
          entity.target = null;
          entity.order = { kind: 'move' };
          this.go(entity, entity.home);
          return;
        }
        entity.repath -= seconds;
        if (entity.repath <= 0 || !entity.path) {
          entity.repath = 0.8 + Math.random() * 0.5;
          this.go(entity, target.unit ? { x: Math.round(target.x), y: Math.round(target.y) } : this.approach(entity, target), Math.max(0, reachOf(entity) - 1.2));
          if (!entity.path?.length) { entity.stuck = (entity.stuck || 0) + 1; if (entity.stuck > 4) { entity.target = null; entity.order = null; entity.stuck = 0; } }
          else entity.stuck = 0;
        }
      }
    }
    if (entity.path?.length) {
      this.step(entity, seconds, now);
      return;
    }
    const { order } = entity;
    if (order && (order.kind === 'harvest' || order.kind === 'enter')) { this.labour(entity, order, seconds, now); return; }
    if (entity.path) {
      entity.path = null;
      if (order?.kind === 'move') { entity.order = null; entity.home = { x: entity.x, y: entity.y }; }
      this.handlers.arrived?.(entity);
    }
    if (entity.target) return;
    animate(entity, ANIM.IDLE, now);
    // En reposo miran de vez en cuando a otro lado (4 % cada 61 fotogramas, como en el original).
    if (Math.random() < 0.04 * seconds * LOGIC_FPS / 61) this.glance(entity);
  }

  glance(entity) {
    const dx = Math.round(Math.random() * 2) - 1;
    const dy = Math.round(Math.random() * 2) - 1;
    if (dx || dy) face(entity, dx, dy);
  }

  // Píxeles por fotograma de cada unidad; los aldeanos dependen del ayuntamiento y el gimnasio.
  speed(entity) {
    return Math.max(1, (isWorker(entity) && entity.side === 0 && this.handlers.workerSpeed?.()) || entity.item.velocity);
  }

  // Como en el original, la velocidad se mide en la pantalla y sobre el eje que más avanza.
  step(entity, seconds, now) {
    let left = seconds;
    while (left > 0 && entity.path?.length) left = this.advance(entity, left, now);
  }

  advance(entity, seconds, now) {
    const { world } = this;
    const next = entity.path[0];
    const cell = world.solid[next.y * world.size + next.x];
    if (cell === 2 && entity.side === 0 && !entity.item.flying) {
      // Una muralla enemiga cierra el paso: se derriba y se sigue.
      const wall = world.entities.find(other => !other.unit && !other.dead && next.x <= other.x && next.x > other.x - other.width
        && next.y <= other.y && next.y > other.y - other.height);
      if (wall && canFight(entity)) {
        entity.resume = entity.target || entity.goal;
        entity.target = wall;
        entity.path = null;
        return 0;
      }
    }
    if (cell === 1 && !entity.item.flying && !(Math.round(entity.x) === next.x && Math.round(entity.y) === next.y)) {
      // Alguien construyó en medio del camino.
      if (entity.goal) this.go(entity, entity.goal); else entity.path = null;
      if (entity.path?.[0] && world.solid[entity.path[0].y * world.size + entity.path[0].x] === 1) entity.path = null;
      return 0;
    }
    const dx = next.x - entity.x;
    const dy = next.y - entity.y;
    const time = Math.max(TILE_X * Math.abs(dx - dy), TILE_Y * Math.abs(dx + dy)) / (this.speed(entity) * LOGIC_FPS);
    if (time > 0.001) face(entity, dx, dy);
    animate(entity, ANIM.WALK, now);
    if (seconds < time) {
      entity.x += dx * seconds / time;
      entity.y += dy * seconds / time;
      return 0;
    }
    entity.x = next.x;
    entity.y = next.y;
    entity.path.shift();
    return seconds - time;
  }

  labour(entity, order, seconds, now) {
    const { target } = order;
    if (target.dead) { this.stop(entity); this.handlers.idle?.(entity, order); return; }
    if (entity.distanceTo(target) > 1.6) {
      // No hay forma de llegar.
      this.stop(entity);
      this.handlers.unreachable?.(entity, target);
      return;
    }
    if (order.kind === 'enter') {
      this.stop(entity);
      this.handlers.enter?.(entity, target);
      return;
    }
    face(entity, target.x - (target.width - 1) / 2 - entity.x, target.y - (target.height - 1) / 2 - entity.y);
    animate(entity, ANIM.HARVEST, now);
    if (Math.floor(order.since / 0.7) !== Math.floor((order.since + seconds) / 0.7)) this.handlers.chop?.(entity, target);
    order.since += seconds;
    if (order.since >= 3.2 && !order.sent) {
      order.sent = true;
      this.handlers.harvest?.(entity, target);
    }
  }

  shoot(entity, now) {
    const { target } = entity;
    if (target.dead || (!entity.unit && entity.distanceTo(target) > reachOf(entity) + 0.5)) { entity.target = null; return; }
    if (entity.unit) {
      const centre = target.unit ? target : { x: target.x - (target.width - 1) / 2, y: target.y - (target.height - 1) / 2 };
      face(entity, centre.x - entity.x, centre.y - entity.y);
      animate(entity, ANIM.ATTACK, now);
    }
    if (entity.cooldown > 0) return;
    entity.cooldown = Math.max(0.25, (entity.item.attack_interval || 35) / LOGIC_FPS);
    const hit = () => this.damage(target, entity);
    if (entity.item.attack_range > 1) this.world.effects.push(new Projectile(entity, target, entity.item, now, hit));
    else hit();
    this.handlers.sound?.(entity.item.attack_range > 1 ? 'shot' : 'hit', entity);
  }

  damage(target, source) {
    if (target.dead) return;
    const critical = Math.random() < 0.08;
    const base = source.item.attack * (0.85 + Math.random() * 0.3) * (critical ? 1.6 : 1);
    const amount = Math.max(1, Math.round(base - (target.item.defense || 0)));
    target.hp -= amount;
    target.hurtAt = this.now;
    this.handlers.hurt?.(target, source);
    if (critical) this.world.effects.push(new Floating(target.x, target.y, `${amount}!`, '#ffd23f', this.now));
    if (target.hp <= 0) { this.kill(target); return; }
    // Quien recibe un golpe sin tener objetivo se defiende.
    if (target.unit && !target.target && canFight(target) && !isWorker(target) && target.order?.kind !== 'move') { target.target = source; target.repath = 0; }
  }

  kill(entity) {
    entity.dead = true;
    entity.hp = 0;
    entity.path = null;
    if (entity.unit) {
      entity.anim = ANIM.DIE;
      entity.animAt = this.now;
      entity.left = dyingTime(entity) + 0.8;
    } else {
      this.world.effects.push(new Collapse(entity, this.now));
      this.world.remove(entity);
    }
    this.handlers.killed?.(entity);
  }

  // En el propio imperio nadie se pierde: la unidad queda tendida y luego se levanta.
  knockOut(entity) {
    entity.recovers = true;
    entity.left = 12;
  }

  revive(entity) {
    Object.assign(entity, { recovers: false, dead: false, hp: entity.maxHp * 0.5, anim: ANIM.IDLE, target: null, order: null, resume: null, path: null });
  }

  // Curación lenta de las tropas en reposo dentro del imperio.
  rest(seconds) {
    for (const entity of this.world.entities) {
      if (entity.unit && !entity.dead && entity.hp < entity.maxHp && !entity.target && this.now - (entity.hurtAt || 0) > 6) {
        entity.hp = Math.min(entity.maxHp, entity.hp + entity.maxHp * 0.04 * seconds);
      }
    }
  }
}

class Collapse {
  constructor(entity, now) {
    const point = toWorld(entity.x, entity.y);
    this.x = point.x;
    this.y = point.y - TILE_Y * entity.height;
    this.now = now;
    this.puffs = Array.from({ length: 10 + entity.width * 4 }, () => ({
      x: (Math.random() - 0.5) * TILE_X * entity.width * 1.6, y: (Math.random() - 0.5) * TILE_Y * entity.height * 1.6,
      size: 14 + Math.random() * 22, delay: Math.random() * 0.35 }));
  }

  done(now) { return now - this.now > 1.2; }

  draw(g, now) {
    for (const puff of this.puffs) {
      const t = (now - this.now - puff.delay) / 0.8;
      if (t < 0 || t > 1) continue;
      g.globalAlpha = 0.6 * (1 - t);
      g.fillStyle = '#d8c9ad';
      g.beginPath();
      g.arc(this.x + puff.x, this.y + puff.y - t * 40, puff.size * (0.6 + t), 0, Math.PI * 2);
      g.fill();
    }
    g.globalAlpha = 1;
  }
}

// ------------------------------------------------------------------ batallas

// Una escaramuza: el escenario viene del servidor, que también valida el resultado.
export class Battle {
  constructor(setup, catalog, worldClass) {
    this.setup = setup;
    this.kills = {};
    this.lost = [];
    const wanted = new Map();
    for (const row of setup.enemies) wanted.set(row.join(), true);
    this.world = new worldClass({
      items: setup.items.map(row => [...row]), columns: setup.columns, tiles: setup.tiles, expansions: null,
      skin: setup.terrain - 1000, catalog,
      sideOf: (row, item) => (item.type === 'u' ? (wanted.has(row.slice(0, 3).join()) ? 1 : 2) : ['h', 't', 'e'].includes(item.race) && item.life > 5 && ![4, 6].includes(item.category_id) ? 1 : 2),
    });
    for (const entity of this.world.entities) {
      entity.wanted = wanted.has(entity.row.slice(0, 3).join());
      entity.keep = entity.wanted && !entity.unit;
      entity.breakable = entity.side === 1 && !entity.unit;
    }
    this.enemies = this.world.entities.filter(entity => entity.wanted);
    this.world.rebuild();
    const [sx, sy] = setup.spawn;
    const taken = new Set();
    this.squad = setup.units.map(row => {
      const cell = this.world.nearestFree(sx, sy, taken) || { x: sx, y: sy };
      taken.add(cell.y * this.world.size + cell.x);
      const entity = this.world.add([row[0], cell.x, cell.y, 0, 0, 0, [], {}]);
      entity.side = 0;
      entity.origin = row;
      return entity;
    });
    this.simulation = new Simulation(this.world, { killed: entity => this.killed(entity) }, { battle: true });
    this.finished = false;
  }

  get left() { return this.enemies.filter(entity => !entity.dead).length; }
  get alive() { return this.squad.filter(entity => !entity.dead); }

  killed(entity) {
    if (entity.origin) this.lost.push(entity.origin);
    else if (entity.wanted) this.kills[entity.id] = (this.kills[entity.id] || 0) + 1;
    this.onChange?.(entity);
    if (!this.finished && (!this.left || !this.alive.length)) {
      this.finished = true;
      this.onEnd?.(this.left === 0);
    }
  }

  result() { return { token: this.setup.token, kills: this.kills, lost: this.lost }; }
}
