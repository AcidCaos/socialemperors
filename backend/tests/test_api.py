from __future__ import annotations

import pytest
from httpx import ASGITransport, AsyncClient

from app.core.db import Base, configure_database, engine, init_db
from app.main import app


@pytest.fixture
async def client(tmp_path):
    db_file = tmp_path / "test_se.db"
    configure_database(f"sqlite+aiosqlite:///{db_file}")
    await init_db()
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver") as ac:
        yield ac
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)


async def _register(client: AsyncClient, username: str, password: str = "secret123") -> dict:
    res = await client.post(
        "/api/auth/register",
        json={"username": username, "password": password, "email": f"{username}@example.com"},
    )
    assert res.status_code == 201, res.text
    return res.json()


async def test_health(client: AsyncClient):
    res = await client.get("/api/health")
    assert res.status_code == 200
    assert res.json()["status"] == "ok"


async def test_auth_and_village_lifecycle(client: AsyncClient):
    auth = await _register(client, "emperor1")
    token = auth["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    me = await client.get("/api/auth/me", headers=headers)
    assert me.status_code == 200
    assert me.json()["username"] == "emperor1"

    state_res = await client.get("/api/game/state", headers=headers)
    assert state_res.status_code == 200
    state = state_res.json()
    assert state["gold"] == 800
    assert len(state["items"]) > 0

    # Place a House I (id=1, cost=30 wood)
    place = await client.post(
        "/api/game/command",
        headers=headers,
        json={"type": "place", "payload": {"itemId": 1, "x": 45, "y": 45}},
    )
    assert place.status_code == 200
    placed_state = place.json()
    assert placed_state["wood"] == 470
    assert len(placed_state["items"]) == len(state["items"]) + 1

    # Train a Villager (id=500, cost=50 food)
    train = await client.post(
        "/api/game/command",
        headers=headers,
        json={"type": "train", "payload": {"itemId": 500, "x": 48, "y": 48}},
    )
    assert train.status_code == 200
    assert train.json()["food"] == 300

    # Town Hall (id=26) cannot be sold
    town_hall = next(it for it in placed_state["items"] if it["itemId"] == 26)
    sell_th = await client.post(
        "/api/game/command",
        headers=headers,
        json={"type": "sell", "payload": {"uid": town_hall["uid"]}},
    )
    assert sell_th.status_code == 400


async def test_social_pvp_alliance_and_leaderboard(client: AsyncClient):
    a1 = await _register(client, "alpha_king")
    a2 = await _register(client, "beta_lord")
    h1 = {"Authorization": f"Bearer {a1['access_token']}"}
    h2 = {"Authorization": f"Bearer {a2['access_token']}"}

    # Friend request & accept
    fr = await client.post("/api/social/friends/request", headers=h1, json={"username": "beta_lord"})
    assert fr.status_code == 200
    resp = await client.post(
        "/api/social/friends/respond",
        headers=h2,
        json={"friendship_id": fr.json()["id"], "accept": True},
    )
    assert resp.status_code == 200
    assert resp.json()["status"] == "accepted"

    # Gift send & claim
    gift = await client.post(
        "/api/social/gifts/send",
        headers=h1,
        json={"recipient_id": a2["user"]["id"], "resource_type": "gold", "amount": 150},
    )
    assert gift.status_code == 200
    claim = await client.post(f"/api/social/gifts/{gift.json()['id']}/claim", headers=h2)
    assert claim.status_code == 200
    assert claim.json()["amount"] == 150

    # Alliance create & join
    al = await client.post(
        "/api/social/alliances",
        headers=h1,
        json={"name": "Orden Solar", "tag": "SOL", "description": "Alianza de prueba"},
    )
    assert al.status_code == 201
    join = await client.post(f"/api/social/alliances/{al.json()['id']}/join", headers=h2)
    assert join.status_code == 200

    # PvP attack
    pvp = await client.post(
        "/api/social/pvp/attack",
        headers=h1,
        json={"defender_id": a2["user"]["id"]},
    )
    assert pvp.status_code == 200
    assert "victory" in pvp.json()["report"]

    # Leaderboard
    lb = await client.get("/api/social/leaderboards?category=trophies")
    assert lb.status_code == 200
    assert len(lb.json()["entries"]) == 2
