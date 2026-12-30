import { create } from 'zustand';
import { CONFIG, apiFetch, getAuthToken, setAuthToken } from '../../config';
import {
  PROTECTED_TOWN_HALL_IDS,
  resourceField,
  simulateLocalBattle,
} from '../systems/economy';
import type {
  ActivePanel,
  AllianceSummary,
  BattleReport,
  CatalogItem,
  ChatEntry,
  GameCatalog,
  LeaderboardEntry,
  Locale,
  NeighborSummary,
  QuestVillage,
  UserProfile,
  VillageEntity,
  VillageState,
} from '../types';

const LOCAL_SAVE_KEY = 'socialempires_local_village_v2';

function makeFallbackVillage(): VillageState {
  return {
    userId: 'guest',
    name: 'Mi Imperio',
    level: 1,
    xp: 0,
    gold: 1200,
    wood: 800,
    stone: 500,
    food: 600,
    cash: 30,
    expansions: 1,
    trophies: 0,
    version: 1,
    completedMissions: [],
    items: [
      { uid: 'th-1', itemId: 26, x: 50, y: 50, orientation: 0, level: 1, hp: 1000, lastCollect: 0 },
      { uid: 'house-1', itemId: 1, x: 45, y: 50, orientation: 0, level: 1, hp: 180, lastCollect: 0 },
      { uid: 'tree-1', itemId: 19, x: 55, y: 47, orientation: 0, level: 1, hp: 50, lastCollect: 0 },
      { uid: 'tree-2', itemId: 19, x: 56, y: 52, orientation: 0, level: 1, hp: 50, lastCollect: 0 },
      { uid: 'vil-1', itemId: 500, x: 50, y: 55, orientation: 0, level: 1, hp: 60, lastCollect: 0 },
    ],
  };
}

function normalizeInitialVillage(raw: unknown, catalogMap: Map<number, CatalogItem>): VillageState {
  const data = raw as { maps?: { items?: unknown[]; level?: number; xp?: number; coins?: number; wood?: number; stone?: number; food?: number }[]; playerInfo?: { cash?: number; map_names?: string[] } };
  const m = data.maps?.[0];
  const rawItems = Array.isArray(m?.items) ? m.items : [];
  const items: VillageEntity[] = [];
  rawItems.forEach((entry, idx) => {
    if (!Array.isArray(entry) || entry.length < 3) return;
    const itemId = Number(entry[0]);
    const meta = catalogMap.get(itemId);
    items.push({
      uid: `init-${idx}-${itemId}`,
      itemId,
      x: Math.max(0, Math.min(99, Number(entry[1]))),
      y: Math.max(0, Math.min(99, Number(entry[2]))),
      orientation: Number(entry[3] ?? 0) % 4,
      level: 1,
      hp: meta?.life ?? 200,
      lastCollect: 0,
      animOffset: idx * 1.3,
    });
  });
  return {
    userId: 'guest',
    name: data.playerInfo?.map_names?.[0] ?? 'Mi Imperio',
    level: Math.max(1, Number(m?.level ?? 1)),
    xp: Math.max(0, Number(m?.xp ?? 0)),
    gold: Math.max(800, Number(m?.coins ?? 800)),
    wood: Math.max(500, Number(m?.wood ?? 500)),
    stone: Math.max(300, Number(m?.stone ?? 300)),
    food: Math.max(400, Number(m?.food ?? 400)),
    cash: Math.max(25, Number(data.playerInfo?.cash ?? 25)),
    expansions: 1,
    trophies: 0,
    version: 1,
    items: items.length > 0 ? items : makeFallbackVillage().items,
    completedMissions: [],
  };
}

function addXpLocal(v: VillageState, amount: number): boolean {
  const prevLvl = v.level;
  v.xp += Math.max(0, amount);
  while (v.xp >= v.level * 150) {
    v.xp -= v.level * 150;
    v.level += 1;
    v.gold += 100;
    v.cash += 2;
  }
  return v.level > prevLvl;
}

function persistLocal(v: VillageState): void {
  try {
    localStorage.setItem(LOCAL_SAVE_KEY, JSON.stringify(v));
  } catch {
    // Ignore storage quota errors
  }
}

export interface GameStore {
  catalog: GameCatalog | null;
  catalogMap: Map<number, CatalogItem>;
  quests: QuestVillage[];
  village: VillageState;
  homeVillage: VillageState | null;
  visitingName: string | null;
  user: UserProfile | null;
  apiOnline: boolean;
  wsOnline: boolean;
  onlineCount: number;
  selectedUid: string | null;
  placementItem: CatalogItem | null;
  placementOrientation: number;
  activePanel: ActivePanel;
  nightMode: boolean;
  locale: Locale;
  toast: string | null;
  lastBattle: BattleReport | null;
  chat: ChatEntry[];
  neighbors: NeighborSummary[];
  leaderboards: LeaderboardEntry[];
  alliances: AllianceSummary[];

  bootstrap: (onProgress?: (pct: number, label: string) => void) => Promise<void>;
  setPanel: (panel: ActivePanel) => void;
  setSelectedUid: (uid: string | null) => void;
  startPlacement: (item: CatalogItem | null) => void;
  rotatePlacement: () => void;
  toggleNightMode: () => void;
  toggleLocale: () => void;
  showToast: (msg: string) => void;
  setWsStatus: (online: boolean) => void;
  setOnlineCount: (count: number) => void;
  pushChat: (msg: ChatEntry) => void;

  placeEntity: (x: number, y: number) => Promise<boolean>;
  trainUnit: (item: CatalogItem) => Promise<boolean>;
  collectEntity: (uid: string) => Promise<string | null>;
  upgradeEntity: (uid: string) => Promise<boolean>;
  sellEntity: (uid: string) => Promise<boolean>;
  completeMission: (missionId: number) => Promise<boolean>;
  expandTerritory: () => Promise<boolean>;
  attackQuest: (quest: QuestVillage) => Promise<BattleReport>;

  login: (username: string, password: string) => Promise<void>;
  register: (username: string, password: string, email?: string) => Promise<void>;
  logout: () => Promise<void>;
  loadSocialData: () => Promise<void>;
  visitNeighbor: (neighborId: string, username: string) => Promise<void>;
  returnHome: () => void;
  attackNeighborPvp: (defenderId: string) => Promise<BattleReport | null>;
  sendGift: (recipientId: string) => Promise<void>;
  createAlliance: (name: string, tag: string, description: string) => Promise<void>;
}

export const useGameStore = create<GameStore>((set, get) => ({
  catalog: null,
  catalogMap: new Map(),
  quests: [],
  village: makeFallbackVillage(),
  homeVillage: null,
  visitingName: null,
  user: null,
  apiOnline: false,
  wsOnline: false,
  onlineCount: 1,
  selectedUid: null,
  placementItem: null,
  placementOrientation: 0,
  activePanel: 'none',
  nightMode: false,
  locale: 'es',
  toast: null,
  lastBattle: null,
  chat: [
    {
      channel: 'global',
      sender: 'Sistema',
      body: 'Bienvenido a Social Empires HTML5 nativo. ¡Sin Flash ni Ruffle!',
      createdAt: new Date().toISOString(),
    },
  ],
  neighbors: [],
  leaderboards: [],
  alliances: [],

  bootstrap: async (onProgress) => {
    onProgress?.(20, 'Cargando catálogo de edificios y unidades…');
    const catalogRes = await fetch(`${CONFIG.assetBase}/catalog.json`);
    const catalog = (await catalogRes.json()) as GameCatalog;
    const catalogMap = new Map<number, CatalogItem>();
    for (const it of catalog.items) catalogMap.set(it.id, it);

    onProgress?.(52, 'Cargando aldeas de misiones…');
    let quests: QuestVillage[] = [];
    try {
      const qr = await fetch(`${CONFIG.assetBase}/quests.json`);
      if (qr.ok) quests = (await qr.json()) as QuestVillage[];
    } catch {
      quests = [];
    }

    onProgress?.(72, 'Conectando con el servidor del imperio…');
    let village = makeFallbackVillage();
    let user: UserProfile | null = null;
    let apiOnline = false;

    try {
      const health = await apiFetch<{ status: string }>('/health');
      apiOnline = health.status === 'ok';
      if (apiOnline && getAuthToken()) {
        user = await apiFetch<UserProfile>('/auth/me');
        village = await apiFetch<VillageState>('/game/state');
      }
    } catch {
      apiOnline = false;
    }

    if (!user) {
      const saved = localStorage.getItem(LOCAL_SAVE_KEY);
      if (saved) {
        try {
          village = JSON.parse(saved) as VillageState;
        } catch {
          // Fall back to initial village
        }
      } else {
        try {
          const ir = await fetch(`${CONFIG.assetBase}/initial_village.json`);
          if (ir.ok) {
            village = normalizeInitialVillage(await ir.json(), catalogMap);
            persistLocal(village);
          }
        } catch {
          village = makeFallbackVillage();
        }
      }
    }

    onProgress?.(100, '¡Imperio listo!');
    set({ catalog, catalogMap, quests, village, user, apiOnline });
  },

  setPanel: (activePanel) => set({ activePanel }),
  setSelectedUid: (selectedUid) => set({ selectedUid }),
  startPlacement: (placementItem) =>
    set({ placementItem, activePanel: 'none', selectedUid: null }),
  rotatePlacement: () =>
    set((s) => ({ placementOrientation: (s.placementOrientation + 1) % 4 })),
  toggleNightMode: () => set((s) => ({ nightMode: !s.nightMode })),
  toggleLocale: () => set((s) => ({ locale: s.locale === 'es' ? 'en' : 'es' })),
  showToast: (toast) => {
    set({ toast });
    window.setTimeout(() => {
      if (get().toast === toast) set({ toast: null });
    }, 3200);
  },
  setWsStatus: (wsOnline) => set({ wsOnline }),
  setOnlineCount: (onlineCount) => set({ onlineCount }),
  pushChat: (msg) => set((s) => ({ chat: [...s.chat.slice(-99), msg] })),

  placeEntity: async (x, y) => {
    const { placementItem, village, user, apiOnline, placementOrientation } = get();
    if (!placementItem) return false;
    const field = resourceField(placementItem.costType);
    if (village[field] < placementItem.cost) {
      get().showToast(`No tienes suficiente ${field}.`);
      return false;
    }

    if (user && apiOnline) {
      try {
        const next = await apiFetch<VillageState>('/game/command', {
          method: 'POST',
          body: JSON.stringify({
            type: 'place',
            payload: { itemId: placementItem.id, x, y, orientation: placementOrientation },
          }),
        });
        set({ village: next, placementItem: null });
        return true;
      } catch (err) {
        get().showToast(err instanceof Error ? err.message : 'Error al construir');
        return false;
      }
    }

    const next: VillageState = structuredClone(village);
    next[field] -= placementItem.cost;
    next.items.push({
      uid: `loc-${Date.now()}-${Math.floor(Math.random() * 999)}`,
      itemId: placementItem.id,
      x,
      y,
      orientation: placementOrientation,
      level: 1,
      hp: placementItem.life,
      lastCollect: Date.now() / 1000,
    });
    const leveled = addXpLocal(next, Math.max(5, placementItem.xp));
    next.version += 1;
    persistLocal(next);
    set({ village: next, placementItem: null });
    if (leveled) get().showToast(`¡Subiste a nivel ${next.level}!`);
    return true;
  },

  trainUnit: async (item) => {
    const { village, user, apiOnline } = get();
    const field = resourceField(item.costType);
    if (village[field] < item.cost) {
      get().showToast(`Recursos insuficientes (${field}).`);
      return false;
    }
    const spawnX = 48 + Math.floor(Math.random() * 7);
    const spawnY = 52 + Math.floor(Math.random() * 5);
    if (user && apiOnline) {
      try {
        const next = await apiFetch<VillageState>('/game/command', {
          method: 'POST',
          body: JSON.stringify({
            type: 'train',
            payload: { itemId: item.id, x: spawnX, y: spawnY },
          }),
        });
        set({ village: next });
        return true;
      } catch (err) {
        get().showToast(err instanceof Error ? err.message : 'Error al entrenar');
        return false;
      }
    }
    const next: VillageState = structuredClone(village);
    next[field] -= item.cost;
    next.items.push({
      uid: `unit-${Date.now()}-${Math.floor(Math.random() * 999)}`,
      itemId: item.id,
      x: spawnX,
      y: spawnY,
      orientation: 0,
      level: 1,
      hp: item.life,
      lastCollect: Date.now() / 1000,
    });
    addXpLocal(next, Math.max(5, item.xp));
    next.version += 1;
    persistLocal(next);
    set({ village: next });
    get().showToast(`Entrenaste: ${item.name}`);
    return true;
  },

  collectEntity: async (uid) => {
    const { village, catalogMap, user, apiOnline } = get();
    const ent = village.items.find((i) => i.uid === uid);
    if (!ent) return null;
    const meta = catalogMap.get(ent.itemId);
    const amount = meta?.collect || 25;
    const label =
      meta?.collectType === 'w'
        ? `+${amount} Madera`
        : meta?.collectType === 's'
          ? `+${amount} Piedra`
          : meta?.collectType === 'f'
            ? `+${amount} Comida`
            : `+${amount} Oro`;

    if (user && apiOnline) {
      const next = await apiFetch<VillageState>('/game/command', {
        method: 'POST',
        body: JSON.stringify({ type: 'collect', payload: { uid } }),
      });
      set({ village: next });
      return label;
    }

    const next: VillageState = structuredClone(village);
    const target = next.items.find((i) => i.uid === uid);
    if (!target) return null;
    const field = resourceField(meta?.collectType === 'c' ? 'g' : (meta?.collectType ?? 'g'));
    next[field] += amount;
    target.lastCollect = Date.now() / 1000;
    addXpLocal(next, Math.max(2, meta?.collectXp ?? 2));
    next.version += 1;
    persistLocal(next);
    set({ village: next });
    return label;
  },

  upgradeEntity: async (uid) => {
    const { village, catalogMap, user, apiOnline } = get();
    const ent = village.items.find((i) => i.uid === uid);
    if (!ent) return false;
    const meta = catalogMap.get(ent.itemId);
    const cost = Math.max(50, (meta?.cost ?? 100) * ent.level);
    if (village.gold < cost) {
      get().showToast(`Necesitas ${cost} de oro para mejorar.`);
      return false;
    }
    if (user && apiOnline) {
      const next = await apiFetch<VillageState>('/game/command', {
        method: 'POST',
        body: JSON.stringify({ type: 'upgrade', payload: { uid } }),
      });
      set({ village: next });
      return true;
    }
    const next: VillageState = structuredClone(village);
    const target = next.items.find((i) => i.uid === uid);
    if (!target) return false;
    next.gold -= cost;
    target.level += 1;
    target.hp = Math.round(target.hp * 1.2);
    addXpLocal(next, 20);
    persistLocal(next);
    set({ village: next });
    get().showToast(`Mejorado a Nivel ${target.level}`);
    return true;
  },

  sellEntity: async (uid) => {
    const { village, catalogMap, user, apiOnline } = get();
    const ent = village.items.find((i) => i.uid === uid);
    if (!ent) return false;
    if (PROTECTED_TOWN_HALL_IDS.has(ent.itemId)) {
      get().showToast('El Ayuntamiento no se puede vender.');
      return false;
    }
    if (user && apiOnline) {
      const next = await apiFetch<VillageState>('/game/command', {
        method: 'POST',
        body: JSON.stringify({ type: 'sell', payload: { uid } }),
      });
      set({ village: next, selectedUid: null });
      return true;
    }
    const meta = catalogMap.get(ent.itemId);
    const refund = Math.max(10, Math.floor((meta?.cost ?? 20) / 2));
    const next: VillageState = structuredClone(village);
    next.items = next.items.filter((i) => i.uid !== uid);
    next.gold += refund;
    persistLocal(next);
    set({ village: next, selectedUid: null });
    get().showToast(`Vendido por +${refund} oro`);
    return true;
  },

  completeMission: async (missionId) => {
    const { village, catalog, user, apiOnline } = get();
    if (village.completedMissions.includes(missionId)) return false;
    if (user && apiOnline) {
      const next = await apiFetch<VillageState>('/game/command', {
        method: 'POST',
        body: JSON.stringify({ type: 'complete_mission', payload: { missionId } }),
      });
      set({ village: next });
      return true;
    }
    const mission = catalog?.missions.find((m) => m.id === missionId);
    const reward = mission?.reward ?? 25;
    const next: VillageState = structuredClone(village);
    next.completedMissions.push(missionId);
    next.gold += reward * 10;
    addXpLocal(next, reward * 2);
    persistLocal(next);
    set({ village: next });
    get().showToast(`Misión completada: +${reward * 10} Oro`);
    return true;
  },

  expandTerritory: async () => {
    const { village, user, apiOnline } = get();
    const cost = 300 * village.expansions;
    if (village.gold < cost) {
      get().showToast(`Necesitas ${cost} de oro para expandir.`);
      return false;
    }
    if (user && apiOnline) {
      const next = await apiFetch<VillageState>('/game/command', {
        method: 'POST',
        body: JSON.stringify({ type: 'expand', payload: {} }),
      });
      set({ village: next });
      return true;
    }
    const next: VillageState = structuredClone(village);
    next.gold -= cost;
    next.expansions = Math.min(8, next.expansions + 1);
    addXpLocal(next, 30);
    persistLocal(next);
    set({ village: next });
    get().showToast(`¡Territorio expandido (Fase ${next.expansions})!`);
    return true;
  },

  attackQuest: async (quest) => {
    const { village, catalogMap, user, apiOnline } = get();
    if (user && apiOnline) {
      const res = await apiFetch<{ report: BattleReport; state: VillageState }>(
        '/game/attack-npc',
        {
          method: 'POST',
          body: JSON.stringify({ quest_id: quest.id, unit_uids: [] }),
        },
      );
      set({ village: res.state, lastBattle: res.report });
      return res.report;
    }
    const enemyIds = quest.items
      .filter((e): e is number[] => Array.isArray(e) && e.length > 0)
      .map((e) => Number(e[0]));
    const report = simulateLocalBattle(village.items, enemyIds, catalogMap, quest.level);
    const next: VillageState = structuredClone(village);
    next.gold += report.loot_gold;
    next.trophies = Math.max(0, next.trophies + report.trophy_delta);
    addXpLocal(next, report.loot_xp);
    persistLocal(next);
    set({ village: next, lastBattle: report });
    return report;
  },

  login: async (username, password) => {
    const res = await apiFetch<{ access_token: string; user: UserProfile }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
    setAuthToken(res.access_token);
    const village = await apiFetch<VillageState>('/game/state');
    set({ user: res.user, village, apiOnline: true, activePanel: 'none' });
    get().showToast(`¡Bienvenido de vuelta, ${res.user.username}!`);
  },

  register: async (username, password, email) => {
    const res = await apiFetch<{ access_token: string; user: UserProfile }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify({ username, password, email: email || undefined }),
    });
    setAuthToken(res.access_token);
    const village = await apiFetch<VillageState>('/game/state');
    set({ user: res.user, village, apiOnline: true, activePanel: 'none' });
    get().showToast(`Cuenta creada: ${res.user.username}`);
  },

  logout: async () => {
    try {
      await apiFetch('/auth/logout', { method: 'POST' });
    } catch {
      // Ignore network errors
    }
    setAuthToken(null);
    set({ user: null, activePanel: 'none' });
    get().showToast('Sesión cerrada (modo local activo).');
  },

  loadSocialData: async () => {
    const { apiOnline, user } = get();
    if (!apiOnline) return;
    try {
      const lb = await apiFetch<{ entries: LeaderboardEntry[] }>('/social/leaderboards?category=trophies');
      const al = await apiFetch<{ alliances: AllianceSummary[] }>('/social/alliances');
      let neighbors: NeighborSummary[] = [];
      if (user) {
        const nb = await apiFetch<{ neighbors: NeighborSummary[] }>('/social/neighbors');
        neighbors = nb.neighbors;
      }
      set({ leaderboards: lb.entries, alliances: al.alliances, neighbors });
    } catch {
      // Ignore
    }
  },

  visitNeighbor: async (neighborId, username) => {
    const data = await apiFetch<{ items: VillageEntity[]; name: string; level: number }>(
      `/social/visit/${neighborId}`,
    );
    const home = get().homeVillage ?? get().village;
    set({
      homeVillage: home,
      visitingName: `${username} (${data.name})`,
      activePanel: 'none',
      village: { ...home, items: data.items, name: data.name, level: data.level },
    });
  },

  returnHome: () => {
    const home = get().homeVillage;
    if (!home) return;
    set({ village: home, homeVillage: null, visitingName: null });
  },

  attackNeighborPvp: async (defenderId) => {
    try {
      const res = await apiFetch<{ report: BattleReport }>('/social/pvp/attack', {
        method: 'POST',
        body: JSON.stringify({ defender_id: defenderId }),
      });
      const village = await apiFetch<VillageState>('/game/state');
      set({ lastBattle: res.report, village });
      return res.report;
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : 'Error en PvP');
      return null;
    }
  },

  sendGift: async (recipientId) => {
    await apiFetch('/social/gifts/send', {
      method: 'POST',
      body: JSON.stringify({ recipient_id: recipientId, resource_type: 'gold', amount: 150 }),
    });
    get().showToast('Regalo enviado (+150 Oro).');
  },

  createAlliance: async (name, tag, description) => {
    await apiFetch('/social/alliances', {
      method: 'POST',
      body: JSON.stringify({ name, tag: tag.toUpperCase(), description }),
    });
    get().showToast(`Alianza [${tag.toUpperCase()}] creada.`);
    await get().loadSocialData();
  },
}));
