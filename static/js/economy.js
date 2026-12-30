// Recursos, producción, población y precios. Son las mismas cuentas del servidor,
// que es quien decide: aquí solo sirven para mostrar y avisar antes de enviar.
import { $, RESOURCE, number, short } from './ui.js';
import { sprite } from './animator.js';

export const state = { resources: {}, config: null, market: {}, offset: 0 };
export const now = () => Date.now() / 1000 + state.offset;

export function syncClock(timestamp) {
  const offset = timestamp - Date.now() / 1000;
  // El servidor redondea a segundos: solo se corrige si la diferencia es real.
  if (Math.abs(offset - state.offset) > 1.2) state.offset = offset;
}

const has = (kind, amount) => state.resources[RESOURCE[kind].key] >= amount;
export const affordable = prices => prices.every(([kind, amount]) => has(kind, amount));
export const enough = has;
export function missing(prices) {
  const [kind, amount] = prices.find(([one, cost]) => !has(one, cost)) || [];
  return kind ? `Te faltan ${number(amount - state.resources[RESOURCE[kind].key])} de ${RESOURCE[kind].name}.` : '';
}

export function unitCost(world, unit) {
  const owned = functional => world.entities.some(entity => !entity.unit && entity.item.subcat_functional === functional);
  let cost = unit.cost;
  const kind = unit.subcat_functional;
  if ((kind >= 78 && kind <= 80 && owned(131)) || (kind === 81 && owned(134))) cost = Math.floor(cost * 0.9);
  const prices = [[unit.cost_type, cost]];
  if (unit.cost_type === 'g' && kind !== 71) prices.push(['f', cost * 2]);
  return prices;
}

const PRODUCES = new Set(['g', 'w', 's', 'f', 'c']);
export const isNode = entity => [state.config.trees, state.config.stones, state.config.golds].some(ids => ids.includes(entity.id));
export const isRegrowing = entity => entity.id === 80 || entity.id === 81;
export const produces = entity => !entity.unit && !isNode(entity) && entity.item.collect > 0 && PRODUCES.has(entity.item.collect_type);

// 0…1 de la cosecha en curso, o null si el edificio no está produciendo.
export function progress(entity) {
  if (!produces(entity)) return null;
  if (entity.item.unit_capacity > 0 && !entity.row[6].length) return null;
  const total = Math.max(1, Math.floor(entity.item.activation));
  return Math.min(1, (now() - entity.row[4]) / total);
}
export const ready = entity => progress(entity) === 1;
export const timeLeft = entity => Math.floor(entity.item.activation) - (now() - entity.row[4]);

export function yieldOf(entity) {
  const base = entity.item.collect;
  const workers = Math.max(1, entity.row[6].length);
  const { level } = state.resources;
  let amount = Math.floor(base + (workers - 1) * base * 0.2);
  if (entity.item.collect_type === 'g') amount *= level <= 10 ? 1 : level <= 15 ? 2 : level <= 20 ? 3 : level <= 25 ? 4 : 5;
  return amount;
}

export const freePopulation = () => state.resources.populationMax - state.resources.population;

export function setResources(resources) {
  const before = state.resources;
  state.resources = resources;
  for (const key of ['coins', 'wood', 'stone', 'food', 'cash']) {
    const node = $(`res-${key}`);
    node.textContent = short(resources[key]);
    node.parentElement.title = `${node.previousElementSibling.alt}: ${number(resources[key])}`;
    if (before[key] !== undefined && before[key] !== resources[key]) {
      node.classList.remove('up', 'down');
      void node.offsetWidth;
      node.classList.add(resources[key] > before[key] ? 'up' : 'down');
    }
  }
  const population = $('res-population');
  population.textContent = `${resources.population}/${resources.populationMax}`;
  population.classList.toggle('full', resources.population >= resources.populationMax);
  $('level-number').textContent = resources.level;
  const { levels } = state.config;
  const from = levels[Math.max(0, resources.level - 1)]?.[0] ?? 0;
  const to = levels[resources.level]?.[0] ?? resources.xp;
  $('xp-bar').style.width = `${Math.max(0, Math.min(100, (resources.xp - from) / Math.max(1, to - from) * 100))}%`;
  $('xp-text').textContent = `${short(resources.xp)} / ${short(to)}`;
  $('level').title = `Nivel ${resources.level}: ${levels[Math.max(0, resources.level - 1)]?.[1] ?? ''}`;
}

const icons = {};
export function uiImage(name) {
  icons[name] ??= Object.assign(new Image(), { src: `/assets/html5/ui/${name}.webp` });
  return icons[name];
}

// Globo de «listo para recoger» y barras de producción o entrenamiento.
export function drawBubble(g, entity, time) {
  const top = entity.sy - 54 * entity.height - 66 - (sprite(entity.item.sprite || '').ready ? 0 : 10);
  const image = uiImage(RESOURCE[entity.item.collect_type].icon);
  const y = top + Math.sin(time * 3 + entity.uid) * 5;
  g.beginPath();
  g.arc(entity.sx, y, 26, 0, Math.PI * 2);
  g.moveTo(entity.sx - 9, y + 23);
  g.lineTo(entity.sx, y + 38);
  g.lineTo(entity.sx + 9, y + 23);
  g.fillStyle = '#fff6d2';
  g.strokeStyle = '#3d2212';
  g.lineWidth = 3;
  g.stroke();
  g.fill();
  if (image.complete && image.naturalWidth) {
    const scale = Math.min(34 / image.naturalWidth, 34 / image.naturalHeight);
    g.drawImage(image, entity.sx - image.naturalWidth * scale / 2, y - image.naturalHeight * scale / 2, image.naturalWidth * scale, image.naturalHeight * scale);
  }
}

export function drawBar(g, entity, ratio, color) {
  const y = entity.sy - 54 * entity.height - 40;
  g.fillStyle = '#3d2212';
  g.fillRect(entity.sx - 34, y, 68, 12);
  g.fillStyle = '#7d5a38';
  g.fillRect(entity.sx - 32, y + 2, 64, 8);
  g.fillStyle = color;
  g.fillRect(entity.sx - 32, y + 2, 64 * Math.max(0, Math.min(1, ratio)), 8);
}
