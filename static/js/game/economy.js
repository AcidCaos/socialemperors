// Recursos, producción, población y precios. Son las mismas cuentas del servidor,
// que es quien decide: aquí solo sirven para mostrar y avisar antes de enviar.
import { RESOURCE, number } from '../core/format.js';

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

// Experiencia dentro del nivel actual: [ganada, necesaria, título].
export function levelProgress() {
  const { level, xp } = state.resources;
  const { levels } = state.config;
  const from = levels[Math.max(0, level - 1)]?.[0] ?? 0;
  const to = levels[level]?.[0] ?? xp;
  return [Math.max(0, xp - from), Math.max(1, to - from), levels[Math.max(0, level - 1)]?.[1] ?? ''];
}

// Fuerza de un grupo (ley de Lanchester): sirve para avisar antes de una derrota segura.
export const strength = list => list.reduce((sum, [item, amount]) => sum + amount * Math.sqrt(item.life * item.attack), 0);
