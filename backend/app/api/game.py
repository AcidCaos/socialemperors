from __future__ import annotations

import json
import time
import uuid
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_session
from app.core.rate_limit import check_rate_limit
from app.core.redis import get_redis
from app.core.security import get_current_user
from app.models.entities import User, Village
from app.schemas.api import GameCommandRequest, NpcAttackRequest, VillageState
from app.services.battle import simulate_battle
from app.services.catalog import (
    build_starter_items,
    get_items_map,
    get_missions_map,
    load_catalog,
    load_quests,
)

router = APIRouter()

PROTECTED_TOWN_HALL_IDS = {26, 27, 28, 29, 30}
RESOURCE_MAP = {"g": "gold", "w": "wood", "s": "stone", "f": "food", "c": "cash"}


def _serialize_village(user: User, village: Village) -> VillageState:
    return VillageState(
        userId=user.id,
        name=village.name,
        level=village.level,
        xp=village.xp,
        gold=village.gold,
        wood=village.wood,
        stone=village.stone,
        food=village.food,
        cash=village.cash,
        expansions=village.expansions,
        trophies=user.trophies,
        version=village.version,
        items=json.loads(village.items_json or "[]"),
        completedMissions=json.loads(village.completed_missions_json or "[]"),
    )


def _add_xp(village: Village, amount: int) -> None:
    village.xp += max(0, amount)
    while village.xp >= village.level * 150:
        village.xp -= village.level * 150
        village.level += 1
        village.gold += 100
        village.cash += 2


async def _get_or_create_village(session: AsyncSession, user: User) -> Village:
    result = await session.execute(select(Village).where(Village.user_id == user.id))
    village = result.scalar_one_or_none()
    if village is None:
        village = Village(
            user_id=user.id,
            name=f"Imperio de {user.username}",
            gold=800,
            wood=500,
            stone=300,
            food=350,
            cash=25,
            items_json=json.dumps(build_starter_items()),
            completed_missions_json="[]",
        )
        session.add(village)
        await session.commit()
    return village


async def _sync_leaderboard(user: User, village: Village) -> None:
    redis = get_redis()
    await redis.zadd("lb:level", {user.username: float(village.level * 10000 + village.xp)})
    await redis.zadd("lb:gold", {user.username: float(village.gold)})
    await redis.zadd("lb:trophies", {user.username: float(user.trophies)})


@router.get("/catalog")
async def get_catalog() -> dict[str, Any]:
    return load_catalog()


@router.get("/quests")
async def get_quests() -> list[dict[str, Any]]:
    return load_quests()


@router.get("/state", response_model=VillageState)
async def get_state(
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> VillageState:
    village = await _get_or_create_village(session, user)
    return _serialize_village(user, village)


@router.post("/command", response_model=VillageState)
async def execute_command(
    cmd: GameCommandRequest,
    request: Request,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> VillageState:
    await check_rate_limit(request, scope="cmd", limit=180)
    village = await _get_or_create_village(session, user)
    items: list[dict[str, Any]] = json.loads(village.items_json or "[]")
    completed: list[int] = json.loads(village.completed_missions_json or "[]")
    items_map = get_items_map()
    p = cmd.payload
    now = time.time()

    if cmd.type == "place":
        item_id = int(p.get("itemId", 0))
        x = int(p.get("x", 50))
        y = int(p.get("y", 50))
        meta = items_map.get(item_id)
        if not meta:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Unknown itemId")
        if not (0 <= x <= 99 and 0 <= y <= 99):
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Coordinates out of bounds")
        cost = int(meta.get("cost", 0))
        res_field = RESOURCE_MAP.get(str(meta.get("costType", "g")), "gold")
        if getattr(village, res_field) < cost:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, f"Not enough {res_field}")
        setattr(village, res_field, getattr(village, res_field) - cost)
        items.append(
            {
                "uid": f"ent-{uuid.uuid4().hex[:8]}",
                "itemId": item_id,
                "x": x,
                "y": y,
                "orientation": int(p.get("orientation", 0)) % 4,
                "level": 1,
                "hp": int(meta.get("life", 100)),
                "lastCollect": now,
            }
        )
        _add_xp(village, int(meta.get("xp", 5)))

    elif cmd.type == "train":
        item_id = int(p.get("itemId", 0))
        x = int(p.get("x", 52))
        y = int(p.get("y", 52))
        meta = items_map.get(item_id)
        if not meta or meta.get("type") != "u":
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Invalid unit itemId")
        cost = int(meta.get("cost", 0))
        res_field = RESOURCE_MAP.get(str(meta.get("costType", "f")), "food")
        if getattr(village, res_field) < cost:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, f"Not enough {res_field}")
        setattr(village, res_field, getattr(village, res_field) - cost)
        items.append(
            {
                "uid": f"unit-{uuid.uuid4().hex[:8]}",
                "itemId": item_id,
                "x": max(0, min(99, x)),
                "y": max(0, min(99, y)),
                "orientation": 0,
                "level": 1,
                "hp": int(meta.get("life", 100)),
                "lastCollect": now,
            }
        )
        _add_xp(village, max(5, int(meta.get("xp", 5))))

    elif cmd.type == "move":
        uid = str(p.get("uid", ""))
        x = max(0, min(99, int(p.get("x", 50))))
        y = max(0, min(99, int(p.get("y", 50))))
        found = next((it for it in items if it.get("uid") == uid), None)
        if not found:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Entity not found")
        found["x"] = x
        found["y"] = y
        if "orientation" in p:
            found["orientation"] = int(p["orientation"]) % 4

    elif cmd.type == "collect":
        uid = str(p.get("uid", ""))
        found = next((it for it in items if it.get("uid") == uid), None)
        if not found:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Entity not found")
        meta = items_map.get(int(found["itemId"]), {})
        amount = int(meta.get("collect", 0)) or 25
        res_field = RESOURCE_MAP.get(str(meta.get("collectType", "g")), "gold")
        if res_field == "cash":
            res_field = "gold"
        setattr(village, res_field, getattr(village, res_field) + amount)
        found["lastCollect"] = now
        _add_xp(village, max(2, int(meta.get("collectXp", 2))))

    elif cmd.type == "sell":
        uid = str(p.get("uid", ""))
        idx = next((i for i, it in enumerate(items) if it.get("uid") == uid), None)
        if idx is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Entity not found")
        target = items[idx]
        if int(target["itemId"]) in PROTECTED_TOWN_HALL_IDS:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Town Hall cannot be sold")
        meta = items_map.get(int(target["itemId"]), {})
        refund = max(10, int(meta.get("cost", 20)) // 2)
        village.gold += refund
        items.pop(idx)

    elif cmd.type == "upgrade":
        uid = str(p.get("uid", ""))
        found = next((it for it in items if it.get("uid") == uid), None)
        if not found:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Entity not found")
        meta = items_map.get(int(found["itemId"]), {})
        cost = max(50, int(meta.get("cost", 100)) * int(found.get("level", 1)))
        if village.gold < cost:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Not enough gold")
        village.gold -= cost
        found["level"] = int(found.get("level", 1)) + 1
        found["hp"] = int(found.get("hp", meta.get("life", 100)) * 1.2)
        _add_xp(village, 20)

    elif cmd.type == "complete_mission":
        mission_id = int(p.get("missionId", 0))
        if mission_id not in completed:
            m = get_missions_map().get(mission_id)
            reward = int(m.get("reward", 25)) if m else 25
            completed.append(mission_id)
            village.gold += reward * 10
            _add_xp(village, reward * 2)

    elif cmd.type == "expand":
        cost = 300 * village.expansions
        if village.gold < cost:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Not enough gold to expand")
        village.gold -= cost
        village.expansions = min(8, village.expansions + 1)
        _add_xp(village, 30)

    elif cmd.type == "rename":
        new_name = str(p.get("name", "")).strip()[:60]
        if len(new_name) < 2:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Name too short")
        village.name = new_name

    village.items_json = json.dumps(items)
    village.completed_missions_json = json.dumps(completed)
    village.version += 1
    await session.commit()
    await _sync_leaderboard(user, village)
    return _serialize_village(user, village)


@router.post("/attack-npc")
async def attack_npc(
    req: NpcAttackRequest,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    village = await _get_or_create_village(session, user)
    quests = load_quests()
    quest = next((q for q in quests if q["id"] == req.quest_id), None)
    if not quest:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Quest village not found")

    player_items = json.loads(village.items_json or "[]")
    enemy_items = [
        {"itemId": int(entry[0]), "level": quest.get("level", 1)}
        for entry in quest.get("items", [])
        if isinstance(entry, list) and entry
    ]
    report = simulate_battle(
        player_items,
        enemy_items,
        seed=f"{user.id}:{req.quest_id}:{village.version}",
    )
    village.gold += report["loot_gold"]
    _add_xp(village, report["loot_xp"])
    village.version += 1
    await session.commit()
    await _sync_leaderboard(user, village)
    return {"quest": quest["id"], "report": report, "state": _serialize_village(user, village)}
