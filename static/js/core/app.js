// Estado compartido y gestor de escenas. Cada escena expone enter(params), leave()
// y update(segundos, ahora); el gestor cubre el cambio con un velo animado.
import { progress } from '../engine/assets.js';
import { $ } from '../ui/dom.js';

export const app = { engine: null, shop: null, catalog: new Map(), items: [], save: null, session: null, scene: null, home: null, site: {} };

const scenes = {};
export const register = (name, scene) => { scenes[name] = scene; scene.name = name; };
const wait = time => new Promise(resolve => setTimeout(resolve, time));

export function veil(text, ratio = 0) {
  document.body.dataset.view = 'loading';
  $('loading-text').textContent = text;
  $('loading-bar').style.transform = `scaleX(${ratio})`;
  $('loading-retry').hidden = true;
}

// Espera a lo que se ve en pantalla, sin bloquear si algo tarda demasiado.
async function settled(text, limit) {
  const until = performance.now() + limit;
  await wait(120);
  for (;;) {
    const [done, total] = progress();
    veil(text, total ? done / total : 1);
    if (done >= total || performance.now() > until) return;
    await wait(80);
  }
}

export async function go(name, params = {}, { text = 'Preparando el mapa…', limit = 8000 } = {}) {
  veil(text, 0.05);
  await wait(app.scene ? 260 : 0); // Lo que tarda el velo en cubrir la escena anterior.
  app.scene?.leave?.();
  const scene = scenes[name];
  try {
    await scene.enter(params);
  } catch (error) {
    if (!app.scene?.map) throw error; // El acceso muestra sus propios errores.
    if (error.status === 401) await go('auth', { message: 'Tu sesión terminó. Vuelve a entrar.' });
    else failed(error);
    return;
  }
  app.scene = scene;
  document.body.dataset.mode = name;
  if (scene.map) await settled(text, limit);
  document.body.dataset.view = scene.map ? 'game' : name;
  scene.ready?.(params);
}

export function failed(error) {
  document.body.dataset.view = 'loading';
  $('loading-text').textContent = error.message || 'No se pudo cargar el juego.';
  $('loading-retry').hidden = false;
}
