// Motor isométrico: mundo, cámara, dibujo en canvas y entrada de ratón/táctil.
import { ANIM, duration, facing, frameOf, sprite, thumb, tick, unitState } from './animator.js';

export const TILE_X = 54;
export const TILE_Y = 27;
export const BIG = 20;
const LAND_COLORS = ['#76c138', '#f4cf6a', '#eef9fc', '#1dc2f3', '#983f18', '#3e8f09', '#ecf2f9'];
const LAND_NAMES = ['terreno', 'terrenodesierto', 'terrenohielo', 'terrenomar2', 'terrenomineral', 'terrenoselva', 'terrenonubes'];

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

// En algunos edificios los fotogramas no son una animación sino variantes:
// árboles según el bioma, ranchos según sus ocupantes, minas terminadas o en obras.
function staticFrame(image, stateIndex, entity, skin) {
  const state = image.meta.states[stateIndex];
  const count = state.f.length;
  const { img } = entity.item;
  let index = 0;
  if (/^arbol[123]$/.test(img)) index = skin;
  else if (/^rancho/.test(img)) index = Math.min(count - 1, entity.row[6]?.length || 0);
  else if (count !== 2 && !/^(powergem|huevogrande2?|portonhielo)$/.test(img)) return null;
  const frame = state.f[index] >= 0 ? state.f[index] : state.f[0];
  return { box: state.b, frame: image.meta.frames[frame] };
}

export class Engine {
  constructor(canvas) {
    this.canvas = canvas;
    this.context = canvas.getContext('2d', { alpha: false });
    this.camera = { x: 0, y: 0, zoom: 0.8 };
    this.world = null;
    this.selection = new Set();
    this.ghost = null;
    this.box = null;
    this.hover = null;
    this.handlers = {};
    this.stats = { fps: 60, frame: 0 };
    this.quality = Math.min(window.devicePixelRatio || 1, 2);
    this.slow = 0;
    this.probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    this.probe.canvas.width = 1;
    this.probe.canvas.height = 1;
    this.visible = [];
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
    this.listen();
    this.last = performance.now();
    requestAnimationFrame(now => this.loop(now));
  }

  on(name, handler) { this.handlers[name] = handler; }
  emit(name, ...values) { return this.handlers[name]?.(...values); }

  show(world, center, zoom) {
    this.world = world;
    this.selection.clear();
    this.ghost = null;
    this.hover = null;
    if (zoom) this.camera.zoom = zoom;
    if (center) this.center(center.x, center.y);
    this.emit('select', []);
  }

  center(tx, ty) {
    const point = toWorld(tx, ty);
    this.camera.x = point.x;
    this.camera.y = point.y - TILE_Y;
    this.glide = null;
    this.clamp();
  }

  resize() {
    const { clientWidth, clientHeight } = this.canvas;
    this.width = clientWidth || 1;
    this.height = clientHeight || 1;
    this.canvas.width = Math.round(this.width * this.quality);
    this.canvas.height = Math.round(this.height * this.quality);
    this.dirtyGround = true;
  }

  clamp() {
    const { camera, world } = this;
    if (!world) return;
    const half = world.size * TILE_X;
    const depth = world.size * TILE_Y * 2;
    camera.x = Math.max(-half, Math.min(half, camera.x));
    camera.y = Math.max(0, Math.min(depth, camera.y));
  }

  minZoom() { return Math.max(0.22, Math.min(0.4, this.width / 4200)); }

  zoomBy(factor, sx = this.width / 2, sy = this.height / 2) {
    const before = this.toWorld(sx, sy);
    this.camera.zoom = Math.max(this.minZoom(), Math.min(1.6, this.camera.zoom * factor));
    const after = this.toWorld(sx, sy);
    this.camera.x += before.x - after.x;
    this.camera.y += before.y - after.y;
    this.clamp();
  }

  toWorld(sx, sy) {
    return { x: (sx - this.width / 2) / this.camera.zoom + this.camera.x, y: (sy - this.height / 2) / this.camera.zoom + this.camera.y };
  }

  toScreen(wx, wy) {
    return { x: (wx - this.camera.x) * this.camera.zoom + this.width / 2, y: (wy - this.camera.y) * this.camera.zoom + this.height / 2 };
  }

  tileAt(sx, sy) {
    const point = this.toWorld(sx, sy);
    return toTile(point.x, point.y);
  }

  // ------------------------------------------------------------------ bucle

  loop(now) {
    const elapsed = now - this.last;
    this.last = now;
    if (elapsed < 500) {
      this.stats.fps += (1000 / Math.max(1, elapsed) - this.stats.fps) * 0.05;
      // En equipos lentos se baja la resolución antes que la fluidez.
      this.slow = Math.max(0, this.slow + (elapsed > 26 ? 1 : -1));
      if (this.slow > 90 && this.quality > 0.75) {
        this.quality = Math.max(0.75, this.quality - 0.5);
        this.slow = 0;
        this.resize();
      }
    }
    const seconds = Math.min(elapsed / 1000, 0.1);
    this.now = now / 1000;
    if (this.world) {
      this.pan(seconds);
      if (this.world.dirty) this.world.rebuild();
      this.emit('update', seconds, this.now);
      this.draw();
      tick(this.now);
    }
    this.stats.frame += 1;
    requestAnimationFrame(next => this.loop(next));
  }

  pan(seconds) {
    const { keys, camera } = this;
    const speed = 900 * seconds / camera.zoom;
    if (keys.size) {
      if (keys.has('ArrowLeft') || keys.has('a')) camera.x -= speed;
      if (keys.has('ArrowRight') || keys.has('d')) camera.x += speed;
      if (keys.has('ArrowUp') || keys.has('w')) camera.y -= speed;
      if (keys.has('ArrowDown') || keys.has('s')) camera.y += speed;
      this.clamp();
    } else if (this.glide) {
      camera.x += this.glide.x * seconds;
      camera.y += this.glide.y * seconds;
      const drag = Math.exp(-5 * seconds);
      this.glide.x *= drag;
      this.glide.y *= drag;
      if (Math.hypot(this.glide.x, this.glide.y) < 20) this.glide = null;
      this.clamp();
    }
  }

  // ----------------------------------------------------------------- dibujo

  draw() {
    const { context: g, world, camera, now } = this;
    const zoom = camera.zoom * this.quality;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = world.tiles ? '#1d6f93' : '#24451c';
    g.fillRect(0, 0, this.canvas.width, this.canvas.height);
    g.setTransform(zoom, 0, 0, zoom, this.canvas.width / 2 - camera.x * zoom, this.canvas.height / 2 - camera.y * zoom);
    g.imageSmoothingQuality = 'medium';
    const topLeft = this.toWorld(0, 0);
    const bottomRight = this.toWorld(this.width, this.height);
    this.view = { left: topLeft.x, top: topLeft.y, right: bottomRight.x, bottom: bottomRight.y };
    this.drawLand(g);

    const visible = this.visible;
    visible.length = 0;
    for (const entity of world.entities) {
      const x = TILE_X * (entity.x - entity.y);
      const y = TILE_Y * (entity.x + entity.y);
      const margin = entity.unit ? 160 : 90 + 60 * Math.max(entity.width, entity.height);
      if (x < this.view.left - margin || x > this.view.right + margin || y < this.view.top - 60 || y > this.view.bottom + margin * 2.5) continue;
      entity.sx = x;
      entity.sy = y;
      entity.sortKey = entity.depth;
      visible.push(entity);
    }
    visible.sort((a, b) => a.sortKey - b.sortKey || a.uid - b.uid);

    for (const entity of visible) {
      // Granjas y sombras de selección van a ras de suelo.
      if (this.selection.has(entity)) this.drawFootprint(g, entity, '#fff7a8');
      else if (entity === this.hover) this.drawFootprint(g, entity, entity.side === 1 ? '#ff6a4d' : '#ffffff');
    }
    for (const entity of visible) if (entity !== this.ghost?.moving) this.drawEntity(g, entity, now);
    if (this.ghost) this.drawGhost(g);
    for (const effect of world.effects) effect.draw(g, now);
    for (const entity of visible) this.drawStatus(g, entity, now);
    this.emit('overlay', g, now);
    if (this.box) this.drawBox(g, zoom);
  }

  drawLand(g) {
    const { world, view } = this;
    const url = `/assets/html5/sprites/${LAND_NAMES[world.skin] || LAND_NAMES[0]}`;
    const land = sprite(url);
    if (world.tiles) this.sealSeams(g);
    for (let row = 0; row < world.columns; row += 1) {
      for (let column = 0; column < world.columns; column += 1) {
        const point = toWorld(column * BIG + BIG - 1, row * BIG + BIG - 1);
        if (point.x + 1080 < view.left || point.x - 1080 > view.right || point.y < view.top || point.y - 1080 > view.bottom) continue;
        const number = row * world.columns + column + 1;
        const mine = !world.expansions || world.expansions.has(number);
        const index = world.tiles ? world.tiles[number - 1] - 1 : mine ? 2 : 0;
        if (land.ready) {
          const { box, frame } = frameOf(land, index, 0);
          if (frame) {
            const scale = land.scale;
            // Medio píxel de solape: evita rendijas entre losetas al hacer zoom.
            g.drawImage(land.image, frame[0], frame[1], frame[2], frame[3],
              point.x - box[0] / 2 + frame[4] - 1, point.y - box[1] + frame[5] - 1, frame[2] / scale + 2, frame[3] / scale + 2);
          }
        } else {
          this.diamond(g, point.x, point.y, BIG, BIG);
          g.fillStyle = mine ? '#6fa23a' : '#4d7a2c';
          g.fill();
        }
      }
    }
  }

  // Tierra bajo las uniones entre losetas: si no, el mar asoma como una línea azul.
  sealSeams(g) {
    const { tiles, columns, skin } = this.world;
    const isLand = (column, row) => column < columns && row < columns && tiles[row * columns + column] !== 5;
    const line = (x1, y1, x2, y2) => {
      const from = toWorld(x1 - 0.5, y1 - 0.5);
      const to = toWorld(x2 - 0.5, y2 - 0.5);
      g.moveTo(from.x, from.y);
      g.lineTo(to.x, to.y);
    };
    g.beginPath();
    for (let row = 0; row < columns; row += 1) {
      for (let column = 0; column < columns; column += 1) {
        if (!isLand(column, row)) continue;
        const x = column * BIG;
        const y = row * BIG;
        if (isLand(column + 1, row)) line(x + BIG, y + 1, x + BIG, y + BIG - 1);
        if (isLand(column, row + 1)) line(x + 1, y + BIG, x + BIG - 1, y + BIG);
      }
    }
    g.strokeStyle = LAND_COLORS[skin] || LAND_COLORS[0];
    g.lineWidth = 10;
    g.stroke();
  }

  diamond(g, x, y, w, h) {
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + TILE_X * h, y - TILE_Y * h);
    g.lineTo(x + TILE_X * (h - w), y - TILE_Y * (w + h));
    g.lineTo(x - TILE_X * w, y - TILE_Y * w);
    g.closePath();
  }

  drawFootprint(g, entity, color) {
    if (entity.unit) {
      g.beginPath();
      g.ellipse(entity.sx, entity.sy, 26, 13, 0, 0, Math.PI * 2);
    } else {
      this.diamond(g, entity.sx, entity.sy, entity.width, entity.height);
    }
    g.lineWidth = 2.5;
    g.strokeStyle = color;
    g.globalAlpha = 0.9;
    g.stroke();
    g.globalAlpha = 0.18;
    g.fillStyle = color;
    g.fill();
    g.globalAlpha = 1;
  }

  // Devuelve el recorte y su posición en el mundo; también lo usa la selección.
  placement(entity, now = this.now) {
    const { item } = entity;
    if (!item.sprite) return null;
    const image = sprite(item.sprite);
    if (!image.ready) return null;
    let picked;
    if (entity.unit) {
      const index = unitState(image, entity.anim, entity.direction);
      picked = frameOf(image, index, now - entity.animAt, entity.anim !== ANIM.DIE);
      if (!picked.frame) return null;
      const [, , w, h, ox, oy] = picked.frame;
      return { image, frame: picked.frame, x: ox, y: oy, w: w / image.scale, h: h / image.scale, mirror: entity.mirror };
    }
    picked = staticFrame(image, Math.min(entity.row[3] || 0, image.meta.states.length - 1), entity, this.world.skin)
      || frameOf(image, Math.min(entity.row[3] || 0, image.meta.states.length - 1), now + entity.uid * 0.37);
    if (!picked.frame) return null;
    const [, , w, h, ox, oy] = picked.frame;
    return { image, frame: picked.frame, x: ox - Math.trunc(picked.box[0] / 2), y: oy - picked.box[1], w: w / image.scale, h: h / image.scale, mirror: 1 };
  }

  drawEntity(g, entity, now) {
    const place = this.placement(entity, now);
    if (!place) { this.drawPlaceholder(g, entity); return; }
    const { image, frame } = place;
    if (entity.fade !== undefined) g.globalAlpha = Math.max(0, entity.fade);
    if (place.mirror < 0) {
      g.save();
      g.translate(entity.sx, entity.sy);
      g.scale(-1, 1);
      g.drawImage(image.image, frame[0], frame[1], frame[2], frame[3], place.x, place.y, place.w, place.h);
      g.restore();
    } else {
      g.drawImage(image.image, frame[0], frame[1], frame[2], frame[3], entity.sx + place.x, entity.sy + place.y, place.w, place.h);
    }
    if (entity.fade !== undefined) g.globalAlpha = 1;
  }

  drawPlaceholder(g, entity) {
    const { item } = entity;
    if (item.sprite && !sprite(item.sprite).failed) {
      g.globalAlpha = 0.25;
      if (entity.unit) { g.beginPath(); g.ellipse(entity.sx, entity.sy, 16, 8, 0, 0, Math.PI * 2); } else this.diamond(g, entity.sx, entity.sy, entity.width, entity.height);
      g.fillStyle = '#3d2212';
      g.fill();
      g.globalAlpha = 1;
      return;
    }
    const size = entity.unit ? 60 : 70 * Math.max(entity.width, entity.height) ** 0.8;
    const image = item.thumb ? thumb(item.thumb) : null;
    const y = entity.sy - (entity.unit ? 0 : TILE_Y * Math.min(entity.width, entity.height) * 0.6);
    if (image?.complete && image.naturalWidth) g.drawImage(image, entity.sx - size / 2, y - size, size, size);
  }

  drawStatus(g, entity) {
    if (entity.dead || (entity.hp >= entity.maxHp && !this.selection.has(entity)) || entity.side === 2) return;
    if (!entity.unit && entity.hp >= entity.maxHp) return;
    const width = entity.unit ? 44 : 80;
    const top = entity.sy - (entity.unit ? 84 : 60 + 40 * entity.height);
    g.fillStyle = 'rgba(30,16,6,.75)';
    g.fillRect(entity.sx - width / 2 - 1, top - 1, width + 2, 8);
    const ratio = Math.max(0, entity.hp / entity.maxHp);
    g.fillStyle = entity.side === 1 ? '#e2492f' : ratio > 0.5 ? '#6cc644' : ratio > 0.25 ? '#f0b429' : '#e2492f';
    g.fillRect(entity.sx - width / 2, top, width * ratio, 6);
  }

  drawGhost(g) {
    const { item, x, y, ok, orientation = 0 } = this.ghost;
    const w = Math.max(1, item.width);
    const h = Math.max(1, item.height);
    const point = toWorld(x, y);
    this.diamond(g, point.x, point.y, w, h);
    g.fillStyle = ok ? 'rgba(120,220,80,.45)' : 'rgba(230,60,40,.5)';
    g.strokeStyle = ok ? '#e9ffd0' : '#ffd0c4';
    g.lineWidth = 2;
    g.fill();
    g.stroke();
    this.ghostEntity ??= new Entity([0, 0, 0, 0], item);
    if (this.ghostEntity.item !== item) this.ghostEntity = new Entity([0, 0, 0, 0], item);
    Object.assign(this.ghostEntity, { x, y, sx: point.x, sy: point.y, mirror: 1 });
    this.ghostEntity.row = [item.id, x, y, orientation];
    g.globalAlpha = 0.8;
    this.drawEntity(g, this.ghostEntity, this.now);
    g.globalAlpha = 1;
  }

  drawBox(g, zoom) {
    const from = this.toWorld(this.box.x0, this.box.y0);
    const to = this.toWorld(this.box.x1, this.box.y1);
    g.lineWidth = 2 * this.quality / zoom;
    g.strokeStyle = '#fff7a8';
    g.fillStyle = 'rgba(255,247,168,.15)';
    g.fillRect(from.x, from.y, to.x - from.x, to.y - from.y);
    g.strokeRect(from.x, from.y, to.x - from.x, to.y - from.y);
  }

  // -------------------------------------------------------------- selección

  pick(sx, sy, touch = false) {
    const point = this.toWorld(sx, sy);
    const slack = touch ? 18 / this.camera.zoom : 4;
    // Primero las unidades: son pequeñas y quedan delante de los edificios.
    let best = null;
    let bestDistance = Infinity;
    for (const entity of this.visible) {
      if (!entity.unit || entity.dead) continue;
      const dx = point.x - entity.sx;
      const dy = point.y - (entity.sy - 32);
      const distance = Math.hypot(dx, dy * 0.7);
      if (Math.abs(dx) < 26 + slack && Math.abs(dy) < 42 + slack && distance < bestDistance) { best = entity; bestDistance = distance; }
    }
    if (best) return best;
    for (let index = this.visible.length - 1; index >= 0; index -= 1) {
      const entity = this.visible[index];
      if (entity.unit || entity.dead) continue;
      const place = this.placement(entity);
      if (!place) continue;
      const px = point.x - entity.sx - place.x;
      const py = point.y - entity.sy - place.y;
      if (px < 0 || py < 0 || px >= place.w || py >= place.h) continue;
      this.probe.clearRect(0, 0, 1, 1);
      this.probe.drawImage(place.image.image, place.frame[0] + px * place.image.scale, place.frame[1] + py * place.image.scale, 1, 1, 0, 0, 1, 1);
      if (this.probe.getImageData(0, 0, 1, 1).data[3] > 40) return entity;
    }
    const tile = toTile(point.x, point.y);
    return this.world.entities.find(entity => !entity.unit && !entity.dead && tile.x <= entity.x && tile.x > entity.x - entity.width
      && tile.y <= entity.y && tile.y > entity.y - entity.height) || null;
  }

  select(entities) {
    this.selection = new Set(entities);
    this.emit('select', [...this.selection]);
  }

  listen() {
    const { canvas } = this;
    this.keys = new Set();
    const pointers = new Map();
    let gesture = null;
    const position = event => {
      const bounds = canvas.getBoundingClientRect();
      return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
    };
    canvas.addEventListener('contextmenu', event => event.preventDefault());
    canvas.addEventListener('pointerdown', event => {
      if (!this.world) return;
      canvas.setPointerCapture(event.pointerId);
      const at = position(event);
      pointers.set(event.pointerId, at);
      this.glide = null;
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        gesture = { kind: 'pinch', distance: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        this.box = null;
      } else if (pointers.size === 1) {
        gesture = { kind: 'press', at, last: at, time: event.timeStamp, button: event.button, touch: event.pointerType !== 'mouse',
          box: !this.ghost && event.button === 0 && (event.shiftKey || this.boxTool) };
      }
    });
    canvas.addEventListener('pointermove', event => {
      if (!this.world) return;
      const at = position(event);
      this.pointer = at;
      if (!pointers.has(event.pointerId)) {
        this.moveHover(at);
        return;
      }
      pointers.set(event.pointerId, at);
      if (gesture?.kind === 'pinch' && pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const distance = Math.hypot(a.x - b.x, a.y - b.y);
        const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        this.camera.x -= (middle.x - gesture.x) / this.camera.zoom;
        this.camera.y -= (middle.y - gesture.y) / this.camera.zoom;
        if (gesture.distance > 0) this.zoomBy(distance / gesture.distance, middle.x, middle.y);
        Object.assign(gesture, { distance, x: middle.x, y: middle.y });
        return;
      }
      if (!gesture || gesture.kind === 'pinch') return;
      const moved = Math.hypot(at.x - gesture.at.x, at.y - gesture.at.y);
      if (gesture.kind === 'press' && moved > (gesture.touch ? 10 : 5)) gesture.kind = gesture.box ? 'box' : 'drag';
      if (gesture.kind === 'box') {
        this.box = { x0: gesture.at.x, y0: gesture.at.y, x1: at.x, y1: at.y };
      } else if (gesture.kind === 'drag') {
        const dx = (at.x - gesture.last.x) / this.camera.zoom;
        const dy = (at.y - gesture.last.y) / this.camera.zoom;
        this.camera.x -= dx;
        this.camera.y -= dy;
        this.clamp();
        const seconds = Math.max(8, event.timeStamp - (gesture.lastTime || gesture.time)) / 1000;
        gesture.speed = { x: -dx / seconds, y: -dy / seconds };
        gesture.lastTime = event.timeStamp;
        canvas.style.cursor = 'grabbing';
      }
      gesture.last = at;
    });
    const release = event => {
      if (!pointers.delete(event.pointerId)) return;
      canvas.style.cursor = '';
      const done = gesture;
      if (pointers.size) { if (done?.kind === 'pinch') gesture = { kind: 'done' }; return; }
      gesture = null;
      if (!done || event.type === 'pointercancel') { this.box = null; return; }
      const at = position(event);
      if (done.kind === 'press') {
        this.moveHover(at);
        this.emit('tap', { ...at, button: done.button, shift: event.shiftKey, touch: done.touch, tile: this.tileAt(at.x, at.y) });
      } else if (done.kind === 'drag' && done.speed && event.timeStamp - done.lastTime < 60) {
        const top = 2600 / this.camera.zoom;
        this.glide = { x: Math.max(-top, Math.min(top, done.speed.x)), y: Math.max(-top, Math.min(top, done.speed.y)) };
      } else if (done.kind === 'box') {
        const { x0, y0, x1, y1 } = this.box;
        const from = this.toWorld(Math.min(x0, x1), Math.min(y0, y1));
        const to = this.toWorld(Math.max(x0, x1), Math.max(y0, y1));
        this.box = null;
        this.emit('box', this.visible.filter(entity => entity.unit && !entity.dead && entity.sx >= from.x && entity.sx <= to.x
          && entity.sy - 25 >= from.y && entity.sy - 25 <= to.y));
      }
    };
    canvas.addEventListener('pointerup', release);
    canvas.addEventListener('pointercancel', release);
    canvas.addEventListener('dblclick', event => { if (this.world) this.emit('double', position(event)); });
    canvas.addEventListener('wheel', event => {
      event.preventDefault();
      if (this.world) this.zoomBy(Math.exp(-Math.max(-120, Math.min(120, event.deltaY)) * 0.0016), position(event).x, position(event).y);
    }, { passive: false });
    canvas.addEventListener('pointerleave', () => { this.hover = null; });
    window.addEventListener('keydown', event => {
      if (event.target.closest?.('input, textarea, select, dialog') || event.ctrlKey || event.metaKey || event.altKey) return;
      const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
      if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'a', 'd', 'w', 's'].includes(key)) {
        this.keys.add(key);
        this.glide = null;
        event.preventDefault();
      } else if (key === '+' || key === '-') this.zoomBy(key === '+' ? 1.2 : 1 / 1.2);
      else this.emit('key', key);
    });
    window.addEventListener('keyup', event => this.keys.delete(event.key.length === 1 ? event.key.toLowerCase() : event.key));
    window.addEventListener('blur', () => { this.keys.clear(); this.box = null; });
  }

  moveHover(at) {
    if (this.ghost) {
      const tile = this.tileAt(at.x, at.y);
      this.emit('ghost', tile);
      return;
    }
    this.hover = this.pick(at.x, at.y);
    this.canvas.style.cursor = this.hover ? 'pointer' : '';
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
