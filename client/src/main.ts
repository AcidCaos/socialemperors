import './styles/main.css';
import { CONFIG } from './config';
import { ParticleSystem } from './engine/animation/ParticleSystem';
import { AssetCache } from './engine/assets/AssetCache';
import { AudioEngine } from './engine/audio/AudioEngine';
import { InputManager } from './engine/input/InputManager';
import { IsoRenderer } from './engine/renderer/IsoRenderer';
import { IsoCamera } from './engine/scene/IsoCamera';
import { NetworkClient } from './game/net/NetworkClient';
import { useGameStore } from './game/state/useGameStore';
import { hasCollision, isCollectReady } from './game/systems/economy';
import { GameUI } from './game/ui/GameUI';

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register(CONFIG.swPath, { scope: CONFIG.swScope })
      .catch((err) => console.warn('SW registration failed:', err));
  });
}

async function start(): Promise<void> {
  const bar = document.getElementById('loading-bar');
  const label = document.getElementById('loading-label');
  const screen = document.getElementById('loading-screen');
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
  const uiRoot = document.getElementById('ui-root');
  if (!canvas || !uiRoot) return;

  const setProgress = (pct: number, text: string): void => {
    if (bar) bar.style.width = `${pct}%`;
    if (label) label.textContent = text;
  };

  const store = useGameStore.getState();
  await store.bootstrap(setProgress);

  const camera = new IsoCamera();
  const assets = new AssetCache();
  const particles = new ParticleSystem();
  const audio = new AudioEngine();
  const renderer = new IsoRenderer(canvas, camera, assets, particles);

  let hoverTile: { x: number; y: number } | null = null;

  const network = new NetworkClient({
    onChat: (msg) => useGameStore.getState().pushChat(msg),
    onPresence: (online) => useGameStore.getState().setOnlineCount(online),
    onStatus: (connected) => useGameStore.getState().setWsStatus(connected),
  });
  network.connect();

  new GameUI(uiRoot, camera, audio, network);

  new InputManager(canvas, camera, {
    onHoverTile: (tile) => {
      hoverTile = tile;
    },
    onTapTile: (tile) => {
      const s = useGameStore.getState();
      if (s.placementItem) {
        if (
          hasCollision(
            tile.x,
            tile.y,
            s.placementItem.width,
            s.placementItem.height,
            s.village.items,
            s.catalogMap,
          )
        ) {
          audio.playSfx('error');
          particles.spawnText(tile.x, tile.y, '¡Ocupado!', '#f87171');
          return;
        }
        void s.placeEntity(tile.x, tile.y).then((ok) => {
          if (ok) {
            audio.playSfx('build');
            particles.spawnBurst(tile.x + 1, tile.y + 1, '#facc15', 14);
            particles.spawnText(tile.x + 1, tile.y + 1, '+Construido', '#4ade80');
          }
        });
        return;
      }

      // Hit-test entities in reverse z-order
      const hit = [...s.village.items]
        .reverse()
        .find((ent) => {
          const meta = s.catalogMap.get(ent.itemId);
          const w = meta?.type === 'u' ? 1 : Math.max(1, meta?.width ?? 2);
          const h = meta?.type === 'u' ? 1 : Math.max(1, meta?.height ?? 2);
          return tile.x >= ent.x && tile.x < ent.x + w && tile.y >= ent.y && tile.y < ent.y + h;
        });

      if (!hit) {
        s.setSelectedUid(null);
        return;
      }

      const meta = s.catalogMap.get(hit.itemId);
      if (isCollectReady(hit, meta, Date.now() / 1000)) {
        audio.playSfx('collect');
        void s.collectEntity(hit.uid).then((text) => {
          if (text) {
            particles.spawnBurst(hit.x + 0.5, hit.y + 0.5, '#fde047', 10);
            particles.spawnText(hit.x + 0.5, hit.y + 0.5, text, '#fde047');
          }
        });
      } else {
        audio.playSfx('click');
      }
      s.setSelectedUid(hit.uid);
    },
    onEscape: () => {
      const s = useGameStore.getState();
      if (s.placementItem) s.startPlacement(null);
      else if (s.activePanel !== 'none') s.setPanel('none');
      else s.setSelectedUid(null);
    },
    onRotate: () => useGameStore.getState().rotatePlacement(),
    onToggleStore: () => {
      const s = useGameStore.getState();
      s.setPanel(s.activePanel === 'store' ? 'none' : 'store');
    },
  });

  window.addEventListener('resize', () => renderer.resize());

  // Main 60 FPS game loop
  let lastTs = performance.now();
  const loop = (now: number): void => {
    const dt = Math.min(0.05, (now - lastTs) / 1000);
    lastTs = now;
    const s = useGameStore.getState();
    renderer.render(dt, {
      village: s.village,
      catalogMap: s.catalogMap,
      selectedUid: s.selectedUid,
      hoverTile,
      placementItem: s.placementItem,
      placementOrientation: s.placementOrientation,
      nightMode: s.nightMode,
      visitingName: s.visitingName,
    });
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);

  setTimeout(() => screen?.classList.add('hidden'), 200);
}

void start();
