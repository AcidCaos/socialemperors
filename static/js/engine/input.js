// Ratón, táctil y teclado → gestos del juego: tap, double, box, drag, pinch y wheel.
import { clamp } from '../core/format.js';

const MOVES = { ArrowLeft: [-1, 0], a: [-1, 0], ArrowRight: [1, 0], d: [1, 0], ArrowUp: [0, -1], w: [0, -1], ArrowDown: [0, 1], s: [0, 1] };
const nameOf = event => (event.key.length === 1 ? event.key.toLowerCase() : event.key);

export class Input {
  constructor(engine) {
    this.engine = engine;
    this.keys = new Set();
    this.pointers = new Map();
    this.gesture = null;
    this.hoverAt = null; // Último punto del ratón; el motor lo resuelve una vez por fotograma.
    this.lastTap = null;
    const { canvas } = engine;
    const on = (name, handler, options) => canvas.addEventListener(name, event => { if (engine.world) handler(event); }, options);
    canvas.addEventListener('contextmenu', event => event.preventDefault());
    on('pointerdown', event => this.down(event));
    on('pointermove', event => this.move(event));
    on('pointerup', event => this.up(event));
    on('pointercancel', event => this.up(event));
    on('pointerleave', () => { this.hoverAt = null; engine.hover = null; });
    on('wheel', event => {
      event.preventDefault();
      const { x, y } = this.at(event);
      // Firefox mide la rueda en líneas; Chrome y Safari, en píxeles.
      const delta = event.deltaMode === 1 ? event.deltaY * 33 : event.deltaY;
      // Pellizco en el trackpad: llega como rueda con Ctrl y pasos pequeños.
      engine.camera.zoomBy(Math.exp(-clamp(delta, -140, 140) * (event.ctrlKey ? 0.01 : 0.0018)), x, y);
      engine.emit('moved');
    }, { passive: false });
    // Safari amplía la página entera con estos gestos propios si no se frenan.
    for (const name of ['gesturestart', 'gesturechange']) document.addEventListener(name, event => event.preventDefault());
    window.addEventListener('keydown', event => {
      if (!engine.world || event.target.closest?.('input, textarea, select, dialog') || event.ctrlKey || event.metaKey || event.altKey) return;
      const key = nameOf(event);
      if (MOVES[key]) {
        this.keys.add(key);
        engine.camera.halt();
        event.preventDefault();
      } else if (key === '+' || key === '-') engine.camera.zoomBy(key === '+' ? 1.25 : 0.8);
      else engine.emit('key', key, event);
    });
    window.addEventListener('keyup', event => this.keys.delete(nameOf(event)));
    window.addEventListener('blur', () => { this.keys.clear(); engine.box = null; });
  }

  at(event) {
    const bounds = this.engine.canvas.getBoundingClientRect();
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
  }

  down(event) {
    const { engine, pointers } = this;
    // Un puntero que ya no existe (pestaña en segundo plano) lanza un error aquí.
    try { engine.canvas.setPointerCapture(event.pointerId); } catch { /* se sigue sin captura */ }
    const at = this.at(event);
    pointers.set(event.pointerId, at);
    engine.camera.halt();
    if (pointers.size === 2) {
      engine.box = null;
      this.gesture = { kind: 'pinch', ...this.span() };
    } else if (pointers.size === 1) {
      this.gesture = { kind: 'press', from: at, last: at, time: event.timeStamp, lastTime: event.timeStamp, button: event.button, touch: event.pointerType !== 'mouse',
        box: !engine.ghost && event.button === 0 && (event.shiftKey || engine.boxTool) };
    }
  }

  span() {
    const [a, b] = [...this.pointers.values()];
    return { distance: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }

  move(event) {
    const { engine, pointers, gesture } = this;
    const { camera } = engine;
    const at = this.at(event);
    if (!pointers.has(event.pointerId)) { this.hoverAt = at; return; }
    pointers.set(event.pointerId, at);
    if (gesture?.kind === 'pinch') {
      if (pointers.size !== 2) return;
      const now = this.span();
      camera.pan((gesture.x - now.x) / camera.zoom, (gesture.y - now.y) / camera.zoom);
      if (gesture.distance > 0) camera.zoomTo(camera.zoom * now.distance / gesture.distance, now.x, now.y);
      Object.assign(gesture, now);
      engine.emit('moved');
      return;
    }
    if (!gesture || gesture.kind === 'done') return;
    if (gesture.kind === 'press' && Math.hypot(at.x - gesture.from.x, at.y - gesture.from.y) > (gesture.touch ? 10 : 5)) gesture.kind = gesture.box ? 'box' : 'drag';
    if (gesture.kind === 'box') engine.box = { x0: gesture.from.x, y0: gesture.from.y, x1: at.x, y1: at.y };
    if (gesture.kind === 'drag') {
      const dx = (gesture.last.x - at.x) / camera.zoom;
      const dy = (gesture.last.y - at.y) / camera.zoom;
      camera.pan(dx, dy);
      const seconds = Math.max(8, event.timeStamp - gesture.lastTime) / 1000;
      const old = gesture.speed || { x: 0, y: 0 };
      gesture.speed = { x: old.x * 0.4 + dx / seconds * 0.6, y: old.y * 0.4 + dy / seconds * 0.6 };
      gesture.lastTime = event.timeStamp;
      engine.canvas.style.cursor = 'grabbing';
      engine.emit('moved');
    }
    gesture.last = at;
  }

  up(event) {
    const { engine, pointers, gesture } = this;
    if (!pointers.delete(event.pointerId)) return;
    engine.canvas.style.cursor = '';
    if (pointers.size) { if (gesture?.kind === 'pinch') this.gesture = { kind: 'done' }; return; }
    this.gesture = null;
    if (!gesture || event.type === 'pointercancel') { engine.box = null; return; }
    const at = this.at(event);
    if (gesture.kind === 'press') {
      const { lastTap } = this;
      const double = lastTap && event.timeStamp - lastTap.time < 320 && Math.hypot(at.x - lastTap.x, at.y - lastTap.y) < 24;
      this.lastTap = double ? null : { ...at, time: event.timeStamp };
      const tap = { ...at, button: gesture.button, shift: event.shiftKey, touch: gesture.touch, tile: engine.tileAt(at.x, at.y) };
      if (double && !engine.ghost && engine.emit('double', tap)) return;
      engine.emit('tap', tap);
    } else if (gesture.kind === 'drag' && gesture.speed && event.timeStamp - gesture.lastTime < 70) {
      const top = 2600 / engine.camera.zoom;
      engine.camera.speed = { x: clamp(gesture.speed.x, -top, top), y: clamp(gesture.speed.y, -top, top) };
    } else if (gesture.kind === 'box' && engine.box) {
      const { x0, y0, x1, y1 } = engine.box;
      engine.box = null;
      engine.emit('box', engine.unitsIn(Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)));
    }
  }

  // Desplazamiento con teclado mientras se mantiene la tecla.
  update(seconds) {
    if (!this.keys.size) return;
    const { camera } = this.engine;
    const step = 900 * seconds / camera.zoom;
    for (const key of this.keys) camera.pan(MOVES[key][0] * step, MOVES[key][1] * step);
  }
}
