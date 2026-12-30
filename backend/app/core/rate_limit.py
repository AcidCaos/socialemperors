from __future__ import annotations

import time

from fastapi import HTTPException, Request, status

from app.core.config import settings
from app.core.redis import get_redis


async def check_rate_limit(request: Request, scope: str = "global", limit: int | None = None) -> None:
    max_req = limit if limit is not None else settings.RATE_LIMIT_PER_MIN
    client_ip = request.client.host if request.client else "unknown"
    window = int(time.time() // 60)
    key = f"rl:{scope}:{client_ip}:{window}"
    redis = get_redis()
    count = await redis.incr(key)
    if count == 1:
        await redis.expire(key, 65)
    if count > max_req:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Rate limit exceeded",
        )
