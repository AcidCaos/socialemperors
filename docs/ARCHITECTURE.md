# Arquitectura — Social Empires HTML5 Nativo

## Visión general

```text
Navegador (Chrome / Edge / Firefox / Safari / Android / iOS)
  │
  ├── HTTPS /html5/ ──► Nginx ──► client/dist (Vite + TypeScript + Canvas 2D)
  │                                  ├── Service Worker (/html5/sw.js)
  │                                  ├── IndexedDB AssetCache
  │                                  ├── WebAudio API (SFX + MP3)
  │                                  └── Web Worker (sim.worker.ts - A*)
  │
  ├── HTTPS /api/   ──► Nginx ──► FastAPI + Uvicorn (127.0.0.1:8000)
  │                                  ├── SQLAlchemy 2.0 async (PostgreSQL / SQLite)
  │                                  ├── Redis (caché, rate-limit, leaderboards)
  │                                  └── Alembic (migraciones)
  │
  └── WSS /ws       ──► Nginx ──► ConnectionHub WebSocket (chat, presencia, ping)
```

## Módulos principales

### Cliente (`client/`)
- **Motor (`src/engine/`):** `IsoRenderer`, `IsoCamera`, `InputManager`, `AssetCache`, `AudioEngine`, `ParticleSystem`, `sim.worker.ts`.
- **Juego (`src/game/`):** `useGameStore` (Zustand), `economy.ts`, `pathfinding.ts`, `NetworkClient.ts`, `GameUI.ts`, `i18n.ts` (ES/EN).
- **Offline-first:** Un usuario puede jugar instantáneamente en modo local (`localStorage`) incluso antes de iniciar sesión o si el backend está temporalmente offline.

### Backend (`backend/`)
- **API REST:** `auth.py`, `game.py`, `social.py`.
- **Servicios:** `catalog.py` (validación server-side con `catalog.json`) y `battle.py` (simulador determinista de PvP y PvE).
- **WebSocket:** `app/ws/router.py` con persistencia de chat para usuarios autenticados.
