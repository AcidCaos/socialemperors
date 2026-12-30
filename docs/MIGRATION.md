# Migración de Datos Legados — Social Empires

El script [`backend/scripts/migrate_legacy.py`](../backend/scripts/migrate_legacy.py) importa cuentas y aldeas desde la base SQLite del servidor Flask original (`accounts` + `game_saves`) al nuevo esquema SQLAlchemy 2.0 (`users` + `villages`).

## Uso

```bash
cd backend
source .venv/bin/activate

# 1. Revisión sin escritura
python scripts/migrate_legacy.py --legacy-db ../socialempires.db --dry-run

# 2. Importación real (idempotente: omite user_id ya existentes)
python scripts/migrate_legacy.py --legacy-db ../socialempires.db
```

## Mapeo de campos
| Legado (`accounts`/`game_saves`) | Nuevo (`users`/`villages`) |
|---|---|
| `user_id`, `username`, `password_hash`, `email`, `is_admin`, `disabled` | Copiados directamente a `users` |
| `maps[0].level`, `xp`, `coins`, `wood`, `stone`, `food`, `expansions` | `villages.level`, `xp`, `gold`, `wood`, `stone`, `food`, `expansions` |
| `playerInfo.cash` | `villages.cash` |
| `maps[0].items[]` (`[id, x, y, ori, ts, lvl, ...]`) | Objetos JSON normalizados `{ uid, itemId, x, y, orientation, level, hp, lastCollect }` |

## Compatibilidad legacy
El servidor Flask/Ruffle original permanece en la raíz del repositorio (`server.py`, `templates/`, `static/`) sin modificaciones destructivas, permitiendo servirlo en `/legacy/` si se desea comparar comportamiento.
