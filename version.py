import random

from engine import timestamp_now

version_name = "alpha 0.04"
version_code = "0.04a"

def migrate_loaded_save(save: dict) -> bool:

    changed = _normalize_runtime_state(save)

    # discard current version saves
    if save.get("version") == version_code:
        return changed
    
    # fix 0.01a saves
    if "version" not in save or save["version"] is None:
        save["version"] = "0.01a"
    
    # 0.01a -> 0.02a
    if save["version"] == "0.01a":
        save["maps"][0]["timestamp"] = timestamp_now()
        save["privateState"]["dartsRandomSeed"] = abs(int((2**16 - 1) * random.random()))
        save["version"] = "0.02a"
        print("   > migrated to 0.02a")
    
    # 0.02a -> 0.03a
    if save["version"] == "0.02a":
        if "arrayAnimals" not in save["privateState"]:
            save["privateState"]["arrayAnimals"] = {} # fix no animal spawning
        if "strategy" not in save["privateState"]:
            save["privateState"]["strategy"] = 8 # fix crash when attacking a player
        if "universAttackWin" not in save["maps"][0]:
            save["maps"][0]["universAttackWin"] = [] # pvp current island progress
        if "questTimes" not in save["maps"][0]:
            save["maps"][0]["questTimes"] = [] # quests
        if "lastQuestTimes" not in save["maps"][0]:
            save["maps"][0]["lastQuestTimes"] = [] # 1.1.5 quests
        save["version"] = "0.03a"
        print("   > migrated to 0.03a")
    
    # 0.03a -> 0.04a
    if save["version"] == "0.03a":
        if "pic" not in save["playerInfo"].keys():
            save["playerInfo"]["pic"] = ""
        if("survivalVidaTimeStamp" not in save["privateState"]):
            save["privateState"]["survivalVidaTimeStamp"] = []
        if("survivalVidasExtra" not in save["privateState"]):
            save["privateState"]["survivalVidasExtra"] = 0
        if("survivalMaps" not in save["privateState"]):
            save["privateState"]["survivalMaps"] = {
                "100000035": {
                    "ts": 0,
                    "tp": 0
                },
                "100000036": {
                    "ts": 0,
                    "tp": 0
                },
                "100000037": {
                    "ts": 0,
                    "tp": 0
                }
            }
        save["version"] = "0.04a"
        print("   > migrated to 0.04a")

    # 0.04a -> 0.05a
    #if save["version"] == "0.04a":
    #    save["version"] = "0.05a"
    #    print("   > migrated to 0.05a")

    return True


def _normalize_runtime_state(save):
    """Repair loose Flash values on every load, including current-version saves."""
    changed = False
    for town in save.get('maps', []):
        items = town.get('items', [])
        for item in items:
            if not isinstance(item, list) or len(item) < 3:
                continue
            for index in (0, 1, 2):
                try:
                    value = int(item[index])
                except (TypeError, ValueError):
                    continue
                if item[index] != value:
                    item[index] = value
                    changed = True
            if len(item) > 6 and isinstance(item[6], list):
                normalized = []
                for unit in item[6]:
                    try:
                        normalized.append(int(unit))
                    except (TypeError, ValueError):
                        normalized.append(unit)
                if normalized != item[6]:
                    item[6] = normalized
                    changed = True
    private = save.setdefault('privateState', {})
    active = private.get('activeAttack')
    if isinstance(active, dict) and active.get('status') not in ('ready', 'running'):
        # The old client had no resumable battle state. Leaving this marker
        # active makes every reload replay the same opening battle.
        private['activeAttack'] = None
        changed = True
    return changed
