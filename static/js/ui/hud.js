// Barra superior, objetivo y minimapa.
import { app } from '../core/app.js';
import { number, short } from '../core/format.js';
import { calm } from '../core/settings.js';
import { LAND } from '../engine/engine.js';
import { BIG } from '../engine/world.js';
import { levelProgress, state } from '../game/economy.js';
import { $, h, icon, price } from './dom.js';

const shown = {};
const running = {};

// La cifra sube o baja contando, en vez de saltar.
function count(key, goal) {
  const node = $(`res-${key}`);
  cancelAnimationFrame(running[key]);
  const from = shown[key];
  if (from === undefined || from === goal || calm.matches) { shown[key] = goal; node.textContent = short(goal); return; }
  node.parentElement.classList.remove('up', 'down');
  void node.offsetWidth; // Reinicia la animación CSS.
  node.parentElement.classList.add(goal > from ? 'up' : 'down');
  const started = performance.now();
  const step = now => {
    const t = Math.min(1, (now - started) / 450);
    shown[key] = t === 1 ? goal : Math.round(from + (goal - from) * (1 - (1 - t) ** 3));
    node.textContent = short(shown[key]);
    if (t < 1) running[key] = requestAnimationFrame(step);
  };
  running[key] = requestAnimationFrame(step);
}

export function resetHud() { for (const key of Object.keys(shown)) delete shown[key]; }

export function updateHud() {
  const { resources } = state;
  for (const key of ['coins', 'wood', 'stone', 'food', 'cash']) {
    count(key, resources[key]);
    $(`res-${key}`).parentElement.title = `${$(`res-${key}`).parentElement.dataset.name}: ${number(resources[key])}`;
  }
  $('res-population').textContent = `${resources.population}/${resources.populationMax}`;
  $('res-population').parentElement.classList.toggle('full', resources.population >= resources.populationMax);
  const [gained, needed, title] = levelProgress();
  const ratio = Math.min(1, gained / needed);
  $('level-number').textContent = resources.level;
  $('level').style.setProperty('--xp', ratio.toFixed(3));
  $('level').title = `Nivel ${resources.level}${title ? ` · ${title}` : ''}`;
  $('xp-text').textContent = `${short(gained)} / ${short(needed)} XP`;
}

export function updateObjective(objective, claim) {
  const box = $('objective');
  box.hidden = !objective;
  if (!objective) return;
  const done = objective.progress >= objective.goal;
  box.classList.toggle('done', done);
  box.replaceChildren(...[
    h('div', { class: 'quest-top' }, h('small', {}, `Objetivo ${objective.step} de ${objective.total}`), objective.goal > 1 ? h('small', {}, `${objective.progress}/${objective.goal}`) : null),
    h('strong', {}, objective.title),
    objective.goal > 1 && !done ? h('div', { class: 'meter' }, h('i', { style: `transform:scaleX(${objective.progress / objective.goal})` })) : null,
    done ? h('button', { class: 'btn gold', id: 'claim', onclick: event => { event.currentTarget.disabled = true; claim(objective); } }, 'Cobrar', price('g', objective.reward))
      : h('span', { class: 'hint' }, objective.hint)].filter(Boolean));
}

export function sceneBar(...children) {
  const box = $('scene');
  box.hidden = !children.length;
  box.replaceChildren(...children.filter(Boolean));
}
export const stat = (name, text, id) => h('span', { class: 'stat', id }, icon(name), text);

// ---------------------------------------------------------------- minimapa

const SEA = 5;
let ground = null; // El suelo solo se redibuja al cambiar de mapa o comprar terreno.

function paintGround(world, canvas, at) {
  const skin = app.engine.landOf(world);
  const key = `${world.expansions?.size}:${skin}`;
  if (ground?.world === world && ground.key === key) return ground.canvas;
  const layer = document.createElement('canvas');
  layer.width = canvas.width;
  layer.height = canvas.height;
  const g = layer.getContext('2d');
  for (let land = 1; land <= world.columns ** 2; land += 1) {
    const column = (land - 1) % world.columns * BIG;
    const row = Math.floor((land - 1) / world.columns) * BIG;
    g.fillStyle = world.tiles?.[land - 1] === SEA ? '#2c84b0' : !world.expansions || world.expansions.has(land) ? (LAND[skin] || LAND[0])[1] : skin === 2 ? '#93aab8' : '#4a7a33';
    g.beginPath();
    g.moveTo(...at(column, row));
    g.lineTo(...at(column + BIG, row));
    g.lineTo(...at(column + BIG, row + BIG));
    g.lineTo(...at(column, row + BIG));
    g.fill();
  }
  ground = { world, key, canvas: layer };
  return layer;
}

export function drawMinimap() {
  const canvas = $('minimap');
  const { engine } = app;
  const { world, camera } = engine;
  if (!world || !canvas.offsetParent) return;
  const g = canvas.getContext('2d');
  const scale = canvas.width / (world.size * 2);
  const at = (x, y) => [canvas.width / 2 + (x - y) * scale, (x + y) * scale / 2];
  g.clearRect(0, 0, canvas.width, canvas.height);
  g.drawImage(paintGround(world, canvas, at), 0, 0);
  for (const entity of world.entities) {
    if (entity.dead) continue;
    const [x, y] = at(entity.x, entity.y);
    g.fillStyle = entity.side === 1 ? '#ff4d3d' : entity.unit ? '#ffffff' : entity.side === 2 || entity.item.category_id === 4 ? '#3f7a2c' : '#ffd34d';
    const size = entity.unit || entity.width < 2 ? 3 : 6;
    g.fillRect(x - size / 2, y - size / 2, size, size);
  }
  const width = engine.width / camera.zoom / 54 * scale;
  const height = engine.height / camera.zoom / 27 * scale / 2;
  g.strokeStyle = '#ffffff';
  g.lineWidth = 2;
  g.strokeRect(canvas.width / 2 + camera.x / 54 * scale - width / 2, camera.y / 27 * scale / 2 - height / 2, width, height);
}

export function setupMinimap() {
  const canvas = $('minimap');
  const jump = event => {
    const bounds = canvas.getBoundingClientRect();
    const { camera, world } = app.engine;
    if (!world) return;
    const scale = bounds.width / (world.size * 2);
    camera.halt();
    camera.x = (event.clientX - bounds.left - bounds.width / 2) / scale * 54;
    camera.y = (event.clientY - bounds.top) / scale * 2 * 27;
    camera.clamp();
    app.engine.emit('moved');
    drawMinimap();
  };
  canvas.addEventListener('pointerdown', event => { canvas.setPointerCapture(event.pointerId); jump(event); });
  canvas.addEventListener('pointermove', event => { if (event.buttons) jump(event); });
}
