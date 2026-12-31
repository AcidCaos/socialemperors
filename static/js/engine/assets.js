// Recursos: carga, caché con presupuesto de memoria y elección del fotograma.

import { asset } from '../net/site.js';

export const ANIM = { IDLE: 0, WALK: 1, ATTACK: 2, DIE: 3, HARVEST: 4, REPAIR: 5 };
const MEGA = 1048576;
// Píxeles descomprimidos (4 bytes cada uno). Safari en iPhone cierra la pestaña si se abusa.
const BUDGET = (globalThis.matchMedia?.('(pointer: coarse)').matches ? 45 : 100) * MEGA;
// Aparte, la versión en alta definición de los personajes que se ven de cerca.
const DETAIL_BUDGET = (globalThis.matchMedia?.('(pointer: coarse)').matches ? 14 : 60) * MEGA;
const MASK = 4; // La máscara de clics guarda un punto de cada 4x4.
const pause = time => new Promise(resolve => setTimeout(resolve, time));

class Sprite {
  constructor(url) {
    this.url = url;
    this.ready = false;
    this.failed = false;
    this.used = 0;
  }

  async load() {
    const [path, version] = this.url.split('?');
    const file = kind => `${asset(path)}.${kind}${version ? `?${version}` : ''}`;
    for (let attempt = 0; attempt < 3 && !this.ready; attempt += 1) {
      if (attempt) await pause(600 * attempt);
      try {
        const [meta, image] = await Promise.all([
          fetch(file('json')).then(response => (response.ok ? response.json() : Promise.reject(response))),
          fetch(file('webp')).then(response => (response.ok ? response.blob() : Promise.reject(response)))
            .then(blob => createImageBitmap(blob)),
        ]);
        this.meta = meta;
        this.image = image;
        this.scale = meta.scale || 1;
        this.pixels = image.width * image.height;
        if (this.detail) detailed += this.pixels - DETAIL_GUESS; else used += this.pixels;
        this.ready = true;
      } catch (error) {
        if (error?.status === 404) break;
      }
    }
    this.failed = !this.ready;
    if (this.failed && this.detail) detailed -= DETAIL_GUESS;
    return this;
  }

  // ¿Hay dibujo en ese punto del atlas? La máscara se calcula una vez, no en cada clic.
  opaque(x, y) {
    if (!this.mask) {
      const width = Math.ceil(this.image.width / MASK);
      const height = Math.ceil(this.image.height / MASK);
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const g = canvas.getContext('2d', { willReadFrequently: true });
      g.drawImage(this.image, 0, 0, width, height);
      const { data } = g.getImageData(0, 0, width, height);
      this.mask = new Uint8Array(width * height);
      this.maskWidth = width;
      for (let index = 0; index < this.mask.length; index += 1) this.mask[index] = data[index * 4 + 3];
      canvas.width = 0;
    }
    return this.mask[Math.floor(y / MASK) * this.maskWidth + Math.floor(x / MASK)] > 60;
  }
}

const sprites = new Map();
let used = 0;
let detailed = 0;
// Lo que se reserva por cada atlas de detalle hasta conocer su tamaño.
const DETAIL_GUESS = 1.8 * MEGA;
let clock = 0;
let sweep = 0;
let loading = 0;
const waiting = [];
const extras = [];

function pump() {
  // Pocas descargas a la vez: lo que se ve en pantalla llega antes.
  while (loading < 8 && (waiting.length || extras.length)) {
    const sprite = waiting.shift() || extras.shift();
    loading += 1;
    sprite.promise = sprite.load().finally(() => { loading -= 1; sprite.resolve(sprite); pump(); });
  }
}

export function sprite(url) {
  let entry = sprites.get(url);
  if (!entry) {
    entry = new Sprite(url);
    entry.done = new Promise(resolve => { entry.resolve = resolve; });
    sprites.set(url, entry);
    waiting.push(entry);
    pump();
  }
  entry.used = clock;
  return entry;
}

// Versión en alta definición, o null mientras no esté lista o no quepa en memoria.
export function detail(url) {
  let entry = sprites.get(url);
  if (!entry) {
    if (detailed + DETAIL_GUESS > DETAIL_BUDGET) return null;
    entry = new Sprite(url);
    entry.detail = true;
    entry.resolve = () => {};
    detailed += DETAIL_GUESS;
    sprites.set(url, entry);
    extras.push(entry);
    pump();
  }
  entry.used = clock;
  return entry.ready ? entry : null;
}

// Al pasarse del presupuesto suelta los atlas que llevan más tiempo sin dibujarse.
export function tick(now) {
  clock = now;
  const full = detailed + DETAIL_GUESS > DETAIL_BUDGET;
  if ((used <= BUDGET && !full) || now - sweep < 1) return;
  sweep = now;
  const old = [...sprites.values()].filter(entry => entry.ready && now - entry.used > 6).sort((a, b) => a.used - b.used);
  for (const entry of old) {
    if (entry.detail ? detailed <= DETAIL_BUDGET * 0.7 : used <= BUDGET * 0.85) continue;
    if (entry.detail) detailed -= entry.pixels; else used -= entry.pixels;
    entry.image.close();
    sprites.delete(entry.url);
  }
}

export const memory = () => ({ sprites: sprites.size, megabytes: Math.round((used + detailed) * 4 / MEGA) });

export const progress = () => {
  let done = 0;
  let total = 0;
  for (const entry of sprites.values()) {
    if (entry.detail) continue; // El detalle llega después: no retrasa la entrada.
    total += 1;
    done += entry.ready || entry.failed;
  }
  return [done, total];
};

const pictures = new Map();
export function picture(url) {
  let image = pictures.get(url);
  if (!image) {
    image = new Image();
    image.src = asset(url);
    pictures.set(url, image);
  }
  return image;
}
export const art = name => picture(`/assets/html5/ui/${name}.webp`);

export function frameOf(entry, stateIndex, seconds, loop = true) {
  const { states, frames, fps } = entry.meta;
  const state = states[stateIndex] || states[0];
  const count = state.f.length;
  let index = count > 1 ? Math.floor(seconds * fps / (state.s || 1)) : 0;
  index = loop ? index % count : Math.min(index, count - 1);
  const frame = state.f[index];
  return { box: state.b, frame: frame < 0 ? null : frames[frame] };
}

export function duration(entry, stateIndex) {
  const state = entry.meta.states[stateIndex] || entry.meta.states[0];
  return state.f.length * (state.s || 1) / entry.meta.fps;
}

// Dirección original (1 arriba … 5 abajo, 6–8 espejo) a partir del avance en pantalla.
export function facing(dx, dy) {
  const sector = Math.round(Math.atan2(dy, dx) / (Math.PI / 4));
  return [[3, 1], [4, 1], [5, 1], [4, -1], [3, -1], [2, -1], [1, 1], [2, 1]][(sector + 8) % 8];
}

export function unitState(entry, animation, direction) {
  const index = animation * 5 + direction - 1;
  // Algunas unidades no traen cosecha o reparación: usan ataque o reposo.
  if (index < entry.meta.states.length) return index;
  const attack = ANIM.ATTACK * 5 + direction - 1;
  return animation > ANIM.DIE && attack < entry.meta.states.length ? attack : Math.min(direction - 1, entry.meta.states.length - 1);
}
