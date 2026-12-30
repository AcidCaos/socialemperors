from __future__ import annotations

import json

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.db import get_session
from app.core.rate_limit import check_rate_limit
from app.core.security import (
    ACCESS_COOKIE,
    REFRESH_COOKIE,
    create_token,
    decode_token,
    get_current_user,
    hash_password,
    verify_password,
)
from app.models.entities import User, Village
from app.schemas.api import AuthResponse, LoginRequest, RegisterRequest, UserPublic
from app.services.catalog import build_starter_items

router = APIRouter()


def _set_auth_cookies(response: Response, access_token: str, refresh_token: str) -> None:
    response.set_cookie(
        ACCESS_COOKIE,
        access_token,
        httponly=True,
        samesite="lax",
        secure=settings.SECURE_COOKIES,
        max_age=settings.JWT_EXPIRE_MIN * 60,
        path="/",
    )
    response.set_cookie(
        REFRESH_COOKIE,
        refresh_token,
        httponly=True,
        samesite="lax",
        secure=settings.SECURE_COOKIES,
        max_age=settings.JWT_REFRESH_EXPIRE_MIN * 60,
        path="/api/auth",
    )


def _to_public(user: User) -> UserPublic:
    return UserPublic(
        id=user.id,
        username=user.username,
        email=user.email,
        is_admin=user.is_admin,
        trophies=user.trophies,
    )


@router.post("/register", response_model=AuthResponse, status_code=status.HTTP_201_CREATED)
async def register(
    payload: RegisterRequest,
    request: Request,
    response: Response,
    session: AsyncSession = Depends(get_session),
) -> AuthResponse:
    await check_rate_limit(request, scope="auth", limit=30)
    username = payload.username.strip()
    email = payload.email.strip().lower() if payload.email else None

    conds = [User.username == username]
    if email:
        conds.append(User.email == email)
    existing = await session.execute(select(User).where(or_(*conds)))
    if existing.scalar_one_or_none():
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Username or email already registered",
        )

    user = User(
        username=username,
        email=email,
        password_hash=hash_password(payload.password),
    )
    session.add(user)
    await session.flush()

    village = Village(
        user_id=user.id,
        name=f"Imperio de {username}",
        level=1,
        xp=0,
        gold=800,
        wood=500,
        stone=300,
        food=350,
        cash=25,
        expansions=1,
        items_json=json.dumps(build_starter_items()),
        completed_missions_json="[]",
    )
    session.add(village)
    await session.commit()

    access = create_token(user.id, "access", {"username": user.username})
    refresh = create_token(user.id, "refresh")
    _set_auth_cookies(response, access, refresh)
    return AuthResponse(access_token=access, user=_to_public(user))


@router.post("/login", response_model=AuthResponse)
async def login(
    payload: LoginRequest,
    request: Request,
    response: Response,
    session: AsyncSession = Depends(get_session),
) -> AuthResponse:
    await check_rate_limit(request, scope="auth", limit=30)
    ident = payload.username.strip()
    result = await session.execute(
        select(User).where(or_(User.username == ident, User.email == ident.lower()))
    )
    user = result.scalar_one_or_none()
    if user is None or user.disabled or not verify_password(payload.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid credentials",
        )
    access = create_token(user.id, "access", {"username": user.username})
    refresh = create_token(user.id, "refresh")
    _set_auth_cookies(response, access, refresh)
    return AuthResponse(access_token=access, user=_to_public(user))


@router.post("/refresh", response_model=AuthResponse)
async def refresh_token(
    request: Request,
    response: Response,
    session: AsyncSession = Depends(get_session),
) -> AuthResponse:
    token = request.cookies.get(REFRESH_COOKIE)
    if not token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Missing refresh token")
    payload = decode_token(token)
    if payload.get("type") != "refresh":
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token type")
    result = await session.execute(select(User).where(User.id == payload.get("sub")))
    user = result.scalar_one_or_none()
    if user is None or user.disabled:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found")
    access = create_token(user.id, "access", {"username": user.username})
    refresh = create_token(user.id, "refresh")
    _set_auth_cookies(response, access, refresh)
    return AuthResponse(access_token=access, user=_to_public(user))


@router.post("/logout")
async def logout(response: Response) -> dict[str, bool]:
    response.delete_cookie(ACCESS_COOKIE, path="/")
    response.delete_cookie(REFRESH_COOKIE, path="/api/auth")
    return {"ok": True}


@router.get("/me", response_model=UserPublic)
async def me(user: User = Depends(get_current_user)) -> UserPublic:
    return _to_public(user)
