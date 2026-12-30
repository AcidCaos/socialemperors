export type ResourceCode = 'g' | 'w' | 's' | 'f' | 'c';

export interface CatalogItem {
  id: number;
  name: string;
  type: 'b' | 'u';
  cost: number;
  costType: ResourceCode;
  xp: number;
  trains: number;
  upgradesTo: number;
  collect: number;
  collectType: ResourceCode;
  collectXp: number;
  activation: number;
  categoryId: number;
  subcategoryId: number;
  minLevel: number;
  width: number;
  height: number;
  inStore: boolean;
  imgName: string;
  thumb: string | null;
  attack: number;
  defense: number;
  life: number;
  velocity: number;
  attackRange: number;
  attackInterval: number;
  population: number;
  unitCapacity: number;
  race: string;
  flying: boolean;
  groups: string;
}

export interface CatalogCategory {
  id: number;
  name: string;
  subs: { id: number; name: string }[];
}

export interface MissionDef {
  id: number;
  title: string;
  description: string;
  hint: string;
  reward: number;
}

export interface MagicDef {
  id: number;
  name: string;
  description: string;
  mana: number;
  level: number;
  gold: number;
  cash: number;
  imgName: string;
  target: number;
}

export interface LevelDef {
  level: number;
  xpRequired: number;
  rewardGold: number;
  rewardCash: number;
}

export interface GameCatalog {
  version: string;
  stats: Record<string, number>;
  categories: CatalogCategory[];
  items: CatalogItem[];
  levels: LevelDef[];
  missions: MissionDef[];
  magics: MagicDef[];
  musicTracks: string[];
}

export interface VillageEntity {
  uid: string;
  itemId: number;
  x: number;
  y: number;
  orientation: number;
  level: number;
  hp: number;
  lastCollect: number;
  // Client-side animation state
  animOffset?: number;
  lunge?: number;
  targetX?: number;
  targetY?: number;
}

export interface VillageState {
  userId: string;
  name: string;
  level: number;
  xp: number;
  gold: number;
  wood: number;
  stone: number;
  food: number;
  cash: number;
  expansions: number;
  trophies: number;
  version: number;
  items: VillageEntity[];
  completedMissions: number[];
}

export interface QuestVillage {
  id: string;
  name: string;
  level: number;
  itemCount: number;
  items: unknown[];
}

export interface BattleReport {
  victory: boolean;
  attacker_power: number;
  defender_power: number;
  rounds: number;
  loot_gold: number;
  loot_xp: number;
  trophy_delta: number;
}

export interface ChatEntry {
  channel: string;
  sender: string;
  body: string;
  createdAt: string;
}

export interface UserProfile {
  id: string;
  username: string;
  email?: string | null;
  is_admin?: boolean;
  trophies: number;
}

export interface NeighborSummary {
  id: string;
  username: string;
  villageName: string;
  level: number;
  trophies: number;
  friendshipId: string;
  friendshipStatus: string;
}

export interface LeaderboardEntry {
  username: string;
  score: number;
  level?: number;
  xp?: number;
}

export interface AllianceSummary {
  id: string;
  name: string;
  tag: string;
  description: string;
}

export type ActivePanel =
  | 'none'
  | 'store'
  | 'train'
  | 'missions'
  | 'battle'
  | 'social'
  | 'chat'
  | 'auth';

export type Locale = 'es' | 'en';
