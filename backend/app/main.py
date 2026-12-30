from __future__ import annotations

from contextlib import asynccontextmanager
from pathlib import Path

import structlog
from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.staticfiles import StaticFiles

from app.api import auth, game, social
from app.core.config import settings
from app.core.db import close_db, init_db
from app.core.redis import close_redis, init_redis
from app.ws.router import router as ws_router

log = structlog.get_logger()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    log.info("startup", env=settings.ENV, base_path=settings.BASE_PATH)
    await init_db()
    await init_redis()
    yield
    await close_redis()
    await close_db()
    log.info("shutdown")


app = FastAPI(
    title="Social Empires API",
    version="2.0.0",
    docs_url="/api/docs",
    openapi_url="/api/openapi.json",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        settings.PUBLIC_URL,
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=settings.ALLOWED_HOSTS)


@app.middleware("http")
async def security_headers(request: Request, call_next) -> Response:
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    return response


app.include_router(auth.router, prefix="/api/auth", tags=["auth"])
app.include_router(game.router, prefix="/api/game", tags=["game"])
app.include_router(social.router, prefix="/api/social", tags=["social"])
app.include_router(ws_router, prefix="/ws", tags=["ws"])

# Serve original PNG/JPG thumbnails and MP3 music cleanly during dev or when mounted
_repo_assets = Path(settings.REPO_ROOT) / "assets"
if (_repo_assets / "buildingthumbs").is_dir():
    app.mount(
        f"{settings.BASE_PATH}/assets/buildingthumbs",
        StaticFiles(directory=str(_repo_assets / "buildingthumbs")),
        name="buildingthumbs",
    )
if (_repo_assets / "music").is_dir():
    app.mount(
        f"{settings.BASE_PATH}/assets/music",
        StaticFiles(directory=str(_repo_assets / "music")),
        name="music",
    )


@app.get("/api/health")
@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok", "version": "2.0.0"}
