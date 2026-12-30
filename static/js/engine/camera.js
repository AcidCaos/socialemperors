// Cámara: zoom suave hacia el puntero, inercia y vuelos. Sin DOM.
import { TILE_X, TILE_Y, toWorld } from './world.js';
import { clamp } from '../core/format.js';

export class Camera {
  constructor() {
    Object.assign(this, { x: 0, y: 0, zoom: 0.8, width: 1, height: 1, size: 100, speed: null, zooming: null, flight: null });
  }

  get minZoom() { return clamp(this.width / 4200, 0.22, 0.4); }
  toWorld(sx, sy) { return { x: (sx - this.width / 2) / this.zoom + this.x, y: (sy - this.height / 2) / this.zoom + this.y }; }
  toScreen(wx, wy) { return { x: (wx - this.x) * this.zoom + this.width / 2, y: (wy - this.y) * this.zoom + this.height / 2 }; }

  clamp() {
    this.x = clamp(this.x, -this.size * TILE_X, this.size * TILE_X);
    this.y = clamp(this.y, 0, this.size * TILE_Y * 2);
  }

  halt() { this.speed = null; this.flight = null; this.zooming = null; }

  center(tx, ty) {
    const point = toWorld(tx, ty);
    this.halt();
    this.x = point.x;
    this.y = point.y - TILE_Y;
    this.clamp();
  }

  // Vuelo con aceleración y frenado hasta una casilla.
  fly(tx, ty, zoom = this.zoom, seconds = 0.7) {
    const point = toWorld(tx, ty);
    this.halt();
    this.flight = { x0: this.x, y0: this.y, z0: this.zoom, x1: point.x, y1: point.y - TILE_Y, z1: zoom, t: 0, seconds };
  }

  pan(dx, dy) {
    this.x += dx;
    this.y += dy;
    this.clamp();
  }

  // Mantiene fijo bajo el puntero el mismo punto del mundo.
  zoomTo(zoom, sx = this.width / 2, sy = this.height / 2) {
    const before = this.toWorld(sx, sy);
    this.zoom = clamp(zoom, this.minZoom, 1.6);
    const after = this.toWorld(sx, sy);
    this.pan(before.x - after.x, before.y - after.y);
  }

  zoomBy(factor, sx = this.width / 2, sy = this.height / 2) {
    const goal = clamp((this.zooming?.goal ?? this.zoom) * factor, this.minZoom, 1.6);
    this.flight = null;
    this.zooming = { goal, sx, sy };
  }

  update(seconds) {
    if (this.flight) {
      const { flight: f } = this;
      f.t = Math.min(1, f.t + seconds / f.seconds);
      const k = f.t < 0.5 ? 4 * f.t ** 3 : 1 - (-2 * f.t + 2) ** 3 / 2;
      this.x = f.x0 + (f.x1 - f.x0) * k;
      this.y = f.y0 + (f.y1 - f.y0) * k;
      this.zoom = f.z0 + (f.z1 - f.z0) * k;
      this.clamp();
      if (f.t === 1) this.flight = null;
      return;
    }
    if (this.zooming) {
      const { goal, sx, sy } = this.zooming;
      const next = this.zoom + (goal - this.zoom) * (1 - Math.exp(-16 * seconds));
      const done = Math.abs(goal - next) < 0.002;
      this.zoomTo(done ? goal : next, sx, sy);
      if (done) this.zooming = null;
    }
    if (this.speed) {
      this.pan(this.speed.x * seconds, this.speed.y * seconds);
      const drag = Math.exp(-5 * seconds);
      this.speed.x *= drag;
      this.speed.y *= drag;
      if (Math.hypot(this.speed.x, this.speed.y) < 20) this.speed = null;
    }
  }
}
