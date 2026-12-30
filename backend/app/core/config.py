from __future__ import annotations

from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    ENV: str = "development"
    PUBLIC_URL: str = "https://socialempires.duckdns.org"
    ALLOWED_HOSTS: list[str] = [
        "socialempires.duckdns.org",
        "127.0.0.1",
        "localhost",
        "testserver",
    ]
    BASE_PATH: str = "/html5"

    # Supports postgresql+asyncpg://... in OCI prod and sqlite+aiosqlite:///... locally
    DATABASE_URL: str = "sqlite+aiosqlite:///./socialempires_v2.db"
    REDIS_URL: str = "memory://"

    JWT_SECRET: str = "dev-only-change-in-production-openssl-rand-hex-32"
    JWT_ALG: str = "HS256"
    JWT_EXPIRE_MIN: int = 60 * 24 * 7  # 7 days
    JWT_REFRESH_EXPIRE_MIN: int = 60 * 24 * 30  # 30 days
    SECURE_COOKIES: bool = False

    RATE_LIMIT_PER_MIN: int = 120
    REPO_ROOT: str = str(Path(__file__).resolve().parents[3])


settings = Settings()
