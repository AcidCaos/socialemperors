from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field


class RegisterRequest(BaseModel):
    username: str = Field(min_length=3, max_length=32, pattern=r"^[a-zA-Z0-9_-]+$")
    password: str = Field(min_length=6, max_length=128)
    email: str | None = Field(default=None, max_length=120)


class LoginRequest(BaseModel):
    username: str = Field(min_length=1, max_length=120)
    password: str = Field(min_length=1, max_length=128)


class UserPublic(BaseModel):
    id: str
    username: str
    email: str | None = None
    is_admin: bool = False
    trophies: int = 0


class AuthResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserPublic


class VillageEntity(BaseModel):
    uid: str
    itemId: int
    x: int = Field(ge=0, le=99)
    y: int = Field(ge=0, le=99)
    orientation: int = Field(default=0, ge=0, le=3)
    level: int = Field(default=1, ge=1)
    hp: int | None = None
    lastCollect: float = 0


class VillageState(BaseModel):
    userId: str
    name: str
    level: int
    xp: int
    gold: int
    wood: int
    stone: int
    food: int
    cash: int
    expansions: int
    trophies: int = 0
    version: int
    items: list[dict[str, Any]]
    completedMissions: list[int]


class GameCommandRequest(BaseModel):
    type: Literal[
        "place",
        "move",
        "collect",
        "sell",
        "upgrade",
        "train",
        "complete_mission",
        "expand",
        "rename",
    ]
    payload: dict[str, Any] = Field(default_factory=dict)


class NpcAttackRequest(BaseModel):
    quest_id: str
    unit_uids: list[str] = Field(default_factory=list)


class FriendRequestPayload(BaseModel):
    username: str = Field(min_length=1, max_length=48)


class FriendRespondPayload(BaseModel):
    friendship_id: str
    accept: bool


class GiftSendPayload(BaseModel):
    recipient_id: str
    resource_type: Literal["gold", "wood", "stone", "food"] = "gold"
    amount: int = Field(default=100, ge=10, le=500)


class AllianceCreatePayload(BaseModel):
    name: str = Field(min_length=3, max_length=48)
    tag: str = Field(min_length=2, max_length=6, pattern=r"^[A-Z0-9]+$")
    description: str = Field(default="", max_length=280)


class PvpAttackPayload(BaseModel):
    defender_id: str
