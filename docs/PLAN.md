# Plan de Reimplementación Nativa — Social Empires HTML5

> **Objetivo:** Reemplazar la dependencia de Flash/Ruffle por una implementación nativa web (HTML5 Canvas/TypeScript + FastAPI + WebSocket) jugable en Chrome, Edge, Firefox, Safari, Android e iOS bajo `https://socialempires.duckdns.org/html5/`.

## 1. Hallazgos de la exploración del repositorio original

| Componente | Cantidad / Tamaño | Detalle real verificado |
|---|---|---|
| `assets/flash/` | 71 archivos (~230 MB) | SWFs principales (`SocialEmpires0914bsec.swf` … `SocialEmpires1.1.1sec.swf`), `SELoader.swf`, `SELoaderSettings.swf` |
| `assets/buildingsprites/` | 1,592 SWF | Sprites animados de edificios y unidades (`1200_agujero.swf`, `1216_angelbarracks2.swf`, etc.) |
| `assets/buildingthumbs/` | 2,103 imágenes | 2,092 JPG + 11 PNG de miniaturas de edificios/unidades (ej. `1216_angelbarracks2.jpg`) |
| `assets/fx/` | 231 SWF | Proyectiles y efectos mágicos (`p.fireBall_02.swf`, `b.explosion.swf`, etc.) |
| `assets/images_new/` | 401 archivos | 279 JPG, 82 PNG, 14 SWF (UI, mapas, retratos, popups) |
| `assets/music/` | 7 MP3 (~6.5 MB) | `ASSAULTS.mp3`, `BARCO.mp3`, `BATALLA.mp3`, `QUESTS.mp3`, `Spirit of Eternity.mp3`, `SURVIVAL.mp3`, `trollcamp_v2.mp3` |
| `config/` | ~5.4 MB | `game_config_20120826.json` (1,587 ítems: 1,008 edificios + 579 unidades; 228 misiones; 100 niveles; 15 magias; 7 categorías; 1,517 textos), `locales/es.json`, `patch/*.json` |
| `villages/` | ~1.3 MB | `initial.json` (pueblo inicial con 19 entidades) + 34 aldeas de misiones (`villages/quests/*.json`) + 4 aldeas de ejemplo |
| Backend legado | Flask / Gunicorn | `server.py`, `command.py` (>100 comandos `CMD_*`), `constants.py`, `accounts.py`, `database.py` (SQLite/PostgreSQL), `social.py`, `social_api.py`, `social_battle.py` |
| Cliente legado | ActionScript 3 + Ruffle | `client/loader/SELoader.as`, `client/reconnect/command_methods.as`, `static/vendor/ruffle/` |

### Preservación y compatibilidad
Los directorios de datos (`assets/`, `config/`, `villages/`) y el backend legado (`server.py`, `templates/`, `static/`) se conservan para:
1. Alimentar la extracción de assets y el catálogo del cliente HTML5 nativo.
2. Permitir la migración de cuentas/partidas existentes (Fase 5).
3. Mantener disponible un modo `/legacy/` opcional sin que forme parte del camino principal (`/html5/`).

---

## 2. Arquitectura objetivo

```text
socialempires/
├── backend/                  # FastAPI + SQLAlchemy 2.0 async + WebSocket
│   ├── app/
│   │   ├── api/              # auth.py, game.py, social.py, catalog.py
│   │   ├── core/             # config.py, db.py, redis.py, security.py
│   │   ├── models/           # ORM SQLAlchemy (users, villages, social, chat, alliances)
│   │   ├── schemas/          # Pydantic v2 request/response
│   │   ├── services/         # Economía, combate PvP, pathfinding/resolución, migración
│   │   ├── ws/               # Hub WebSocket (estado, chat, alertas PvP, presencia)
│   │   └── main.py
│   ├── alembic/              # Migraciones de esquema
│   ├── scripts/              # migrate_legacy.py
│   ├── tests/                # Pytest + httpx AsyncClient
│   ├── requirements.txt
│   └── requirements-dev.txt
├── client/                   # Cliente web nativo (Vite + TypeScript + Canvas 2D)
│   ├── public/
│   │   ├── manifest.webmanifest
│   │   └── assets/           # Catálogo compilado, música y thumbnails optimizados
│   ├── src/
│   │   ├── config.ts         # Respeta base path /html5/
│   │   ├── engine/
│   │   │   ├── renderer/     # Motor isométrico Canvas 2D, partículas, sorting Z
│   │   │   ├── audio/        # WebAudio API (música + SFX sintetizados/MP3)
│   │   │   ├── input/        # Ratón, teclado, táctil (pan/pinch-zoom)
│   │   │   ├── assets/       # AssetLoader con caché IndexedDB y progreso
│   │   │   ├── animation/    # Sistema procedural de animación + sprites
│   │   │   ├── scene/        # Cámara isométrica, viewport, zoom
│   │   │   └── worker/       # Web Worker de simulación/pathfinding
│   │   ├── game/
│   │   │   ├── world/        # Grid 100x100, coordenadas iso, expansiones, biomas
│   │   │   ├── entities/     # Edificios, unidades, recursos, proyectiles
│   │   │   ├── systems/      # Economía, combate IA, pathfinding A*, misiones
│   │   │   ├── ui/           # HUD, tienda, panel social, chat, misiones, auth
│   │   │   ├── net/          # REST API + WebSocket resiliente con backoff
│   │   │   └── state/        # Store reactivo (Zustand)
│   │   ├── main.ts
│   │   └── sw.ts             # Service Worker (/html5/)
│   ├── vite.config.ts        # base: '/html5/'
│   └── package.json
├── tools/
│   ├── analyze_swf.py        # Inspector binario SWF (cabeceras, tags, ABC AS3, medios embebidos)
│   └── build_html5_catalog.py# Genera catálogo JSON + inventario de assets para client/
├── extracted-assets/
│   └── inventory.json        # Inventario completo de SWF, imágenes, música y fuentes
├── nginx/socialempires.conf  # Proxy inverso HTTPS (/html5/, /api/, /ws, /health)
├── deploy/systemd/           # socialempires-api.service
├── scripts/                  # setup-instance.sh, setup-tls.sh, deploy.sh, duckdns-update.sh, backup-db.sh
├── .github/workflows/deploy-oci.yml
└── docs/                     # PLAN, DECOMPILATION, ARCHITECTURE, PROTOCOL, ASSETS, MIGRATION, DEPLOYMENT, FINAL_REPORT
```

---

## 3. Fases de ejecución

1. **Fase 1 — Análisis de SWF e inventario de assets**
   - Script Python (`tools/analyze_swf.py`) para inspeccionar todos los SWF (versión, dimensiones, FPS, compresión CWS/FWS/ZWS, conteo de tags, bloques `DoABC`, imágenes/sonidos embebidos) y extraer metadatos sin depender de herramientas externas no instaladas.
   - Documentar el análisis real en `docs/DECOMPILATION.md` y el inventario en `extracted-assets/inventory.json` + `docs/ASSETS.md`.
   - Generar `client/public/assets/catalog.json` desde `config/game_config_20120826.json` + `config/locales/es.json` + `villages/initial.json` + mapeo de miniaturas/música.
   - **Nota sobre `ffdec`:** En el entorno VM actual no está instalado `ffdec` ni `swfdump`; se documenta exactamente el procedimiento reproducible con JPEXS FFDec cuando se disponga de él para convertir sprites SWF vectoriales a spritesheets PNG/WebP, mientras el cliente nativo usa las 2,103 miniaturas PNG/JPG existentes + renderizado isométrico procedural con animaciones en Canvas 2D.

2. **Fase 2 — Backend modernizado (FastAPI)**
   - Autenticación JWT (cookie `HttpOnly` + header `Authorization: Bearer`) con `bcrypt` y refresh tokens.
   - Persistencia SQLAlchemy 2.0 async compatible con PostgreSQL (`asyncpg`) en producción y SQLite (`aiosqlite`) en desarrollo/tests.
   - Caché Redis con fallback en memoria para entornos locales sin Redis.
   - Endpoints REST (`/api/health`, `/api/auth/*`, `/api/game/*`, `/api/social/*`, `/api/catalog/*`) con validación Pydantic v2 y rate limiting.
   - WebSocket `/ws` para chat global/alianza/susurro, presencia online, alertas PvP y sincronización en vivo.
   - Migraciones Alembic y script `backend/scripts/migrate_legacy.py` desde la base SQLite/PostgreSQL original.

3. **Fase 3 — Cliente HTML5 nativo (Vite + TypeScript)**
   - Renderizador isométrico Canvas 2D a 60 FPS con z-sorting, sombras, indicadores de recolección, efectos de partículas, proyectiles y animaciones de movimiento/ataque/idle/muerte.
   - Controles completos: arrastre/pan, zoom con rueda o pellizco táctil, selección de entidades, colocación con vista previa de colisión, atajos de teclado.
   - Sistemas reales: economía (oro, madera, piedra, comida, XP, población, nivel), recolección, construcción, mejoras, entrenamiento de tropas, combate IA y ataques a aldeas vecinas/misiones, misiones con recompensa, magias, modo offline/local fallback si no hay API.
   - WebAudio (reproductor de música MP3 real + efectos de sonido sintetizados por WebAudio API).
   - IndexedDB asset cache + Service Worker bajo scope `/html5/` + `manifest.webmanifest`.
   - UI responsive (PC, tablet, móvil) en español e inglés, accesible (ARIA, foco de teclado, buen contraste).

4. **Fase 4 — Multijugador y características sociales**
   - Lista de amigos/vecinos, solicitudes, visitas a pueblos, regalos diarios.
   - PvP asíncrono con simulación determinista en servidor, historial de batallas y ranking.
   - Chat global, de alianza y susurros por WebSocket.
   - Alianzas (creación, ingreso, roles, descripción).
   - Leaderboards por nivel, oro y trofeos PvP.

5. **Fase 5 — Despliegue OCI y CI/CD**
   - Nginx HTTPS (`/html5/`, `/api/`, `/ws`, `/health`, `/html5/sw.js` sin caché).
   - `socialempires-api.service` (systemd con hardening).
   - DuckDNS timer, backups diarios a OCI Object Storage, `setup-instance.sh`, `setup-tls.sh`, `deploy.sh`.
   - Workflow `.github/workflows/deploy-oci.yml` con lint, typecheck, tests, build y deploy SSH.
   - `Dockerfile` multi-stage y `docker-compose.yml` para la nueva arquitectura.

6. **Fase 6 — Verificación y documentación**
   - Tests backend (`pytest`), tests cliente (`vitest`), lint (`ruff`, `eslint`), typecheck (`mypy`, `tsc`), build de producción Vite (`base: '/html5/'`).
   - Prueba visual y funcional en navegador real headless.
   - Documentación final en `docs/` y `README.md`.

## 4. Criterios de éxito
- Cero referencias a Flash, Ruffle o emuladores WASM en `/html5/`.
- Cliente compila limpio con `base: '/html5/'` y funciona de extremo a extremo.
- Backend arranca, migra y pasa suite de pruebas.
- Despliegue OCI listo para ejecutarse con los scripts y documentación incluidos.
