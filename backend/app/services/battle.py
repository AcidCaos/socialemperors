from __future__ import annotations

import hashlib
from typing import Any

from app.services.catalog import get_items_map


def compute_army_power(items: list[dict[str, Any]], include_buildings: bool = False) -> tuple[int, int]:
    """Return (attack_power, defense_power) from village entities using catalog stats."""
    items_map = get_items_map()
    attack = 0
    defense = 0
    for ent in items:
        meta = items_map.get(int(ent.get("itemId", 0)))
        if not meta:
            continue
        is_unit = meta.get("type") == "u"
        if not is_unit and not include_buildings:
            continue
        lvl_mult = 1.0 + (max(1, int(ent.get("level", 1))) - 1) * 0.12
        atk = int(meta.get("attack", 0) * lvl_mult)
        dfn = int((meta.get("defense", 0) + meta.get("life", 50) * 0.15) * lvl_mult)
        attack += atk if is_unit else int(atk * 0.6)
        defense += dfn
    return max(10, attack), max(10, defense)


def simulate_battle(
    attacker_items: list[dict[str, Any]],
    defender_items: list[dict[str, Any]],
    seed: str,
) -> dict[str, Any]:
    """Deterministic server-side asynchronous battle resolution."""
    atk_power, atk_hp = compute_army_power(attacker_items, include_buildings=False)
    def_atk, def_power = compute_army_power(defender_items, include_buildings=True)

    # Small deterministic variance (±10%) to avoid stale ties
    digest = hashlib.sha256(seed.encode("utf-8")).digest()
    atk_var = 0.90 + (digest[0] / 255.0) * 0.20
    def_var = 0.90 + (digest[1] / 255.0) * 0.20

    eff_atk = int((atk_power * 1.15 + atk_hp * 0.25) * atk_var)
    eff_def = int((def_power * 0.55 + def_atk * 0.85) * def_var)

    victory = eff_atk >= eff_def
    rounds = max(1, min(12, abs(eff_atk - eff_def) // 25 + 3))
    ratio = eff_atk / max(1, eff_atk + eff_def)
    loot_gold = int((250 + def_power * 0.4) * ratio) if victory else int(60 * ratio)
    loot_xp = int(80 + rounds * 12) if victory else int(25 + rounds * 4)
    trophy_delta = max(8, min(35, int(20 * (eff_def / max(1, eff_atk))))) if victory else -max(
        5, min(20, int(12 * (eff_atk / max(1, eff_def))))
    )

    return {
        "victory": victory,
        "attacker_power": eff_atk,
        "defender_power": eff_def,
        "rounds": rounds,
        "loot_gold": max(20, min(5000, loot_gold)),
        "loot_xp": max(10, min(1000, loot_xp)),
        "trophy_delta": trophy_delta,
    }
