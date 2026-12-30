#!/usr/bin/env python3
"""Build the HTML5 game catalog and complete asset inventory for Social Empires.

Reads the original game configuration JSON, Spanish locale, initial/quest
villages, and asset folders to emit compact data bundles consumed by the
native HTML5 TypeScript client and FastAPI backend.
"""

from __future__ import annotations

import json
import re
from collections import Counter
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
CONFIG_PATH = ROOT / "config" / "game_config_20120826.json"
ES_LOCALE_PATH = ROOT / "config" / "locales" / "es.json"
INITIAL_VILLAGE_PATH = ROOT / "villages" / "initial.json"
QUESTS_DIR = ROOT / "villages" / "quests"
THUMBS_DIR = ROOT / "assets" / "buildingthumbs"
IMAGES_DIR = ROOT / "assets" / "images_new"
MUSIC_DIR = ROOT / "assets" / "music"
SPRITES_DIR = ROOT / "assets" / "buildingsprites"
FX_DIR = ROOT / "assets" / "fx"

CLIENT_ASSETS_OUT = ROOT / "client" / "public" / "assets"
INVENTORY_OUT = ROOT / "extracted-assets" / "inventory.json"


def _int(val: Any, default: int = 0) -> int:
    try:
        return int(float(val))
    except (TypeError, ValueError):
        return default


def _float(val: Any, default: float = 0.0) -> float:
    try:
        return float(val)
    except (TypeError, ValueError):
        return default


def _index_thumbs() -> dict[str, str]:
    """Map item id and img_name stems to real filenames in assets/buildingthumbs."""
    by_id: dict[str, str] = {}
    by_stem: dict[str, str] = {}
    for entry in sorted(THUMBS_DIR.iterdir()):
        if not entry.is_file():
            continue
        if entry.suffix.lower() not in {".jpg", ".jpeg", ".png", ".webp"}:
            continue
        name = entry.name
        stem = entry.stem.lower()
        by_stem[stem] = name
        m = re.match(r"^(\d+)_(.+)$", stem)
        if m:
            item_id, suffix = m.group(1), m.group(2)
            # Prefer non-button main thumbnail
            if "button" not in suffix:
                by_id.setdefault(item_id, name)
                by_stem.setdefault(suffix, name)
    return {**{f"stem:{k}": v for k, v in by_stem.items()}, **{f"id:{k}": v for k, v in by_id.items()}}


def _resolve_thumb(item: dict[str, Any], index: dict[str, str]) -> str | None:
    item_id = str(item.get("id", ""))
    img_name = str(item.get("img_name", "")).lower().strip()
    if img_name and f"stem:{img_name}" in index:
        return index[f"stem:{img_name}"]
    if item_id and f"id:{item_id}" in index:
        return index[f"id:{item_id}"]
    if img_name:
        combo = f"stem:{item_id}_{img_name}"
        if combo in index:
            return index[combo]
    return None


def _build_inventory() -> dict[str, Any]:
    asset_dirs = [
        "assets/buildingthumbs",
        "assets/buildingsprites",
        "assets/images_new",
        "assets/fx",
        "assets/flash",
        "assets/music",
        "assets/fonts",
        "assets/externalized",
        "assets/swf",
        "assets/bigbosses",
    ]
    summary: dict[str, Any] = {}
    total_files = 0
    total_bytes = 0
    for rel in asset_dirs:
        p = ROOT / rel
        if not p.exists():
            continue
        exts: Counter[str] = Counter()
        count = 0
        size = 0
        samples: list[str] = []
        for f in sorted(p.rglob("*")):
            if f.is_file():
                count += 1
                size += f.stat().st_size
                exts[f.suffix.lower() or "(no ext)"] += 1
                if len(samples) < 8:
                    samples.append(f.relative_to(ROOT).as_posix())
        total_files += count
        total_bytes += size
        summary[rel] = {
            "files": count,
            "size_mb": round(size / (1024 * 1024), 2),
            "extensions": dict(exts.most_common()),
            "samples": samples,
        }

    return {
        "total_files": total_files,
        "total_size_mb": round(total_bytes / (1024 * 1024), 2),
        "directories": summary,
        "music_tracks": sorted(f.name for f in MUSIC_DIR.glob("*.mp3")),
        "quest_villages": sorted(f.stem for f in QUESTS_DIR.glob("*.json")),
        "sprite_swf_count": sum(1 for _ in SPRITES_DIR.glob("*.swf")),
        "fx_swf_count": sum(1 for _ in FX_DIR.glob("*.swf")),
        "ui_image_count": sum(1 for f in IMAGES_DIR.iterdir() if f.is_file() and f.suffix.lower() in {".png", ".jpg", ".jpeg"}),
    }


def _compact_item(item: dict[str, Any], thumb_index: dict[str, str], matched: int) -> tuple[dict[str, Any], int]:
    thumb = _resolve_thumb(item, thumb_index)
    if thumb:
        matched += 1
    out: dict[str, Any] = {
        "id": _int(item.get("id")),
        "name": str(item.get("name", "")).strip(),
        "type": str(item.get("type", "b")),
        "cost": _int(item.get("cost")),
        "costType": str(item.get("cost_type", "g")),
        "xp": _int(item.get("xp")),
        "trains": _int(item.get("trains")),
        "upgradesTo": _int(item.get("upgrades_to")),
        "collect": _int(item.get("collect")),
        "collectType": str(item.get("collect_type", "g")),
        "collectXp": _int(item.get("collect_xp")),
        "activation": _float(item.get("activation")),
        "categoryId": _int(item.get("category_id")),
        "subcategoryId": _int(item.get("subcategory_id")),
        "minLevel": _int(item.get("min_level")),
        "width": max(1, _int(item.get("width"), 1)),
        "height": max(1, _int(item.get("height"), 1)),
        "inStore": _int(item.get("in_store")) == 1,
        "imgName": str(item.get("img_name", "")),
        "thumb": thumb,
        "attack": _int(item.get("attack")),
        "defense": _int(item.get("defense")),
        "life": max(1, _int(item.get("life"), 100)),
        "velocity": _float(item.get("velocity"), 0),
        "attackRange": max(0, _int(item.get("attack_range"), 1)),
        "attackInterval": _int(item.get("attack_interval"), 35),
        "population": _int(item.get("population")),
        "unitCapacity": _int(item.get("unit_capacity")),
        "race": str(item.get("race", "h")),
        "flying": _int(item.get("flying")) == 1,
        "groups": str(item.get("groups", "")),
    }
    return out, matched


def main() -> None:
    CLIENT_ASSETS_OUT.mkdir(parents=True, exist_ok=True)
    INVENTORY_OUT.parent.mkdir(parents=True, exist_ok=True)

    config = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    thumb_index = _index_thumbs()

    items: list[dict[str, Any]] = []
    matched_thumbs = 0
    for raw_item in config.get("items", []):
        compact, matched_thumbs = _compact_item(raw_item, thumb_index, matched_thumbs)
        items.append(compact)

    # Deduplicate by id preserving latest definition
    by_id: dict[int, dict[str, Any]] = {}
    for it in items:
        by_id[it["id"]] = it
    items = sorted(by_id.values(), key=lambda x: x["id"])

    categories = []
    for key, val in config.get("categories", {}).items():
        if _int(key) == 0:
            continue
        categories.append(
            {
                "id": _int(key),
                "name": val.get("name") or key,
                "subs": [
                    {"id": _int(s.get("id")), "name": str(s.get("name", ""))}
                    for s in val.get("sub", [])
                ],
            }
        )

    levels = [
        {
            "level": _int(lv.get("level", idx + 1)),
            "xpRequired": _int(lv.get("xp_required", lv.get("xp", (idx + 1) * 100))),
            "rewardGold": _int(lv.get("reward_gold", lv.get("gold", 0))),
            "rewardCash": _int(lv.get("reward_cash", lv.get("cash", 0))),
        }
        for idx, lv in enumerate(config.get("levels", []))
        if isinstance(lv, dict)
    ]

    missions = [
        {
            "id": _int(m.get("id")),
            "title": str(m.get("title", "")).strip(),
            "description": str(m.get("description", "")).strip(),
            "hint": str(m.get("hint", "")).strip(),
            "reward": _int(m.get("reward"), 10),
        }
        for m in config.get("missions", [])[:80]
        if isinstance(m, dict)
    ]

    magics = [
        {
            "id": _int(mg.get("id")),
            "name": str(mg.get("name", "")).strip(),
            "description": str(mg.get("description", "")).strip(),
            "mana": _int(mg.get("mana"), 5),
            "level": _int(mg.get("level"), 1),
            "gold": _int(mg.get("gold"), 500),
            "cash": _int(mg.get("cash"), 0),
            "imgName": str(mg.get("img_name", "")),
            "target": _int(mg.get("target"), 1),
        }
        for mg in config.get("magics", [])
        if isinstance(mg, dict)
    ]

    # Load Spanish translations for key UI/item names if structured as dict
    es_raw = json.loads(ES_LOCALE_PATH.read_text(encoding="utf-8")) if ES_LOCALE_PATH.exists() else {}
    es_sample_count = len(es_raw) if isinstance(es_raw, dict) else 0

    music_tracks = sorted(f.name for f in MUSIC_DIR.glob("*.mp3"))

    catalog = {
        "version": "20120826-html5-1",
        "stats": {
            "totalItems": len(items),
            "buildings": sum(1 for it in items if it["type"] == "b"),
            "units": sum(1 for it in items if it["type"] == "u"),
            "matchedThumbs": matched_thumbs,
            "missions": len(missions),
            "magics": len(magics),
            "levels": len(levels),
            "esStringsAvailable": es_sample_count,
        },
        "categories": categories,
        "items": items,
        "levels": levels,
        "missions": missions,
        "magics": magics,
        "musicTracks": music_tracks,
    }

    catalog_path = CLIENT_ASSETS_OUT / "catalog.json"
    catalog_path.write_text(json.dumps(catalog, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")

    # Initial village
    initial_village = json.loads(INITIAL_VILLAGE_PATH.read_text(encoding="utf-8"))
    (CLIENT_ASSETS_OUT / "initial_village.json").write_text(
        json.dumps(initial_village, separators=(",", ":"), ensure_ascii=False), encoding="utf-8"
    )

    # Compact summary of quest villages for NPC raids
    quest_list = []
    for qp in sorted(QUESTS_DIR.glob("*.json")):
        try:
            qdata = json.loads(qp.read_text(encoding="utf-8"))
            qmap = qdata.get("maps", [{}])[0] if isinstance(qdata.get("maps"), list) and qdata.get("maps") else qdata
            qitems = qmap.get("items", []) if isinstance(qmap, dict) else []
            quest_list.append(
                {
                    "id": qp.stem,
                    "name": f"Aldea Misión #{qp.stem[-3:]}",
                    "level": max(1, _int(qmap.get("level"), 1)) if isinstance(qmap, dict) else 1,
                    "itemCount": len(qitems),
                    "items": qitems[:80],
                }
            )
        except Exception:  # noqa: BLE001
            continue
    (CLIENT_ASSETS_OUT / "quests.json").write_text(
        json.dumps(quest_list[:15], separators=(",", ":"), ensure_ascii=False), encoding="utf-8"
    )

    # Asset inventory
    inventory = _build_inventory()
    inventory["catalog_match_rate"] = round(matched_thumbs / max(1, len(items)) * 100, 1)
    INVENTORY_OUT.write_text(json.dumps(inventory, indent=2, ensure_ascii=False), encoding="utf-8")

    print(
        f"Catalog generated: {len(items)} items ({matched_thumbs} thumbs matched), "
        f"{len(missions)} missions, {len(magics)} magics, {len(quest_list)} quests -> {catalog_path}"
    )
    print(f"Catalog size: {catalog_path.stat().st_size / 1024:.1f} KB")
    print(f"Inventory written -> {INVENTORY_OUT} ({inventory['total_files']} files, {inventory['total_size_mb']} MB)")


if __name__ == "__main__":
    main()
