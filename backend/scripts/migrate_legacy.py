#!/usr/bin/env python3
"""Migrate legacy Social Empires SQLite accounts & saves to the v2 FastAPI schema.

Usage:
    python scripts/migrate_legacy.py --legacy-db ../socialempires.db
"""

from __future__ import annotations

import argparse
import asyncio
import json
import sqlite3
import uuid
from pathlib import Path
from typing import Any

from sqlalchemy import select

from app.core.db import async_session_factory, init_db
from app.models.entities import User, Village


def _convert_legacy_items(raw_items: list[Any]) -> list[dict[str, Any]]:
    converted: list[dict[str, Any]] = []
    for entry in raw_items:
        if isinstance(entry, list) and len(entry) >= 3:
            converted.append(
                {
                    "uid": f"mig-{uuid.uuid4().hex[:8]}",
                    "itemId": int(entry[0]),
                    "x": max(0, min(99, int(entry[1]))),
                    "y": max(0, min(99, int(entry[2]))),
                    "orientation": int(entry[3]) % 4 if len(entry) > 3 else 0,
                    "level": max(1, int(entry[5]) + 1) if len(entry) > 5 else 1,
                    "hp": 200,
                    "lastCollect": 0,
                }
            )
    return converted


async def migrate(legacy_db_path: Path, dry_run: bool = False) -> tuple[int, int]:
    if not legacy_db_path.exists():
        raise FileNotFoundError(f"Legacy database not found: {legacy_db_path}")

    conn = sqlite3.connect(str(legacy_db_path))
    conn.row_factory = sqlite3.Row
    accounts = conn.execute("SELECT user_id, username, password_hash, email, is_admin, disabled FROM accounts").fetchall()
    saves_map = {
        row["user_id"]: row["payload"]
        for row in conn.execute("SELECT user_id, payload FROM game_saves").fetchall()
    }
    conn.close()

    if dry_run:
        return len(accounts), len(saves_map)

    await init_db()
    imported_users = 0
    imported_villages = 0

    async with async_session_factory() as session:
        for acc in accounts:
            exists = await session.execute(select(User).where(User.id == str(acc["user_id"])))
            if exists.scalar_one_or_none():
                continue
            user = User(
                id=str(acc["user_id"]),
                username=str(acc["username"]),
                password_hash=str(acc["password_hash"]),
                email=str(acc["email"]).lower() if acc["email"] else None,
                is_admin=bool(acc["is_admin"]),
                disabled=bool(acc["disabled"]),
            )
            session.add(user)
            imported_users += 1

            raw_save = saves_map.get(acc["user_id"])
            if raw_save:
                save_data = json.loads(raw_save)
                maps = save_data.get("maps", [])
                m = maps[0] if maps else {}
                pinfo = save_data.get("playerInfo", {})
                village = Village(
                    user_id=user.id,
                    name=(pinfo.get("map_names") or [f"Imperio de {user.username}"])[0],
                    level=max(1, int(m.get("level", 1))),
                    xp=max(0, int(m.get("xp", 0))),
                    gold=max(0, int(m.get("coins", 500))),
                    wood=max(0, int(m.get("wood", 300))),
                    stone=max(0, int(m.get("stone", 200))),
                    food=max(0, int(m.get("food", 200))),
                    cash=max(0, int(pinfo.get("cash", 0))),
                    expansions=max(1, min(8, int(m.get("expansions", 1)))),
                    items_json=json.dumps(_convert_legacy_items(m.get("items", []))),
                    completed_missions_json="[]",
                )
                session.add(village)
                imported_villages += 1
        await session.commit()

    return imported_users, imported_villages


def main() -> None:
    parser = argparse.ArgumentParser(description="Migrate legacy Social Empires DB to v2 schema")
    parser.add_argument("--legacy-db", type=Path, required=True)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    users, villages = asyncio.run(migrate(args.legacy_db, dry_run=args.dry_run))
    mode = "DRY RUN" if args.dry_run else "MIGRATED"
    print(f"[{mode}] accounts={users}, villages={villages}")


if __name__ == "__main__":
    main()
