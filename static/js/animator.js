// Carga de atlas (WebP + JSON) y elección del fotograma de cada sprite.

export const ANIM = { IDLE: 0, WALK: 1, ATTACK: 2, DIE: 3, HARVEST: 4, REPAIR: 5 };
const MAX_LOADED = 110;

class Sprite {
  constructor(url) {
    this.url = url;
    this.ready = false;
    this.failed = false;
    this.used = 0;
  }

  async load() {
    try {
      const [meta, image] = await Promise.all([
        fetch(`${this.url}.json`).then(response => (response.ok ? response.json() : Promise.reject(response.status))),
        fetch(`${this.url}.webp`).then(response => (response.ok ? response.blob() : Promise.reject(response.status)))
          .then(blob => createImageBitmap(blob)),
      ]);
      this.meta = meta;
      this.image = image;
      this.scale = meta.scale || 1;
      this.ready = true;
    } catch {
      this.failed = true;
    }
    return this;
  }
}

const sprites = new Map();
let clock = 0;
let loading = 0;
const waiting = [];

function pump() {
  // Pocas descargas a la vez: lo que se ve en pantalla llega antes.
  while (loading < 8 && waiting.length) {
    const sprite = waiting.shift();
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

// Libera los atlas que llevan tiempo sin dibujarse (visitas, batallas pasadas).
export function tick(now) {
  clock = now;
  if (sprites.size <= MAX_LOADED) return;
  for (const [url, entry] of sprites) {
    if (entry.ready && now - entry.used > 45) {
      entry.image.close();
      sprites.delete(url);
      if (sprites.size <= MAX_LOADED) break;
    }
  }
}

export const progress = () => {
  let done = 0;
  for (const entry of sprites.values()) done += entry.ready || entry.failed;
  return [done, sprites.size];
};

const thumbs = new Map();
export function thumb(url) {
  let image = thumbs.get(url);
  if (!image) {
    image = new Image();
    image.src = url;
    thumbs.set(url, image);
  }
  return image;
}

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
