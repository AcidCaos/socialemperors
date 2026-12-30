from __future__ import annotations

import time
from typing import Any

import structlog

from app.core.config import settings

log = structlog.get_logger()


class MemoryStore:
    """Lightweight async in-memory fallback mimicking Redis for local/dev."""

    def __init__(self) -> None:
        self._kv: dict[str, tuple[str, float | None]] = {}
        self._zsets: dict[str, dict[str, float]] = {}

    async def get(self, key: str) -> str | None:
        item = self._kv.get(key)
        if not item:
            return None
        val, exp = item
        if exp is not None and time.time() > exp:
            self._kv.pop(key, None)
            return None
        return val

    async def set(self, key: str, value: str, ex: int | None = None) -> None:
        exp = (time.time() + ex) if ex is not None else None
        self._kv[key] = (value, exp)

    async def incr(self, key: str) -> int:
        cur = await self.get(key)
        nxt = int(cur) + 1 if cur is not None else 1
        exp = self._kv[key][1] if key in self._kv else None
        self._kv[key] = (str(nxt), exp)
        return nxt

    async def expire(self, key: str, seconds: int) -> None:
        item = self._kv.get(key)
        if item:
            self._kv[key] = (item[0], time.time() + seconds)

    async def zadd(self, key: str, mapping: dict[str, float]) -> None:
        zset = self._zsets.setdefault(key, {})
        for member, score in mapping.items():
            zset[member] = float(score)

    async def zrevrange(
        self, key: str, start: int, stop: int, withscores: bool = False
    ) -> list[Any]:
        zset = self._zsets.get(key, {})
        ordered = sorted(zset.items(), key=lambda kv: (-kv[1], kv[0]))
        sliced = ordered[start : stop + 1 if stop >= 0 else None]
        if withscores:
            return sliced
        return [m for m, _ in sliced]

    async def ping(self) -> bool:
        return True

    async def aclose(self) -> None:
        return None


_client: Any = MemoryStore()


async def init_redis() -> None:
    global _client
    url = settings.REDIS_URL
    if not url or url.startswith("memory://"):
        _client = MemoryStore()
        log.info("cache_backend", mode="memory")
        return
    try:
        import redis.asyncio as aioredis

        candidate = aioredis.from_url(url, decode_responses=True)
        await candidate.ping()
        _client = candidate
        log.info("cache_backend", mode="redis", url=url)
    except Exception as exc:  # noqa: BLE001
        log.warning("redis_unavailable_fallback_memory", error=str(exc))
        _client = MemoryStore()


async def close_redis() -> None:
    await _client.aclose()


def get_redis() -> Any:
    return _client
