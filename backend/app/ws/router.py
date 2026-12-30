from __future__ import annotations

import json
from datetime import UTC, datetime
from typing import Any

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from app.core.db import async_session_factory
from app.core.security import decode_token
from app.models.entities import ChatMessage

router = APIRouter()


class ConnectionHub:
    def __init__(self) -> None:
        self._connections: dict[str, tuple[WebSocket, str]] = {}

    async def connect(self, client_id: str, ws: WebSocket, username: str) -> None:
        await ws.accept()
        self._connections[client_id] = (ws, username)
        await self.broadcast(
            {
                "type": "presence",
                "online": len(self._connections),
                "user": username,
                "action": "joined",
            }
        )

    def disconnect(self, client_id: str) -> str | None:
        entry = self._connections.pop(client_id, None)
        return entry[1] if entry else None

    async def broadcast(self, message: dict[str, Any]) -> None:
        dead: list[str] = []
        raw = json.dumps(message, ensure_ascii=False)
        for cid, (ws, _) in self._connections.items():
            try:
                await ws.send_text(raw)
            except Exception:  # noqa: BLE001
                dead.append(cid)
        for cid in dead:
            self._connections.pop(cid, None)

    @property
    def online_count(self) -> int:
        return len(self._connections)


hub = ConnectionHub()


@router.websocket("")
async def websocket_endpoint(ws: WebSocket) -> None:
    token = ws.query_params.get("token")
    user_id = "guest"
    username = "Invitado"
    if token:
        try:
            payload = decode_token(token)
            user_id = str(payload.get("sub", "guest"))
            username = str(payload.get("username", "Emperor"))
        except Exception:  # noqa: BLE001
            pass

    client_id = f"{user_id}:{id(ws)}"
    await hub.connect(client_id, ws, username)
    try:
        while True:
            raw = await ws.receive_text()
            try:
                data = json.loads(raw)
            except json.JSONDecodeError:
                continue
            msg_type = data.get("type")
            if msg_type == "ping":
                await ws.send_text(
                    json.dumps({"type": "pong", "online": hub.online_count})
                )
            elif msg_type == "chat":
                body = str(data.get("body", "")).strip()[:500]
                channel = str(data.get("channel", "global")).strip()[:64] or "global"
                if not body:
                    continue
                if user_id != "guest":
                    async with async_session_factory() as session:
                        session.add(
                            ChatMessage(
                                channel=channel,
                                sender_id=user_id,
                                sender_name=username,
                                body=body,
                            )
                        )
                        await session.commit()
                await hub.broadcast(
                    {
                        "type": "chat",
                        "channel": channel,
                        "sender": username,
                        "body": body,
                        "createdAt": datetime.now(UTC).isoformat(),
                    }
                )
    except WebSocketDisconnect:
        left_user = hub.disconnect(client_id)
        if left_user:
            await hub.broadcast(
                {
                    "type": "presence",
                    "online": hub.online_count,
                    "user": left_user,
                    "action": "left",
                }
            )
