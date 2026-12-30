from __future__ import annotations

import json
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import desc, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_session
from app.core.redis import get_redis
from app.core.security import get_current_user
from app.models.entities import (
    Alliance,
    AllianceMember,
    Attack,
    ChatMessage,
    Friendship,
    Gift,
    Notification,
    User,
    Village,
)
from app.schemas.api import (
    AllianceCreatePayload,
    FriendRequestPayload,
    FriendRespondPayload,
    GiftSendPayload,
    PvpAttackPayload,
)
from app.services.battle import simulate_battle

router = APIRouter()


@router.get("/neighbors")
async def list_neighbors(
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    users_res = await session.execute(
        select(User, Village)
        .join(Village, Village.user_id == User.id)
        .where(User.id != user.id, User.disabled.is_(False))
        .limit(50)
    )
    fr_res = await session.execute(
        select(Friendship).where(
            or_(Friendship.requester_id == user.id, Friendship.addressee_id == user.id)
        )
    )
    friend_status: dict[str, tuple[str, str]] = {}
    for fr in fr_res.scalars():
        other = fr.addressee_id if fr.requester_id == user.id else fr.requester_id
        friend_status[other] = (fr.id, fr.status)

    neighbors = []
    for u, v in users_res.all():
        fid, fstatus = friend_status.get(u.id, ("", "none"))
        neighbors.append(
            {
                "id": u.id,
                "username": u.username,
                "villageName": v.name,
                "level": v.level,
                "trophies": u.trophies,
                "friendshipId": fid,
                "friendshipStatus": fstatus,
            }
        )
    return {"neighbors": neighbors}


@router.post("/friends/request")
async def send_friend_request(
    payload: FriendRequestPayload,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    target_res = await session.execute(
        select(User).where(User.username == payload.username.strip())
    )
    target = target_res.scalar_one_or_none()
    if not target or target.id == user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Player not found")

    existing = await session.execute(
        select(Friendship).where(
            or_(
                (Friendship.requester_id == user.id) & (Friendship.addressee_id == target.id),
                (Friendship.requester_id == target.id) & (Friendship.addressee_id == user.id),
            )
        )
    )
    if existing.scalar_one_or_none():
        raise HTTPException(status.HTTP_409_CONFLICT, "Friendship already exists")

    fr = Friendship(requester_id=user.id, addressee_id=target.id, status="pending")
    session.add(fr)
    session.add(
        Notification(
            user_id=target.id,
            kind="friend_request",
            title="Nueva solicitud de vecino",
            body=f"{user.username} quiere ser tu vecino.",
        )
    )
    await session.commit()
    return {"id": fr.id, "status": fr.status}


@router.post("/friends/respond")
async def respond_friend_request(
    payload: FriendRespondPayload,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    res = await session.execute(
        select(Friendship).where(
            Friendship.id == payload.friendship_id,
            Friendship.addressee_id == user.id,
        )
    )
    fr = res.scalar_one_or_none()
    if not fr:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Request not found")
    fr.status = "accepted" if payload.accept else "rejected"
    await session.commit()
    return {"id": fr.id, "status": fr.status}


@router.get("/visit/{target_id}")
async def visit_village(
    target_id: str,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    res = await session.execute(
        select(User, Village)
        .join(Village, Village.user_id == User.id)
        .where(User.id == target_id)
    )
    row = res.one_or_none()
    if not row:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Village not found")
    u, v = row
    return {
        "userId": u.id,
        "username": u.username,
        "name": v.name,
        "level": v.level,
        "trophies": u.trophies,
        "items": json.loads(v.items_json or "[]"),
    }


@router.post("/gifts/send")
async def send_gift(
    payload: GiftSendPayload,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    if payload.recipient_id == user.id:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Cannot gift yourself")
    gift = Gift(
        sender_id=user.id,
        recipient_id=payload.recipient_id,
        resource_type=payload.resource_type,
        amount=payload.amount,
    )
    session.add(gift)
    session.add(
        Notification(
            user_id=payload.recipient_id,
            kind="gift",
            title="Has recibido un regalo",
            body=f"{user.username} te envió {payload.amount} de {payload.resource_type}.",
        )
    )
    await session.commit()
    return {"id": gift.id, "ok": True}


@router.get("/gifts/inbox")
async def list_gifts(
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    res = await session.execute(
        select(Gift).where(Gift.recipient_id == user.id, Gift.claimed.is_(False))
    )
    gifts = [
        {
            "id": g.id,
            "senderId": g.sender_id,
            "resourceType": g.resource_type,
            "amount": g.amount,
        }
        for g in res.scalars()
    ]
    return {"gifts": gifts}


@router.post("/gifts/{gift_id}/claim")
async def claim_gift(
    gift_id: str,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    g_res = await session.execute(
        select(Gift).where(Gift.id == gift_id, Gift.recipient_id == user.id, Gift.claimed.is_(False))
    )
    gift = g_res.scalar_one_or_none()
    if not gift:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Gift not found")
    v_res = await session.execute(select(Village).where(Village.user_id == user.id))
    village = v_res.scalar_one_or_none()
    if village is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Village not found")
    field = gift.resource_type if gift.resource_type in {"gold", "wood", "stone", "food"} else "gold"
    setattr(village, field, getattr(village, field) + gift.amount)
    gift.claimed = True
    await session.commit()
    return {"ok": True, "resourceType": field, "amount": gift.amount}


@router.post("/pvp/attack")
async def pvp_attack(
    payload: PvpAttackPayload,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    if payload.defender_id == user.id:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Cannot attack yourself")

    atk_v_res = await session.execute(select(Village).where(Village.user_id == user.id))
    def_u_res = await session.execute(select(User).where(User.id == payload.defender_id))
    def_v_res = await session.execute(select(Village).where(Village.user_id == payload.defender_id))
    atk_v = atk_v_res.scalar_one_or_none()
    def_u = def_u_res.scalar_one_or_none()
    def_v = def_v_res.scalar_one_or_none()
    if not atk_v or not def_u or not def_v:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Target village not found")

    report = simulate_battle(
        json.loads(atk_v.items_json or "[]"),
        json.loads(def_v.items_json or "[]"),
        seed=f"{user.id}:{def_u.id}:{atk_v.version}:{def_v.version}",
    )

    atk_v.gold += report["loot_gold"]
    atk_v.xp += report["loot_xp"]
    user.trophies = max(0, user.trophies + report["trophy_delta"])
    if report["victory"]:
        def_u.trophies = max(0, def_u.trophies - max(5, report["trophy_delta"] // 2))

    attack = Attack(
        attacker_id=user.id,
        defender_id=def_u.id,
        victory=report["victory"],
        attacker_power=report["attacker_power"],
        defender_power=report["defender_power"],
        loot_gold=report["loot_gold"],
        loot_xp=report["loot_xp"],
        summary_json=json.dumps(report),
    )
    session.add(attack)
    session.add(
        Notification(
            user_id=def_u.id,
            kind="pvp_defense",
            title="¡Tu imperio fue atacado!",
            body=f"{user.username} {'venció' if report['victory'] else 'falló'} el asalto.",
        )
    )
    await session.commit()

    redis = get_redis()
    await redis.zadd("lb:trophies", {user.username: float(user.trophies), def_u.username: float(def_u.trophies)})
    return {"attackId": attack.id, "defender": def_u.username, "report": report}


@router.get("/pvp/history")
async def pvp_history(
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    res = await session.execute(
        select(Attack)
        .where(or_(Attack.attacker_id == user.id, Attack.defender_id == user.id))
        .order_by(desc(Attack.created_at))
        .limit(30)
    )
    history = [
        {
            "id": a.id,
            "attackerId": a.attacker_id,
            "defenderId": a.defender_id,
            "victory": a.victory,
            "attackerPower": a.attacker_power,
            "defenderPower": a.defender_power,
            "lootGold": a.loot_gold,
            "lootXp": a.loot_xp,
            "createdAt": a.created_at.isoformat() if a.created_at else "",
        }
        for a in res.scalars()
    ]
    return {"history": history}


@router.get("/leaderboards")
async def leaderboards(
    category: str = Query(default="level", pattern="^(level|gold|trophies)$"),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    if category == "trophies":
        res = await session.execute(
            select(User.username, User.trophies, Village.level)
            .join(Village, Village.user_id == User.id)
            .order_by(desc(User.trophies), desc(Village.level))
            .limit(25)
        )
        rows = [{"username": r[0], "score": r[1], "level": r[2]} for r in res.all()]
    elif category == "gold":
        res = await session.execute(
            select(User.username, Village.gold, Village.level)
            .join(Village, Village.user_id == User.id)
            .order_by(desc(Village.gold))
            .limit(25)
        )
        rows = [{"username": r[0], "score": r[1], "level": r[2]} for r in res.all()]
    else:
        res = await session.execute(
            select(User.username, Village.level, Village.xp)
            .join(Village, Village.user_id == User.id)
            .order_by(desc(Village.level), desc(Village.xp))
            .limit(25)
        )
        rows = [{"username": r[0], "score": r[1], "xp": r[2]} for r in res.all()]
    return {"category": category, "entries": rows}


@router.get("/alliances")
async def list_alliances(session: AsyncSession = Depends(get_session)) -> dict[str, Any]:
    res = await session.execute(select(Alliance).order_by(desc(Alliance.created_at)).limit(30))
    return {
        "alliances": [
            {"id": a.id, "name": a.name, "tag": a.tag, "description": a.description}
            for a in res.scalars()
        ]
    }


@router.post("/alliances", status_code=status.HTTP_201_CREATED)
async def create_alliance(
    payload: AllianceCreatePayload,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    exists = await session.execute(
        select(Alliance).where(or_(Alliance.name == payload.name, Alliance.tag == payload.tag))
    )
    if exists.scalar_one_or_none():
        raise HTTPException(status.HTTP_409_CONFLICT, "Alliance name or tag already taken")
    alliance = Alliance(
        name=payload.name.strip(),
        tag=payload.tag.strip().upper(),
        description=payload.description.strip(),
        leader_id=user.id,
    )
    session.add(alliance)
    await session.flush()
    session.add(AllianceMember(alliance_id=alliance.id, user_id=user.id, role="leader"))
    await session.commit()
    return {"id": alliance.id, "name": alliance.name, "tag": alliance.tag}


@router.post("/alliances/{alliance_id}/join")
async def join_alliance(
    alliance_id: str,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    a_res = await session.execute(select(Alliance).where(Alliance.id == alliance_id))
    if not a_res.scalar_one_or_none():
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Alliance not found")
    m_res = await session.execute(
        select(AllianceMember).where(
            AllianceMember.alliance_id == alliance_id, AllianceMember.user_id == user.id
        )
    )
    if m_res.scalar_one_or_none():
        return {"ok": True, "alreadyMember": True}
    session.add(AllianceMember(alliance_id=alliance_id, user_id=user.id, role="member"))
    await session.commit()
    return {"ok": True, "allianceId": alliance_id}


@router.get("/chat/history")
async def chat_history(
    channel: str = Query(default="global", max_length=64),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    res = await session.execute(
        select(ChatMessage)
        .where(ChatMessage.channel == channel)
        .order_by(desc(ChatMessage.created_at))
        .limit(50)
    )
    msgs = [
        {
            "id": m.id,
            "channel": m.channel,
            "sender": m.sender_name,
            "body": m.body,
            "createdAt": m.created_at.isoformat() if m.created_at else "",
        }
        for m in reversed(list(res.scalars()))
    ]
    return {"channel": channel, "messages": msgs}


@router.get("/notifications")
async def get_notifications(
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    res = await session.execute(
        select(Notification)
        .where(Notification.user_id == user.id)
        .order_by(desc(Notification.created_at))
        .limit(30)
    )
    return {
        "notifications": [
            {
                "id": n.id,
                "kind": n.kind,
                "title": n.title,
                "body": n.body,
                "read": n.read,
                "createdAt": n.created_at.isoformat() if n.created_at else "",
            }
            for n in res.scalars()
        ]
    }
