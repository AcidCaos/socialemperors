# Contribuir a Social Empires HTML5

## Desarrollo local en < 5 minutos

### Cliente (`client/`)
```bash
cd client
npm ci
npm run dev        # http://localhost:5173/html5/
npm run test       # Vitest
npm run lint       # ESLint
npm run typecheck  # TypeScript estricto
npm run build      # dist/ para /html5/
```

### Backend (`backend/`)
```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements-dev.txt
uvicorn app.main:app --reload --port 8000
pytest -v
ruff check .
mypy app
```

### Regenerar catálogo e inventario de assets
```bash
python3 tools/analyze_swf.py
python3 tools/build_html5_catalog.py
```

## Convenciones
- Cero dependencias de Flash, Ruffle o emuladores WASM en `client/`.
- Todas las rutas de assets deben usar `import.meta.env.BASE_URL` / `CONFIG` (`/html5/`).
- Pull requests pequeños, tipados y con tests pasando.
