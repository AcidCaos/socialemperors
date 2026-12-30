![Social Empires](templates/img/logo.png "Social Empires logo")

# Social Empires — Edición Web Nativa HTML5 (Sin Flash · Sin Ruffle)

Reimplementación moderna del juego de estrategia isométrico **Social Empires** basada en el proyecto de preservación de *The Social Emperors team* (**GPL-3.0**).

El objetivo de esta edición (`v2`) es ejecutar Social Empires directamente en **Chrome, Edge, Firefox, Safari, Android e iOS** sin Flash Player, sin Ruffle y sin emuladores WebAssembly, servido bajo `https://socialempires.duckdns.org/html5/`.

## Jugar con el servidor Flask

`/play.html` y `/html5` abren un cliente HTML5 (Canvas, sin Flash ni Ruffle) que usa las cuentas y partidas del servidor Flask. Funciona en Chrome, Edge, Firefox y Safari, en escritorio y móvil.

- Mapa isométrico, construcción, producción, entrenamiento, tala, objetivos, mercado y territorio
- Escaramuzas, visitas a vecinos y aliados
- Tema claro, oscuro o automático, tutorial inicial, sonidos y partículas opcionales
- Los mismos ID, gráficos y partidas del juego original

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/python init_storage.py
.venv/bin/gunicorn server:app --bind 127.0.0.1:5050 --workers 1 --threads 48
```

- [Diagnóstico, arquitectura y pruebas](docs/HTML5.md)
- [Despliegue en Oracle Cloud](oci/README.md)

El resto de este documento describe la edición v2 (FastAPI), que es independiente.

## Arquitectura

- **`client/`** — Cliente web nativo en **TypeScript + Vite + Zustand + HTML5 Canvas 2D** (`base: '/html5/'`), con Service Worker, caché en **IndexedDB**, **WebAudio API** (SFX + música MP3 real), **Web Worker** (pathfinding A*) y controles táctiles/teclado/ratón.
- **`backend/`** — API REST + WebSocket en **Python 3.12 + FastAPI + SQLAlchemy 2.0 async** (PostgreSQL + Redis en producción; SQLite + memoria en local), autenticación JWT (`bcrypt`), migraciones Alembic y simulación determinista de batallas PvE/PvP.
- **`tools/`** — [`analyze_swf.py`](tools/analyze_swf.py) (análisis binario de los 1,935 SWF) y [`build_html5_catalog.py`](tools/build_html5_catalog.py) (generación de `catalog.json` con 1,587 ítems y 1,448 miniaturas originales emparejadas).
- **`nginx/`, `deploy/systemd/`, `scripts/`, `.github/workflows/deploy-oci.yml`** — Despliegue automatizado e idempotente en Oracle Cloud Infrastructure (OCI) con TLS (Let's Encrypt), DuckDNS y backups diarios.
- **Compatibilidad legacy:** El servidor Flask/Ruffle original (`server.py`, `templates/`, `static/`) se conserva en la raíz para migración de cuentas/partidas y comparación opcional (`/legacy/`).

## Inicio rápido

### Cliente HTML5
```bash
cd client
npm ci
npm run dev        # http://localhost:5173/html5/
npm run test && npm run typecheck && npm run lint && npm run build
```

### Backend FastAPI
```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements-dev.txt
uvicorn app.main:app --reload --port 8000
pytest -v && ruff check . && mypy app
```

### Docker (Backend + PostgreSQL + Redis)
```bash
docker compose -f docker-compose.html5.yml up --build -d
```

## Documentación

- [Plan de arquitectura (`docs/PLAN.md`)](docs/PLAN.md)
- [Análisis binario SWF y decompilación (`docs/DECOMPILATION.md`)](docs/DECOMPILATION.md)
- [Inventario de assets y catálogo (`docs/ASSETS.md`)](docs/ASSETS.md)
- [Arquitectura técnica (`docs/ARCHITECTURE.md`)](docs/ARCHITECTURE.md)
- [Protocolo REST y WebSocket (`docs/PROTOCOL.md`)](docs/PROTOCOL.md)
- [Migración desde el servidor legado (`docs/MIGRATION.md`)](docs/MIGRATION.md)
- [Despliegue en OCI (`docs/DEPLOYMENT.md`)](docs/DEPLOYMENT.md)
- [Informe final (`docs/FINAL_REPORT.md`)](docs/FINAL_REPORT.md)
- [Guía de contribución (`CONTRIBUTING.md`)](CONTRIBUTING.md)
- [Política de seguridad (`SECURITY.md`)](SECURITY.md)

## Licencia y créditos

Distribuido bajo licencia **GPL-3.0**. Basado en el trabajo de preservación de *The Social Emperors team* y las contribuciones de este repositorio.
