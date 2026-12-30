# Protocolo API REST y WebSocket — Social Empires v2

## Autenticación (`/api/auth`)
- `POST /api/auth/register` — `{ username, password, email? }` → `201 { access_token, user }` + cookies `HttpOnly`.
- `POST /api/auth/login` — `{ username, password }` → `{ access_token, user }`.
- `POST /api/auth/refresh` — Renueva tokens usando cookie `se_refresh_token`.
- `POST /api/auth/logout` — Limpia cookies de sesión.
- `GET /api/auth/me` — Devuelve el perfil autenticado.

## Juego (`/api/game`)
- `GET /api/game/catalog` — Catálogo maestro (`items`, `categories`, `missions`, `magics`, `levels`).
- `GET /api/game/quests` — Lista de aldeas NPC de misiones.
- `GET /api/game/state` — Estado actual del imperio autenticado.
- `POST /api/game/command` — Ejecuta un comando validado en servidor:
  - `type`: `place | move | collect | sell | upgrade | train | complete_mission | expand | rename`
  - `payload`: parámetros específicos del comando.
- `POST /api/game/attack-npc` — `{ quest_id, unit_uids }` → `{ report, state }`.

## Social, PvP, Alianzas y Chat (`/api/social`)
- `GET /api/social/neighbors` — Lista de otros imperios y estado de amistad.
- `POST /api/social/friends/request` / `POST /api/social/friends/respond`
- `GET /api/social/visit/{target_id}` — Devuelve mapa del vecino en modo solo lectura.
- `POST /api/social/gifts/send`, `GET /api/social/gifts/inbox`, `POST /api/social/gifts/{gift_id}/claim`
- `POST /api/social/pvp/attack` — Simulación determinista PvP asíncrona en servidor.
- `GET /api/social/pvp/history`
- `GET /api/social/leaderboards?category=level|gold|trophies`
- `GET /api/social/alliances`, `POST /api/social/alliances`, `POST /api/social/alliances/{id}/join`
- `GET /api/social/chat/history?channel=global`
- `GET /api/social/notifications`

## WebSocket (`/ws`)
Conexión: `wss://socialempires.duckdns.org/ws?token=<JWT>` (opcional para lectura/invitado).

Mensajes cliente → servidor:
- `{ "type": "ping" }`
- `{ "type": "chat", "channel": "global", "body": "¡Hola imperio!" }`

Mensajes servidor → cliente:
- `{ "type": "pong", "online": 4 }`
- `{ "type": "presence", "online": 4, "user": "alpha", "action": "joined" }`
- `{ "type": "chat", "channel": "global", "sender": "alpha", "body": "...", "createdAt": "..." }`

## Salud
- `GET /api/health` y `GET /health` → `{ "status": "ok", "version": "2.0.0" }`.
