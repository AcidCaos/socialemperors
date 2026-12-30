from __future__ import annotations

import json
import uuid
from functools import lru_cache
from pathlib import Path
from typing import Any

from app.core.config import settings


def _assets_dir() -> Path:
    return Path(settings.REPO_ROOT) / "client" / "public" / "assets"


@lru_cache(maxsize=1)
def load_catalog() -> dict[str, Any]:
    path = _assets_dir() / "catalog.json"
    if not path.exists():
        return {"items": [], "categories": [], "missions": [], "magics": [], "levels": []}
    return json.loads(path.read_text(encoding="utf-8"))


@lru_cache(maxsize=1)
def get_items_map() -> dict[int, dict[str, Any]]:
    return {int(item["id"]): item for item in load_catalog().get("items", [])}


@lru_cache(maxsize=1)
def get_missions_map() -> dict[int, dict[str, Any]]:
    return {int(m["id"]): m for m in load_catalog().get("missions", [])}


@lru_cache(maxsize=1)
def load_quests() -> list[dict[str, Any]]:
    path = _assets_dir() / "quests.json"
    if not path.exists():
        return []
    return json.loads(path.read_text(encoding="utf-8"))


def build_starter_items() -> list[dict[str, Any]]:
    """Build normalized entity list from the original initial.json village."""
    path = _assets_dir() / "initial_village.json"
    if path.exists():
        raw = json.loads(path.read_text(encoding="utf-8"))
        maps = raw.get("maps", [])
        raw_items = maps[0].get("items", []) if maps else []
        entities: list[dict[str, Any]] = []
        items_map = get_items_map()
        for entry in raw_items:
            if not isinstance(entry, list) or len(entry) < 3:
                continue
            item_id = int(entry[0])
            x, y = int(entry[1]), int(entry[2])
            orientation = int(entry[3]) if len(entry) > 3 else 0
            meta = items_map.get(item_id, {})
            entities.append(
                {
                    "uid": f"init-{uuid.uuid4().hex[:8]}",
                    "itemId": item_id,
                    "x": max(0, min(99, x)),
                    "y": max(0, min(99, y)),
                    "orientation": orientation % 4,
                    "level": 1,
                    "hp": int(meta.get("life", 200)),
                    "lastCollect": 0,
                }
            )
        if entities:
            return entities

    # Minimal fallback if assets aren't present
    return [
        {"uid": "town-hall-1", "itemId": 26, "x": 50, "y": 50, "orientation": 0, "level": 1, "hp": 1000, "lastCollect": 0},
        {"uid": "house-1", "itemId": 1, "x": 46, "y": 50, "orientation": 0, "level": 1, "hp": 180, "lastCollect": 0},
        {"uid": "tree-1", "itemId": 19, "x": 54, "y": 48, "orientation": 0, "level": 1, "hp": 50, "lastCollect": 0},
    ]
