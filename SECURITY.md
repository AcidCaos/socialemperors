# Política de Seguridad

- **Secretos:** Nunca commitear `.env`, claves SSH, `JWT_SECRET` ni tokens de DuckDNS/OCI.
- **Producción:** Generar `JWT_SECRET` con `openssl rand -hex 32` y activar `SECURE_COOKIES=true` detrás de HTTPS (TLS 1.2/1.3).
- **Rate limiting y anti-cheat:** Todos los comandos de economía, construcción y PvP se validan en el servidor (`backend/app/api/game.py` y `backend/app/services/battle.py`).
- **Firewall OCI:** Exponer únicamente puertos `80` y `443` (y `22` restringido para despliegue SSH); PostgreSQL (`5432`), Redis (`6379`) y Uvicorn (`8000`) escuchan solo en `127.0.0.1`.
- Para reportar vulnerabilidades, abre un issue privado o contacta al mantenedor del repositorio.
