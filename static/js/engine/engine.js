// Motor: bucle, dibujo en Canvas 2D y selección. No sabe de reglas ni de red.
import { tr } from '../core/i18n.js';
import { ANIM, art, detail, frameOf, picture, sprite, tick, unitState } from './assets.js';
import { Camera } from './camera.js';
import { Input } from './input.js';
import { Particles } from './particles.js';
import { Sky } from './sky.js';
import { BIG, Entity, TILE_X, TILE_Y, toTile, toWorld } from './world.js';

export const LAND = [['terreno', '#76c138'], ['terrenodesierto', '#f4cf6a'], ['terrenohielo', '#eef9fc'], ['terrenomar2', '#1dc2f3'],
  ['terrenomineral', '#983f18'], ['terrenoselva', '#3e8f09'], ['terrenonubes', '#ecf2f9']];
const SEA = '#1d6f93';
const ICE = 2;
// Dragones adultos, dioses y titanes: su tamaño en pantalla se puede elegir.
const GIANT = /\b(dragon|god|colossus)\b/;
export const GIANT_SIZE = { small: 0.7, original: 1, large: 1.35 };
const QUALITY = { low: 0.75, medium: 1 };
const FONT = '"Inter Variable", system-ui, sans-serif';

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

// Halo cálido de las ventanas en modo noche, dibujado una sola vez.
function makeGlow() {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const g = canvas.getContext('2d');
  const light = g.createRadialGradient(64, 64, 4, 64, 64, 64);
  light.addColorStop(0, 'rgba(255,190,90,.85)');
  light.addColorStop(0.4, 'rgba(255,160,60,.28)');
  light.addColorStop(1, 'rgba(255,150,50,0)');
  g.fillStyle = light;
  g.fillRect(0, 0, 128, 128);
  return canvas;
}

export class Engine {
  constructor(canvas) {
    this.canvas = canvas;
    this.context = canvas.getContext('2d', { alpha: false });
    this.camera = new Camera();
    this.particles = new Particles();
    this.world = null;
    this.selection = new Set();
    this.ghost = null;
    this.box = null;
    this.hover = null;
    this.night = 0;
    this.sky = new Sky();
    this.lights = true;
    this.giants = 1;
    this.mode = 'auto';
    this.handlers = {};
    this.visible = [];
    this.stats = { fps: 60, frame: 0 };
    this.maxQuality = Math.min(window.devicePixelRatio || 1, 2);
    this.quality = this.maxQuality;
    this.slow = 0;
    this.glow = makeGlow();
    this.input = new Input(this);
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
    this.last = performance.now();
    this.now = this.last / 1000;
    this.loop = this.loop.bind(this);
    requestAnimationFrame(this.loop);
  }

  // auto se adapta al equipo; las demás se respetan aunque vaya más lento.
  setQuality(mode) {
    if (this.mode === mode) return;
    this.mode = mode;
    this.quality = Math.min(QUALITY[mode] || this.maxQuality, this.maxQuality);
    this.sky.density = mode === 'low' ? 0.4 : 1;
    this.slow = 0;
    this.resize();
  }
  get level() { return this.quality >= Math.min(1.5, this.maxQuality) ? 'high' : this.quality >= 1 ? 'medium' : 'low'; }

  // Con la nieve de Navidad los prados se ven nevados, sin tocar la partida.
  landOf(world) { return world.skin === 0 && this.sky.snow ? ICE : world.skin; }

  // Un manejador por evento: los pone la escena activa y se van con ella.
  bind(handlers) { this.handlers = handlers; }
  emit(name, ...values) { return this.handlers[name]?.(...values); }

  show(world, center, zoom) {
    this.world = world;
    this.selection.clear();
    this.ghost = null;
    this.hover = null;
    this.box = null;
    this.visible.length = 0;
    this.particles.clear();
    this.camera.size = world.size;
    if (zoom) this.camera.zoom = zoom;
    if (center) this.camera.center(center.x, center.y);
    this.emit('select', []);
  }

  hide() {
    this.world = null;
    this.selection.clear();
    this.visible.length = 0;
    this.ghost = null;
  }

  center(tx, ty) { this.camera.center(tx, ty); }
  toScreen(wx, wy) { return this.camera.toScreen(wx, wy); }
  toWorld(sx, sy) { return this.camera.toWorld(sx, sy); }
  tileAt(sx, sy) { const point = this.toWorld(sx, sy); return toTile(point.x, point.y); }

  resize() {
    const { clientWidth, clientHeight } = this.canvas;
    this.width = clientWidth || 1;
    this.height = clientHeight || 1;
    this.camera.width = this.width;
    this.camera.height = this.height;
    this.canvas.width = Math.round(this.width * this.quality);
    this.canvas.height = Math.round(this.height * this.quality);
    if (this.world) this.draw(0); // Cambiar el tamaño borra el lienzo: se repinta ya para que no parpadee.
  }

  // ------------------------------------------------------------------ bucle

  loop(now) {
    requestAnimationFrame(this.loop);
    const elapsed = now - this.last;
    this.last = now;
    this.now = now / 1000;
    if (!this.world) return;
    if (elapsed < 400) {
      this.stats.fps += (1000 / Math.max(1, elapsed) - this.stats.fps) * 0.05;
      // En equipos lentos se baja la resolución antes que la fluidez.
      this.slow = Math.max(0, this.slow + (elapsed > 21 ? 1 : -0.5));
      if (this.mode === 'auto' && this.slow > 80 && this.quality > 0.75) {
        this.quality = Math.max(0.75, this.quality - 0.35);
        this.slow = 0;
        this.resize();
      }
    }
    const seconds = Math.min(elapsed / 1000, 0.1);
    this.input.update(seconds);
    this.camera.update(seconds);
    if (this.world.dirty) this.world.rebuild();
    this.emit('update', seconds, this.now);
    if (!this.world) return;
    this.resolveHover();
    this.night += (this.sky.update(seconds) - this.night) * Math.min(1, seconds * 3);
    this.draw(seconds);
    tick(this.now);
    this.stats.frame += 1;
  }

  resolveHover() {
    const at = this.input.hoverAt;
    if (!at) return;
    if (this.ghost) { this.emit('ghost', this.tileAt(at.x, at.y)); return; }
    this.hover = this.pick(at.x, at.y);
    if (!this.input.gesture) this.canvas.style.cursor = this.hover ? 'pointer' : '';
  }

  // ----------------------------------------------------------------- dibujo

  draw(seconds) {
    const { context: g, world, camera, now, quality } = this;
    const zoom = camera.zoom * quality;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = world.tiles ? SEA : this.landOf(world) === ICE ? '#7f97a8' : '#2d5420';
    g.fillRect(0, 0, this.canvas.width, this.canvas.height);
    const matrix = [zoom, 0, 0, zoom, this.canvas.width / 2 - camera.x * zoom, this.canvas.height / 2 - camera.y * zoom];
    g.setTransform(...matrix);
    g.imageSmoothingQuality = 'medium';
    const from = this.toWorld(0, 0);
    const to = this.toWorld(this.width, this.height);
    this.view = { left: from.x, top: from.y, right: to.x, bottom: to.y };
    this.snowy = this.sky.snow && this.landOf(world) === ICE;
    this.drawLand(g);
    this.cull();

    const { visible, selection } = this;
    for (const entity of visible) {
      if (selection.has(entity)) this.drawFootprint(g, entity, entity.side === 1 ? '#ff6a4d' : '#ffffff', 1);
      else if (entity === this.hover) this.drawFootprint(g, entity, entity.side === 1 ? '#ff6a4d' : '#ffffff', 0.5);
    }
    for (const entity of visible) if (entity !== this.ghost?.moving) this.drawEntity(g, entity, now);
    this.sky.drawClouds(g, this.view, now);
    if (this.night > 0.01 || this.sky.warm > 0.01 || this.snowy) this.drawNight(g, matrix);
    if (this.ghost) this.drawGhost(g);
    for (const effect of world.effects) effect.draw(g, now);
    this.particles.draw(g, seconds);
    g.setTransform(1, 0, 0, 1, 0, 0);
    this.sky.drawFalling(g, this.width, this.height, quality, camera, now, this.snowy);
    g.setTransform(...matrix);
    for (const entity of visible) this.drawStatus(g, entity, seconds);
    this.emit('overlay', g, now);
    if (this.box) this.drawBox(g);
  }

  cull() {
    const { visible, view, world } = this;
    visible.length = 0;
    for (const entity of world.entities) {
      const x = TILE_X * (entity.x - entity.y);
      const y = TILE_Y * (entity.x + entity.y);
      const margin = entity.unit ? 160 : 90 + 60 * Math.max(entity.width, entity.height);
      if (x < view.left - margin || x > view.right + margin || y < view.top - 60 || y > view.bottom + margin * 2.5) continue;
      entity.sx = x;
      entity.sy = y;
      entity.sortKey = entity.depth;
      visible.push(entity);
    }
    visible.sort((a, b) => a.sortKey - b.sortKey || a.uid - b.uid);
  }

  drawLand(g) {
    const { world, view } = this;
    const [name, color] = LAND[this.landOf(world)] || LAND[0];
    const land = sprite(`/assets/html5/sprites/${name}`);
    if (world.tiles) this.sealSeams(g);
    for (let row = 0; row < world.columns; row += 1) {
      for (let column = 0; column < world.columns; column += 1) {
        const point = toWorld(column * BIG + BIG - 1, row * BIG + BIG - 1);
        if (point.x + 1080 < view.left || point.x - 1080 > view.right || point.y < view.top || point.y - 1080 > view.bottom) continue;
        const number = row * world.columns + column + 1;
        const mine = !world.expansions || world.expansions.has(number);
        if (!land.ready) {
          this.diamond(g, point.x, point.y, BIG, BIG);
          g.fillStyle = mine ? color : '#5f9a30';
          g.fill();
          continue;
        }
        const { box, frame } = frameOf(land, world.tiles ? world.tiles[number - 1] - 1 : mine ? 2 : 0, 0);
        if (!frame) continue;
        // Un píxel de solape: evita rendijas entre losetas al hacer zoom.
        g.drawImage(land.image, frame[0], frame[1], frame[2], frame[3],
          point.x - box[0] / 2 + frame[4] - 1, point.y - box[1] + frame[5] - 1, frame[2] / land.scale + 2, frame[3] / land.scale + 2);
      }
    }
  }

  // Tierra bajo las uniones entre losetas: si no, el mar asoma como una línea azul.
  sealSeams(g) {
    const { world } = this;
    if (!world.seams) {
      const { tiles, columns } = world;
      const isLand = (column, row) => column >= 0 && row >= 0 && column < columns && row < columns && tiles[row * columns + column] !== 5;
      const seams = new Path2D();
      const line = (x1, y1, x2, y2) => {
        const from = toWorld(x1 - 1, y1 - 1);
        const to = toWorld(x2 - 1, y2 - 1);
        seams.moveTo(from.x, from.y);
        seams.lineTo(to.x, to.y);
      };
      for (let row = 0; row < columns; row += 1) {
        for (let column = 0; column < columns; column += 1) {
          if (!isLand(column, row)) continue;
          const x = column * BIG;
          const y = row * BIG;
          // Junto a la costa la línea se queda corta para no pintar arena sobre el agua.
          const inset = (land, other) => (land && other ? 0 : 1.5);
          if (isLand(column + 1, row)) {
            line(x + BIG, y + inset(isLand(column, row - 1), isLand(column + 1, row - 1)), x + BIG, y + BIG - inset(isLand(column, row + 1), isLand(column + 1, row + 1)));
          }
          if (isLand(column, row + 1)) {
            line(x + inset(isLand(column - 1, row), isLand(column - 1, row + 1)), y + BIG, x + BIG - inset(isLand(column + 1, row), isLand(column + 1, row + 1)), y + BIG);
          }
        }
      }
      world.seams = seams;
    }
    [, g.strokeStyle] = LAND[this.landOf(world)] || LAND[0];
    g.lineWidth = 28;
    g.stroke(world.seams);
  }

  diamond(g, x, y, w, h) {
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + TILE_X * h, y - TILE_Y * h);
    g.lineTo(x + TILE_X * (h - w), y - TILE_Y * (w + h));
    g.lineTo(x - TILE_X * w, y - TILE_Y * w);
    g.closePath();
  }

  drawFootprint(g, entity, color, alpha) {
    const pulse = alpha === 1 ? 1 + Math.sin(this.now * 5) * 0.04 : 1;
    if (entity.unit) {
      g.beginPath();
      g.ellipse(entity.sx, entity.sy, 26 * pulse, 13 * pulse, 0, 0, Math.PI * 2);
    } else {
      this.diamond(g, entity.sx, entity.sy, entity.width, entity.height);
    }
    g.lineJoin = 'round';
    g.lineWidth = 3;
    g.strokeStyle = color;
    g.fillStyle = color;
    g.globalAlpha = 0.95 * alpha;
    g.stroke();
    g.globalAlpha = 0.22 * alpha;
    g.fill();
    g.globalAlpha = 1;
  }

  // Devuelve el recorte y su posición en el mundo; también lo usa la selección.
  placement(entity, now = this.now) {
    const { item } = entity;
    if (!item.sprite) return null;
    let image = sprite(item.sprite);
    if (!image.ready) return null;
    let picked;
    if (entity.unit) {
      const state = unitState(image, entity.anim, entity.direction);
      picked = frameOf(image, state, now - entity.animAt, entity.anim !== ANIM.DIE);
      // De cerca se usa el atlas en alta definición, si trae esa animación.
      const fine = item.hd && this.mode !== 'low' && this.camera.zoom * this.quality > image.scale ? detail(item.hd) : null;
      if (fine && state < fine.meta.states.length) {
        const better = frameOf(fine, state, now - entity.animAt);
        if (better.frame) { picked = better; image = fine; }
      }
      if (!picked.frame) return null;
      const [, , w, h, ox, oy] = picked.frame;
      const size = (item.giant ??= GIANT.test(item.groups || '')) ? this.giants : 1;
      return { image, frame: picked.frame, x: ox * size, y: oy * size, w: w / image.scale * size, h: h / image.scale * size, mirror: entity.mirror };
    }
    const state = Math.min(entity.row[3] || 0, image.meta.states.length - 1);
    picked = staticFrame(image, state, entity, this.landOf(this.world)) || frameOf(image, state, now + entity.uid * 0.37);
    if (!picked.frame) return null;
    const [, , w, h, ox, oy] = picked.frame;
    return { image, frame: picked.frame, x: ox - Math.trunc(picked.box[0] / 2), y: oy - picked.box[1], w: w / image.scale, h: h / image.scale, mirror: 1 };
  }

  drawEntity(g, entity, now) {
    const place = this.placement(entity, now);
    if (!place) { this.drawPlaceholder(g, entity); return; }
    const { image, frame } = place;
    // Rebote al construir o al recibir una orden, desde la base del sprite.
    let grow = 1;
    if (entity.bornAt !== undefined) {
      const t = (now - entity.bornAt) / 0.45;
      if (t >= 1) entity.bornAt = undefined;
      else grow = 1 + Math.sin(t * Math.PI * 2.2) * (1 - t) * 0.16 - (1 - t) ** 4 * 0.6;
    }
    if (entity.fade !== undefined) g.globalAlpha = Math.max(0, entity.fade);
    if (place.mirror < 0 || grow !== 1) {
      g.save();
      g.translate(entity.sx, entity.sy);
      g.scale(place.mirror * (2 - grow), grow);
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
      g.globalAlpha = 0.16;
      if (entity.unit) { g.beginPath(); g.ellipse(entity.sx, entity.sy, 16, 8, 0, 0, Math.PI * 2); } else this.diamond(g, entity.sx, entity.sy, entity.width, entity.height);
      g.fillStyle = '#10202c';
      g.fill();
      g.globalAlpha = 1;
      return;
    }
    const size = entity.unit ? 60 : 70 * Math.max(entity.width, entity.height) ** 0.8;
    const image = item.thumb ? picture(item.thumb) : null;
    const y = entity.sy - (entity.unit ? 0 : TILE_Y * Math.min(entity.width, entity.height) * 0.6);
    if (image?.complete && image.naturalWidth) g.drawImage(image, entity.sx - size / 2, y - size, size, size);
  }

  drawNight(g, matrix) {
    g.setTransform(1, 0, 0, 1, 0, 0);
    // Multiplicar conserva el dibujo y solo lo enfría, como luz de luna.
    g.globalCompositeOperation = 'multiply';
    // La nieve se atenúa un poco: si no, deslumbra y los copos no se distinguen.
    for (const [amount, color] of [[this.snowy ? 0.75 : 0, '#bccde2'], [this.night, '#7a8fd8'], [this.sky.warm * 0.7, '#ffb27c']]) {
      if (amount < 0.01) continue;
      g.globalAlpha = amount;
      g.fillStyle = color;
      g.fillRect(0, 0, this.canvas.width, this.canvas.height);
    }
    g.setTransform(...matrix);
    g.globalCompositeOperation = 'lighter';
    if (this.lights) for (const entity of this.visible) {
      if (entity.unit || !entity.item.lit) continue;
      const size = 90 + 62 * Math.max(entity.width, entity.height);
      g.globalAlpha = this.night * (0.42 + Math.sin(this.now * 2 + entity.uid) * 0.04);
      g.drawImage(this.glow, entity.sx + TILE_X * (entity.height - entity.width) / 2 - size / 2, entity.sy - TILE_Y * entity.height - size * 0.55, size, size);
    }
    g.globalCompositeOperation = 'source-over';
    g.globalAlpha = 1;
  }

  drawStatus(g, entity, seconds) {
    entity.shownHp = entity.shownHp === undefined ? entity.hp : entity.shownHp + (entity.hp - entity.shownHp) * Math.min(1, seconds * 9);
    const hurt = entity.hp < entity.maxHp;
    if (entity.dead || entity.side === 2 || !(hurt || (entity.unit && this.selection.has(entity)))) return;
    const width = entity.unit ? 44 : 84;
    const top = entity.sy - (entity.unit ? 84 : 60 + 40 * entity.height);
    this.pill(g, entity.sx - width / 2 - 2, top - 2, width + 4, 10, 'rgba(12,20,34,.72)');
    const ratio = Math.max(0, entity.shownHp / entity.maxHp);
    if (ratio > 0.02) this.pill(g, entity.sx - width / 2, top, Math.max(6, width * ratio), 6, entity.side === 1 ? '#ff5c4d' : ratio > 0.5 ? '#46d17b' : ratio > 0.25 ? '#ffc531' : '#ff5c4d');
  }

  pill(g, x, y, w, h, color) {
    const r = h / 2;
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.fillStyle = color;
    g.fill();
  }

  // Aviso «listo para recoger» y barras de producción o entrenamiento.
  bubble(g, entity, name) {
    const y = entity.sy - 54 * entity.height - 62 + Math.sin(this.now * 3 + entity.uid) * 5;
    const image = art(name);
    g.beginPath();
    g.arc(entity.sx, y, 27, Math.PI * 0.68, Math.PI * 0.32);
    g.lineTo(entity.sx, y + 38);
    g.closePath();
    g.shadowColor = 'transparent';
    g.fillStyle = '#ffffff';
    g.strokeStyle = 'rgba(12,20,34,.22)';
    g.lineWidth = 4;
    g.stroke();
    g.fill();
    if (!image.complete || !image.naturalWidth) return;
    const scale = Math.min(38 / image.naturalWidth, 34 / image.naturalHeight);
    g.drawImage(image, entity.sx - image.naturalWidth * scale / 2, y - image.naturalHeight * scale / 2, image.naturalWidth * scale, image.naturalHeight * scale);
  }

  bar(g, entity, ratio, color) {
    const y = entity.sy - 54 * entity.height - 40;
    this.pill(g, entity.sx - 37, y - 2, 74, 14, 'rgba(12,20,34,.72)');
    this.pill(g, entity.sx - 35, y, Math.max(10, 70 * Math.max(0, Math.min(1, ratio))), 10, color);
  }

  drawGhost(g) {
    const { item, x, y, ok, orientation = 0 } = this.ghost;
    const point = toWorld(x, y);
    this.drawGrid(g, x, y, item);
    this.diamond(g, point.x, point.y, Math.max(1, item.width), Math.max(1, item.height));
    g.fillStyle = ok ? 'rgba(70,209,123,.5)' : 'rgba(255,92,77,.55)';
    g.strokeStyle = '#ffffff';
    g.lineWidth = 3;
    g.fill();
    g.stroke();
    if (this.ghostEntity?.item !== item) this.ghostEntity = new Entity([0, 0, 0, 0], item);
    Object.assign(this.ghostEntity, { x, y, sx: point.x, sy: point.y, mirror: 1 });
    this.ghostEntity.row = [item.id, x, y, orientation, 0, 0, [], {}];
    g.globalAlpha = 0.85;
    this.drawEntity(g, this.ghostEntity, this.now);
    g.globalAlpha = 1;
  }

  // Cuadrícula alrededor del edificio que se está colocando.
  drawGrid(g, x, y, item) {
    const reach = 7;
    const x0 = x - item.width - reach;
    const x1 = x + reach;
    const y0 = y - item.height - reach;
    const y1 = y + reach;
    g.beginPath();
    for (let line = x0; line <= x1; line += 1) {
      const a = toWorld(line, y0);
      const b = toWorld(line, y1);
      g.moveTo(a.x, a.y);
      g.lineTo(b.x, b.y);
    }
    for (let line = y0; line <= y1; line += 1) {
      const a = toWorld(x0, line);
      const b = toWorld(x1, line);
      g.moveTo(a.x, a.y);
      g.lineTo(b.x, b.y);
    }
    g.lineWidth = 1.5;
    g.strokeStyle = 'rgba(255,255,255,.35)';
    g.stroke();
  }

  drawBox(g) {
    const from = this.toWorld(this.box.x0, this.box.y0);
    const to = this.toWorld(this.box.x1, this.box.y1);
    g.lineWidth = 2 / this.camera.zoom;
    g.strokeStyle = '#ffffff';
    g.fillStyle = 'rgba(47,107,255,.22)';
    g.fillRect(from.x, from.y, to.x - from.x, to.y - from.y);
    g.strokeRect(from.x, from.y, to.x - from.x, to.y - from.y);
  }

  label(g, words, x, y, size = 24, color = '#ffffff') {
    const text = tr(words);
    g.font = `800 ${size}px ${FONT}`;
    g.textAlign = 'center';
    g.lineJoin = 'round';
    g.lineWidth = size / 5;
    g.strokeStyle = 'rgba(12,20,34,.85)';
    g.strokeText(text, x, y);
    g.fillStyle = color;
    g.fillText(text, x, y);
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
      if (place.image.opaque(place.frame[0] + px * place.image.scale, place.frame[1] + py * place.image.scale)) return entity;
    }
    const tile = toTile(point.x, point.y);
    return this.visible.find(entity => !entity.unit && !entity.dead && tile.x <= entity.x && tile.x > entity.x - entity.width
      && tile.y <= entity.y && tile.y > entity.y - entity.height) || null;
  }

  unitsIn(x0, y0, x1, y1) {
    const from = this.toWorld(x0, y0);
    const to = this.toWorld(x1, y1);
    return this.visible.filter(entity => entity.unit && !entity.dead && entity.sx >= from.x && entity.sx <= to.x && entity.sy - 25 >= from.y && entity.sy - 25 <= to.y);
  }

  select(entities) {
    this.selection = new Set(entities);
    this.emit('select', [...this.selection]);
  }
}
