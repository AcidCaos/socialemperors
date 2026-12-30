// Mundo isométrico: entidades, ocupación del terreno y rutas. Sin DOM: se prueba en Node.
import { ANIM, duration, facing, sprite, unitState } from './assets.js';

export const TILE_X = 54;
export const TILE_Y = 27;
export const BIG = 20;
export const toWorld = (tx, ty) => ({ x: TILE_X * (tx - ty), y: TILE_Y * (tx + ty) });
export function toTile(wx, wy) {
  const across = wx / TILE_X;
  const down = wy / TILE_Y;
  return { x: Math.ceil((across + down) / 2), y: Math.ceil((down - across) / 2) };
}

let nextId = 1;

export class Entity {
  constructor(row, item, side = 0) {
    this.uid = nextId++;
    this.row = row;
    this.item = item;
    this.side = side; // 0 propio, 1 enemigo, 2 decorado
    this.unit = item.type === 'u';
    this.x = row[1];
    this.y = row[2];
    this.maxHp = Math.max(1, item.life);
    this.hp = this.maxHp;
    this.anim = ANIM.IDLE;
    this.animAt = Math.random() * 5;
    this.direction = 1 + Math.floor(Math.random() * 5);
    this.mirror = Math.random() < 0.5 ? -1 : 1;
    this.path = null;
    this.target = null;
    this.order = null;
    this.cooldown = 0;
    this.dead = false;
  }

  get id() { return this.row[0]; }
  get width() { return Math.max(1, this.item.width); }
  get height() { return Math.max(1, this.item.height); }
  get depth() {
    return this.unit ? this.x + this.y : this.x + this.y - (this.width + this.height) / 2 + 1;
  }

  // Distancia en casillas hasta la huella del edificio o hasta la unidad.
  distanceTo(other) {
    if (other.unit) return Math.hypot(this.x - other.x, this.y - other.y);
    const dx = Math.max(other.x - other.width + 1 - this.x, 0, this.x - other.x);
    const dy = Math.max(other.y - other.height + 1 - this.y, 0, this.y - other.y);
    return Math.hypot(dx, dy);
  }
}

export class World {
  constructor({ items, columns, expansions = null, tiles = null, skin = 0, catalog, sideOf }) {
    this.columns = columns;
    this.size = columns * BIG;
    this.expansions = expansions ? new Set(expansions) : null;
    this.tiles = tiles;
    this.skin = skin;
    this.catalog = catalog;
    this.sideOf = sideOf || (() => 0);
    this.entities = [];
    this.effects = [];
    this.solid = new Uint8Array(this.size * this.size);
    for (const row of items) this.add(row);
    this.rebuild();
  }

  add(row) {
    const item = this.catalog.get(row[0]);
    if (!item || item.category_id === 6) return null;
    const entity = new Entity(row, item, this.sideOf(row, item));
    this.entities.push(entity);
    if (!entity.unit) this.dirty = true;
    return entity;
  }

  remove(entity) {
    const index = this.entities.indexOf(entity);
    if (index >= 0) this.entities.splice(index, 1);
    entity.dead = true;
    if (!entity.unit) this.dirty = true;
  }

  find(key) {
    return this.entities.find(entity => !entity.dead && entity.row[0] === key[0] && entity.row[1] === key[1] && entity.row[2] === key[2]);
  }

  // 0 libre, 1 sólido, 2 se puede derribar (murallas y edificios enemigos).
  rebuild() {
    const { solid, size } = this;
    solid.fill(0);
    if (this.tiles) {
      for (let y = 0; y < size; y += 1) {
        for (let x = 0; x < size; x += 1) if (this.tiles[Math.floor(y / BIG) * this.columns + Math.floor(x / BIG)] === 5) solid[y * size + x] = 1;
      }
    }
    for (const entity of this.entities) {
      if (entity.unit || entity.item.subcat_functional === 122 || entity.item.subcat_functional === 222) continue;
      const value = entity.side === 1 && entity.breakable ? 2 : 1;
      this.eachCell(entity, (x, y) => { solid[y * size + x] = Math.max(solid[y * size + x], value); });
    }
    this.dirty = false;
  }

  eachCell(entity, visit, px = entity.x, py = entity.y) {
    for (let y = py - entity.height + 1; y <= py; y += 1) {
      for (let x = px - entity.width + 1; x <= px; x += 1) if (this.inside(x, y)) visit(x, y);
    }
  }

  inside(x, y) { return x >= 0 && y >= 0 && x < this.size && y < this.size; }
  blocked(x, y) { return !this.inside(x, y) || this.solid[y * this.size + x] === 1; }
  landAt(x, y) { return Math.floor(y / BIG) * this.columns + Math.floor(x / BIG) + 1; }
  owned(x, y) { return this.inside(x, y) && (!this.expansions || this.expansions.has(this.landAt(x, y))); }

  // Las mismas reglas que comprueba el servidor antes de construir.
  canPlace(item, x, y, ignore = null) {
    const w = Math.max(1, item.width);
    const h = Math.max(1, item.height);
    for (let cy = y - h + 1; cy <= y; cy += 1) for (let cx = x - w + 1; cx <= x; cx += 1) if (!this.owned(cx, cy)) return false;
    if (item.type === 'u') return true;
    return !this.entities.some(other => other !== ignore && !other.unit
      && other.x > x - w && other.x - other.width < x && other.y > y - h && other.y - other.height < y);
  }

  nearestFree(x, y, taken = null) {
    for (let ring = 0; ring < 14; ring += 1) {
      let best = null;
      let bestDistance = Infinity;
      for (let dy = -ring; dy <= ring; dy += 1) {
        for (let dx = -ring; dx <= ring; dx += 1) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
          const cx = x + dx;
          const cy = y + dy;
          if (!this.inside(cx, cy) || this.solid[cy * this.size + cx] || taken?.has(cy * this.size + cx)) continue;
          const distance = dx * dx + dy * dy;
          if (distance < bestDistance) { best = { x: cx, y: cy }; bestDistance = distance; }
        }
      }
      if (best) return best;
    }
    return null;
  }

  // A* en 8 direcciones. Si no se llega, lleva a la casilla más cercana posible.
  path(from, goal, reach = 0) {
    const { size, solid } = this;
    const sx = Math.round(from.x);
    const sy = Math.round(from.y);
    const gx = Math.round(goal.x);
    const gy = Math.round(goal.y);
    if (!this.inside(sx, sy) || !this.inside(gx, gy)) return null;
    if (!this.cost) {
      this.cost = new Float32Array(size * size);
      this.stamp = new Uint32Array(size * size);
      this.parent = new Int32Array(size * size);
      this.search = 0;
    }
    const { cost, stamp, parent } = this;
    this.search += 1;
    const mark = this.search * 2; // mark = abierto, mark + 1 = cerrado
    const heap = [];
    const push = (node, priority) => {
      let index = heap.push([priority, node]) - 1;
      while (index) {
        const up = (index - 1) >> 1;
        if (heap[up][0] <= heap[index][0]) break;
        [heap[up], heap[index]] = [heap[index], heap[up]];
        index = up;
      }
    };
    const pop = () => {
      const top = heap[0];
      const last = heap.pop();
      if (heap.length) {
        heap[0] = last;
        for (let index = 0; ;) {
          const left = index * 2 + 1;
          let small = index;
          if (left < heap.length && heap[left][0] < heap[small][0]) small = left;
          if (left + 1 < heap.length && heap[left + 1][0] < heap[small][0]) small = left + 1;
          if (small === index) break;
          [heap[small], heap[index]] = [heap[index], heap[small]];
          index = small;
        }
      }
      return top[1];
    };
    const guess = (x, y) => {
      const dx = Math.abs(x - gx);
      const dy = Math.abs(y - gy);
      return Math.max(dx, dy) + 0.414 * Math.min(dx, dy);
    };
    const start = sy * size + sx;
    cost[start] = 0;
    stamp[start] = mark;
    parent[start] = -1;
    push(start, guess(sx, sy));
    let best = start;
    let bestGuess = guess(sx, sy);
    for (let visited = 0; heap.length && visited < 9000; visited += 1) {
      const node = pop();
      if (stamp[node] === mark + 1) continue;
      stamp[node] = mark + 1;
      const x = node % size;
      const y = (node - x) / size;
      const left = guess(x, y);
      if (left < bestGuess) { best = node; bestGuess = left; }
      if (left <= reach) break;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          if (!dx && !dy) continue;
          const nx = x + dx;
          const ny = y + dy;
          if (!this.inside(nx, ny)) continue;
          const next = ny * size + nx;
          if (solid[next] === 1 || stamp[next] === mark + 1) continue;
          if (dx && dy && (solid[y * size + nx] || solid[ny * size + x])) continue; // sin cortar esquinas
          const total = cost[node] + (dx && dy ? 1.414 : 1) + (solid[next] === 2 ? 7 : 0);
          if (stamp[next] === mark && cost[next] <= total) continue;
          cost[next] = total;
          stamp[next] = mark;
          parent[next] = node;
          push(next, total + guess(nx, ny));
        }
      }
    }
    const route = [];
    for (let node = best; node !== start && node >= 0; node = parent[node]) route.push({ x: node % size, y: Math.floor(node / size) });
    return route.reverse();
  }
}

export function face(entity, dx, dy) {
  const [direction, mirror] = facing(TILE_X * (dx - dy), TILE_Y * (dx + dy));
  entity.direction = direction;
  entity.mirror = mirror;
}

export function animate(entity, animation, now) {
  if (entity.anim === animation) return;
  entity.anim = animation;
  entity.animAt = now;
}

export function dyingTime(entity) {
  const image = entity.item.sprite && sprite(entity.item.sprite);
  return image?.ready ? Math.min(2.5, duration(image, unitState(image, ANIM.DIE, entity.direction))) : 0.6;
}
