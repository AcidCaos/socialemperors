import type { CatalogItem, ResourceCode, VillageEntity, VillageState } from '../types';

export const MAP_SIZE = 100;
export const PROTECTED_TOWN_HALL_IDS = new Set([26, 27, 28, 29, 30]);

export function resourceField(code: ResourceCode): keyof Pick<VillageState, 'gold' | 'wood' | 'stone' | 'food' | 'cash'> {
  switch (code) {
    case 'w':
      return 'wood';
    case 's':
      return 'stone';
    case 'f':
      return 'food';
    case 'c':
      return 'cash';
    default:
      return 'gold';
  }
}

export function resourceLabel(code: ResourceCode, locale: 'es' | 'en' = 'es'): string {
  const labels: Record<ResourceCode, [string, string]> = {
    g: ['Oro', 'Gold'],
    w: ['Madera', 'Wood'],
    s: ['Piedra', 'Stone'],
    f: ['Comida', 'Food'],
    c: ['Cash', 'Cash'],
  };
  return labels[code][locale === 'es' ? 0 : 1];
}

export function canAfford(state: VillageState, item: CatalogItem): boolean {
  const field = resourceField(item.costType);
  return state[field] >= item.cost;
}

export function computePopulation(
  items: VillageEntity[],
  catalogMap: Map<number, CatalogItem>,
): { used: number; cap: number } {
  let used = 0;
  let cap = 5;
  for (const ent of items) {
    const meta = catalogMap.get(ent.itemId);
    if (!meta) continue;
    if (meta.type === 'u') used += 1;
    else cap += Math.max(0, meta.population);
  }
  return { used, cap };
}

export function getExpansionBounds(expansions: number): { min: number; max: number } {
  const half = Math.min(48, 12 + Math.max(1, expansions) * 5);
  return { min: 50 - half, max: 50 + half };
}

export function hasCollision(
  x: number,
  y: number,
  width: number,
  height: number,
  items: VillageEntity[],
  catalogMap: Map<number, CatalogItem>,
  ignoreUid?: string,
): boolean {
  if (x < 0 || y < 0 || x + width > MAP_SIZE || y + height > MAP_SIZE) return true;
  for (const ent of items) {
    if (ignoreUid && ent.uid === ignoreUid) continue;
    const meta = catalogMap.get(ent.itemId);
    if (meta?.type === 'u') continue; // Units can overlap placement checks lightly
    const ew = Math.max(1, meta?.width ?? 1);
    const eh = Math.max(1, meta?.height ?? 1);
    const overlap = x < ent.x + ew && x + width > ent.x && y < ent.y + eh && y + height > ent.y;
    if (overlap) return true;
  }
  return false;
}

export function isCollectReady(ent: VillageEntity, meta: CatalogItem | undefined, nowSec: number): boolean {
  if (!meta || meta.type !== 'b') return false;
  const yields = meta.collect > 0 || meta.id === 19 || meta.groups.includes('resource');
  if (!yields) return false;
  const cooldown = Math.max(12, Math.min(60, meta.activation > 0 ? meta.activation * 4 : 20));
  return nowSec - ent.lastCollect >= cooldown;
}

export function simulateLocalBattle(
  playerItems: VillageEntity[],
  enemyItemIds: number[],
  catalogMap: Map<number, CatalogItem>,
  enemyLevel: number,
): {
  victory: boolean;
  attacker_power: number;
  defender_power: number;
  rounds: number;
  loot_gold: number;
  loot_xp: number;
  trophy_delta: number;
} {
  let atk = 20;
  let hp = 80;
  for (const ent of playerItems) {
    const m = catalogMap.get(ent.itemId);
    if (!m || m.type !== 'u') continue;
    const mult = 1 + (ent.level - 1) * 0.12;
    atk += Math.round(m.attack * mult);
    hp += Math.round(m.life * 0.15 * mult);
  }
  let def = 30;
  for (const id of enemyItemIds) {
    const m = catalogMap.get(id);
    if (!m) continue;
    const mult = 1 + (enemyLevel - 1) * 0.08;
    def += Math.round((m.attack * 0.6 + m.defense + m.life * 0.08) * mult);
  }
  const effAtk = Math.round(atk * 1.15 + hp * 0.25);
  const effDef = Math.round(def * 0.65);
  const victory = effAtk >= effDef;
  const rounds = Math.max(2, Math.min(10, Math.floor(Math.abs(effAtk - effDef) / 30) + 3));
  const ratio = effAtk / Math.max(1, effAtk + effDef);
  return {
    victory,
    attacker_power: effAtk,
    defender_power: effDef,
    rounds,
    loot_gold: Math.round((victory ? 260 : 75) + enemyLevel * 45 * ratio),
    loot_xp: Math.round((victory ? 75 : 25) + rounds * 10),
    trophy_delta: victory ? 15 : -6,
  };
}
