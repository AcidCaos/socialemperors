import { describe, expect, it } from 'vitest';
import { IsoCamera } from '../engine/scene/IsoCamera';
import {
  canAfford,
  computePopulation,
  hasCollision,
  simulateLocalBattle,
} from '../game/systems/economy';
import { findPath } from '../game/systems/pathfinding';
import type { CatalogItem, VillageState } from '../game/types';

const house: CatalogItem = {
  id: 1,
  name: 'House I',
  type: 'b',
  cost: 30,
  costType: 'w',
  xp: 3,
  trains: 0,
  upgradesTo: 2,
  collect: 0,
  collectType: 'g',
  collectXp: 0,
  activation: 0,
  categoryId: 1,
  subcategoryId: 11,
  minLevel: 1,
  width: 2,
  height: 2,
  inStore: true,
  imgName: 'casa1',
  thumb: null,
  attack: 0,
  defense: 1,
  life: 180,
  velocity: 0,
  attackRange: 0,
  attackInterval: 0,
  population: 3,
  unitCapacity: 0,
  race: 'h',
  flying: false,
  groups: '',
};

const soldier: CatalogItem = {
  ...house,
  id: 512,
  name: 'Soldier',
  type: 'u',
  cost: 50,
  costType: 'f',
  width: 1,
  height: 1,
  attack: 25,
  defense: 5,
  life: 150,
  population: 0,
};

describe('IsoCamera', () => {
  it('round-trips gridToScreen and screenToGrid', () => {
    const cam = new IsoCamera();
    cam.resize(1280, 720);
    cam.focusOn(50, 50, 1.2);
    const sp = cam.gridToScreen(54, 47);
    const g = cam.screenToGrid(sp.x, sp.y);
    expect(g.gx).toBeCloseTo(54, 4);
    expect(g.gy).toBeCloseTo(47, 4);
  });
});

describe('Economy & collision systems', () => {
  const map = new Map<number, CatalogItem>([
    [1, house],
    [512, soldier],
  ]);

  const baseVillage: VillageState = {
    userId: 'u1',
    name: 'Test',
    level: 1,
    xp: 0,
    gold: 200,
    wood: 40,
    stone: 100,
    food: 100,
    cash: 10,
    expansions: 1,
    trophies: 0,
    version: 1,
    completedMissions: [],
    items: [
      { uid: 'h1', itemId: 1, x: 50, y: 50, orientation: 0, level: 1, hp: 180, lastCollect: 0 },
      { uid: 's1', itemId: 512, x: 54, y: 50, orientation: 0, level: 1, hp: 150, lastCollect: 0 },
    ],
  };

  it('checks affordability and population cap', () => {
    expect(canAfford(baseVillage, house)).toBe(true);
    expect(computePopulation(baseVillage.items, map)).toEqual({ used: 1, cap: 8 });
  });

  it('detects building collisions', () => {
    expect(hasCollision(51, 51, 2, 2, baseVillage.items, map)).toBe(true);
    expect(hasCollision(45, 45, 2, 2, baseVillage.items, map)).toBe(false);
  });

  it('simulates local battle deterministically', () => {
    const report = simulateLocalBattle(baseVillage.items, [1], map, 1);
    expect(report.rounds).toBeGreaterThanOrEqual(2);
    expect(report.loot_gold).toBeGreaterThan(0);
  });
});

describe('A* pathfinding', () => {
  it('routes around blocked tiles', () => {
    const blocked = new Set(['2,1', '2,2', '2,3']);
    const path = findPath({ x: 1, y: 2 }, { x: 4, y: 2 }, 10, blocked);
    expect(path.length).toBeGreaterThan(3);
    expect(path[path.length - 1]).toEqual({ x: 4, y: 2 });
    expect(path.some((p) => blocked.has(`${p.x},${p.y}`))).toBe(false);
  });
});
