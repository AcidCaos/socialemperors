import builtins
import json
import os
from flask import g

from sessions import session, save_session, enforce_test_cash, public_neighbors
from get_game_config import get_game_config, get_level_from_xp, get_name_from_item_id, get_attribute_from_mission_id, get_xp_from_level, get_attribute_from_item_id, get_item_from_subcat_functional
from constants import Constant
from engine import apply_cost, apply_collect, apply_collect_xp, timestamp_now


def _command_log(*args, **kwargs):
    """Keep per-action stdout logging opt-in to avoid filling small host logs."""
    if os.environ.get('SOCIAL_EMPIRES_COMMAND_LOG', '').lower() in ('1', 'true', 'yes'):
        builtins.print(*args, **kwargs)


# Existing handlers use print for diagnostics; route those traces through the opt-in gate.
print = _command_log

def get_strategy_type(id):
    if id == 8:
        return "Defensive"
    if id == 9:
        return "Mid Defensive"
    if id == 7:
        return "Mid Aggressive"
    if id == 10:
        return "Aggressive"
    return "Unknown Strategy"

def find_item(items, x, y, item_id=None):
    """Match a map item; Flash sends numbers as strings in some client versions."""
    for item in items:
        try:
            if (int(item[1]) == int(x) and int(item[2]) == int(y)
                    and (item_id is None or int(item[0]) == int(item_id))):
                return item
        except (TypeError, ValueError, IndexError):
            continue
    return None

def command(USERID, data):
    timestamp = data["ts"]
    first_number = data["first_number"]
    accessToken = data["accessToken"]
    tries = data["tries"]
    publishActions = data["publishActions"]
    commands = data["commands"]
    
    for i, comm in enumerate(commands):
        cmd = comm["cmd"]
        args = comm["args"]
        enforce_test_cash(session(USERID))
        current = session(USERID)
        cash_before = current['playerInfo']['cash']
        do_command(USERID, cmd, args)
        if current['playerInfo']['cash'] != cash_before:
            g.cash_changed = True
    save_session(USERID) # Save session

def do_command(USERID, cmd, args):
    save = session(USERID)
    print (" [+] COMMAND: ", cmd, "(", args, ") -> ", sep='', end='')

    if cmd == Constant.CMD_GAME_STATUS:
        print(*args)

    elif cmd == Constant.CMD_BUY:
        id = args[0]
        x = args[1]
        y = args[2]
        frame = args[3] # TODO ??
        town_id = args[4]
        bool_dont_modify_resources = bool(args[5]) # 1 if the game "buys" for you, so does not substract whatever the item cost is.
        price_multiplier = args[6]
        type = args[7]
        print("Add", str(get_name_from_item_id(id)), "at", f"({x},{y})")
        collected_at_timestamp = timestamp_now()
        level = 0 # TODO 
        orientation = 0
        map = save["maps"][town_id]
        if not bool_dont_modify_resources:
            apply_cost(save["playerInfo"], map, id, price_multiplier)
            xp = int(get_attribute_from_item_id(id, "xp"))
            map["xp"] = map["xp"] + xp
        map["items"] += [[id, x, y, orientation, collected_at_timestamp, level]]
    
    elif cmd == Constant.CMD_BUY_UNIT_WITH_CASH:
        unit_id, x, y, frame, town_id = [int(value) for value in args[:5]]
        if get_attribute_from_item_id(unit_id, 'type') != 'u':
            raise ValueError('cash training requires a unit')
        cost = int(get_attribute_from_item_id(unit_id, 'cost_unit_cash') or 0)
        town = save['maps'][town_id]
        save['playerInfo']['cash'] = max(0, save['playerInfo']['cash'] - cost)
        town['xp'] += int(get_attribute_from_item_id(unit_id, 'xp') or 0)
        town['items'].append([unit_id, x, y, 0, timestamp_now(), 0, [], {}])

    elif cmd == Constant.CMD_BUY_STORED_ITEM_CASH:
        town_id, unit_id, price = [int(value) for value in args[:3]]
        if get_attribute_from_item_id(unit_id, 'type') != 'u' or price < 0:
            raise ValueError('invalid stored unit purchase')
        gifts = save['privateState']['gifts']
        if len(gifts) <= unit_id:
            gifts.extend([0] * (unit_id - len(gifts) + 1))
        gifts[unit_id] += 1
        save['playerInfo']['cash'] = max(0, save['playerInfo']['cash'] - price)

    elif cmd == Constant.CMD_BUY_OFFER_PACK:
        # Flash places the awarded building in the store immediately, then
        # sends this command. Persist that inventory change so a reload cannot
        # discard the purchased pack.
        item_id = int(args[2]) if len(args) > 2 else None
        if item_id is not None and item_id >= 0:
            gifts = save['privateState']['gifts']
            if len(gifts) <= item_id:
                gifts.extend([0] * (item_id - len(gifts) + 1))
            gifts[item_id] += 1

    elif cmd == Constant.CMD_BUY_SUPER_OFFER_PACK:
        # Super packs send the concrete item ids selected by Flash. Store each
        # award as inventory; the client will place it later with CMD_BUY.
        if len(args) < 4:
            raise ValueError('invalid super offer pack')
        item_ids = [int(value) for value in str(args[2]).split(',') if str(value).strip()]
        if not item_ids or len(item_ids) > 100:
            raise ValueError('invalid super offer items')
        gifts = save['privateState']['gifts']
        for item_id in item_ids:
            if item_id < 0:
                raise ValueError('invalid super offer item')
            if len(gifts) <= item_id:
                gifts.extend([0] * (item_id - len(gifts) + 1))
            gifts[item_id] += 1
        cash_used = max(0, int(args[3]))
        save['playerInfo']['cash'] = max(0, save['playerInfo']['cash'] - cash_used)

    elif cmd == Constant.CMD_COMPLETE_TUTORIAL:
        tutorial_step = int(args[0])
        if not 0 <= tutorial_step <= 45:
            raise ValueError('invalid tutorial step')
        save['playerInfo']['tutorial_step'] = max(save['playerInfo'].get('tutorial_step', 0), tutorial_step)
        print("Tutorial step", tutorial_step, "reached.")
        if tutorial_step >= 31: # 31 is Dragon choosing. After that, you have some freedom. There's at least until step 45.
            print("Tutorial COMPLETED!")
            save["playerInfo"]["completed_tutorial"] = 1
            save["privateState"]["dragonNestActive"] = 1 
    
    elif cmd == Constant.CMD_MOVE:
        ix, iy, id = (int(args[0]), int(args[1]), int(args[2]))
        newx, newy = (int(args[3]), int(args[4]))
        frame = args[5]
        town_id = int(args[6])
        reason = args[7] # "Unitat", "moveTo", "colisio", "MouseUsed"
        print("Move", str(get_name_from_item_id(id)), "from", f"({ix},{iy})", "to", f"({newx},{newy})")
        map = save["maps"][town_id]
        for item in map["items"]:
            # Flash has sent these values as both strings and numbers across
            # client versions. Compare normalized values so an outside unit
            # is not silently left at its old position on reload.
            try:
                matches = int(item[0]) == id and int(item[1]) == ix and int(item[2]) == iy
            except (TypeError, ValueError):
                matches = False
            if matches:
                item[0] = id
                item[1] = newx
                item[2] = newy
                break
    
    elif cmd == Constant.CMD_COLLECT:
        x = args[0]
        y = args[1]
        town_id = args[2]
        id = args[3]
        num_units_contained_when_harvested = args[4]#TODO does this affect multiplier?
        resource_multiplier = args[5]
        cash_to_substract = args[6]
        print("Collect", str(get_name_from_item_id(id)))
        map = save["maps"][town_id]
        apply_collect(save["playerInfo"], map, id, resource_multiplier)
        save["playerInfo"]["cash"] = max(save["playerInfo"]["cash"] - cash_to_substract, 0)
    
    elif cmd == Constant.CMD_SELL:
        x = args[0]
        y = args[1]
        id = args[2]
        town_id = args[3]
        bool_dont_modify_resources = args[4]
        reason = args[5]
        print("Remove", str(get_name_from_item_id(id)), "from", f"({x},{y}). Reason: {reason}")
        map = save["maps"][town_id]
        item = find_item(map["items"], x, y, id)
        if item is not None:
            map["items"].remove(item)
        if not bool_dont_modify_resources:
            price_multiplier = -0.05
            if get_attribute_from_item_id(id, "cost_type") != "c":
                apply_cost(save["playerInfo"], save["maps"][town_id], id, price_multiplier)
        if reason == 'KILL':
            pass # TODO : add to graveyard
    
    elif cmd == Constant.CMD_KILL:
        x = args[0]
        y = args[1]
        id = args[2]
        town_id = args[3]
        type = args[4]
        print("Kill", str(get_name_from_item_id(id)), "from", f"({x},{y}).")
        map = save["maps"][town_id]
        item = find_item(map["items"], x, y, id)
        if item is not None:
            apply_collect_xp(map, id)
            map["items"].remove(item)
    
    elif cmd == Constant.CMD_COMPLETE_MISSION:
        mission_id = args[0]
        skipped_with_cash = bool(args[1])
        print("Complete mission", mission_id, ":", str(get_attribute_from_mission_id(mission_id, "title")))
        if skipped_with_cash:
            cash_to_substract = 0 # TODO 
            save["playerInfo"]["cash"] = max(save["playerInfo"]["cash"] - cash_to_substract, 0)
        save["privateState"]["completedMissions"] += [mission_id]
    
    elif cmd == Constant.CMD_REWARD_MISSION:
        town_id = args[0]
        mission_id = args[1]
        print("Reward mission", mission_id, ":", str(get_attribute_from_mission_id(mission_id, "title")))
        reward = int(get_attribute_from_mission_id(mission_id, "reward")) # gold
        save["maps"][town_id]["coins"] += reward   
        save["privateState"]["rewardedMissions"] += [mission_id]
    
    elif cmd == Constant.CMD_PUSH_UNIT:
        unit_x = args[0]
        unit_y = args[1]
        unit_id = args[2]
        b_x = args[3]
        b_y = args[4]
        town_id = args[5]
        print("Push", str(get_name_from_item_id(unit_id)), "to", f"({b_x},{b_y}).")
        map = save["maps"][town_id]
        # Unit into building
        building = find_item(map["items"], b_x, b_y)
        if building is not None:
            if len(building) < 7:
                building += [[]]
            building[6] += [int(unit_id)]
        # Remove unit
        unit = find_item(map["items"], unit_x, unit_y, unit_id)
        if unit is not None:
            map["items"].remove(unit)
    
    elif cmd == Constant.CMD_POP_UNIT:
        b_x = args[0]
        b_y = args[1]
        town_id = args[2]
        unit_id = args[3]
        place_popped_unit = len(args) > 4
        if place_popped_unit:
            unit_x = args[4]
            unit_y = args[5]
            unit_frame = args[6] # unknown use
        print("Pop", str(get_name_from_item_id(unit_id)), "from", f"({b_x},{b_y}).")
        map = save["maps"][town_id]
        # Remove unit from building
        building = find_item(map["items"], b_x, b_y)
        if building is not None and len(building) >= 7:
            building[6].remove(int(unit_id))
        if place_popped_unit:
            # Spawn unit outside
            collected_at_timestamp = timestamp_now()
            level = 0 # TODO 
            orientation = 0
            map["items"] += [[unit_id, unit_x, unit_y, orientation, collected_at_timestamp, level]]
    
    elif cmd == Constant.CMD_RT_LEVEL_UP:
        new_level = args[0]
        print("Level Up!:", new_level)
        map = save["maps"][0] # TODO : xp must be general, since theres no given town_id
        map["level"] = args[0]
        current_xp = map["xp"]
        min_expected_xp = get_xp_from_level(max(0, new_level - 1))
        map["xp"] = max(min_expected_xp, current_xp) # try to fix problems with not counting XP... by keeping up with client-side level counting

    elif cmd == Constant.CMD_RT_PUBLISH_SCORE:
        new_xp = args[0]
        print("xp set to", new_xp)
        map = save["maps"][0] # TODO : xp must be general, since theres no given town_id
        map["xp"] = new_xp
        map["level"] = get_level_from_xp(new_xp)

    elif cmd == Constant.CMD_EXPAND:
        land_id = args[0]
        resource = args[1]
        town_id = int(args[2])
        print("Expansion", land_id, "purchased")
        map = save["maps"][town_id]
        if land_id in map["expansions"]:
            return
        # Substract resources
        expansion_prices = get_game_config()["expansion_prices"]
        exp = expansion_prices[len(map["expansions"]) - 1]
        if resource == "gold":
            to_substract = exp["coins"]
            save["maps"][town_id]["coins"] = max(save["maps"][town_id]["coins"] - to_substract, 0)
        elif resource == "cash":
            to_substract = exp["cash"]
            save["playerInfo"]["cash"] = max(save["playerInfo"]["cash"] - to_substract, 0)
        # Add expansion
        map["expansions"].append(land_id)

    elif cmd == Constant.CMD_NAME_MAP:
        town_id =int(args[0])
        new_name = args[1]
        print(f"Map name changed to '{new_name}'.")
        save["playerInfo"]["map_names"][town_id] = new_name

    elif cmd == Constant.CMD_EXCHANGE_CASH:
        town_id = args[0]
        print("Exchange cash -> coins.")
        save["playerInfo"]["cash"] = max(save["playerInfo"]["cash"] - 5, 0)#maybe make function for editing resources
        save["maps"][town_id]["coins"] += 2500

    elif cmd == Constant.CMD_STORE_ITEM:
        x = args[0]
        y = args[1]
        town_id = int(args[2])
        item_id = int(args[3])
        print("Store", str(get_name_from_item_id(item_id)), "from", f"({x},{y})")
        map = save["maps"][town_id]
        item = find_item(map["items"], x, y, item_id)
        if item is not None:
            map["items"].remove(item)
        length = len(save["privateState"]["gifts"])
        if length <= item_id:
            for i in range(item_id - length + 1):
                save["privateState"]["gifts"].append(0)
        save["privateState"]["gifts"][item_id] += 1

    elif cmd == Constant.CMD_PLACE_GIFT:
        item_id = args[0]
        x = args[1]
        y = args[2]
        town_id = args[3]#unsure, both 3 and 4 seem to stay 0
        args[4]#unknown yet
        print("Add", str(get_name_from_item_id(item_id)), "at", f"({x},{y})")
        items = save["maps"][town_id]["items"]
        orientation = 0#TODO
        collected_at_timestamp = timestamp_now()
        level = 0
        items += [[item_id, x, y, orientation, collected_at_timestamp, level]]#maybe make function for adding items
        save["privateState"]["gifts"][item_id] -= 1
        if save["privateState"]["gifts"][item_id] == 0: #removes excess zeros at end if necessary
            while(save["privateState"]["gifts"] and save["privateState"]["gifts"][-1] == 0):
                save["privateState"]["gifts"].pop()  

    elif cmd == Constant.CMD_SELL_GIFT:
        item_id = args[0]
        town_id = args[1]
        print("Gift", str(get_name_from_item_id(item_id)), "sold on town:",town_id)
        gifts = save["privateState"]["gifts"]
        gifts[item_id] -= 1
        if gifts[item_id] == 0: #removes excess zeros at end if necessary
            while(len(gifts) != 0 and gifts[-1] == 0):
                gifts.pop()
        price_multiplier = -0.05
        if get_attribute_from_item_id(item_id, "cost_type") != "c":
            apply_cost(save["playerInfo"], save["maps"][town_id], item_id, price_multiplier)
    
    elif cmd == Constant.CMD_ACTIVATE_DRAGON:
        currency = args[0]
        print("Dragon nest activated.")
        if currency == 'c':
            save["playerInfo"]["cash"] = max(int(save["playerInfo"]["cash"] - 50), 0)
        elif currency == 'g':
            map = save["maps"]
            map[0]["coins"] = max(int(map[0]["coins"] - 100000), 0)
        save["privateState"]["dragonNestActive"] = 1
        save["privateState"]["timeStampTakeCare"] = -1 # remove timer if any
    
    elif cmd == Constant.CMD_DESACTIVATE_DRAGON:
        print("Dragon nest deactivated.")
        pState = save["privateState"]
        pState["dragonNestActive"] = 0
        # reset step and dragon numbers
        pState["stepNumber"] = 0
        pState["dragonNumber"] = 0
        pState["timeStampTakeCare"] = -1 # remove timer if any

    elif cmd == Constant.CMD_NEXT_DRAGON_STEP:
        unknown = args[0]
        print("Dragon step increased.")
        pState = save["privateState"]
        pState["stepNumber"] += 1
        pState["timeStampTakeCare"] = timestamp_now()

    elif cmd == Constant.CMD_NEXT_DRAGON:
        print("Dragon step reset and dragonNumber increased.")
        pState = save["privateState"]
        pState["stepNumber"] = 0
        pState["dragonNumber"] += 1
        pState["timeStampTakeCare"] = -1 # remove timer

    elif cmd == Constant.CMD_DRAGON_BUY_STEP_CASH:
        price = args[0]
        print("Buy dragon step with cash.")
        save["playerInfo"]["cash"] = max(int(save["playerInfo"]["cash"] - price), 0)
        save["privateState"]["timeStampTakeCare"] = -1 # remove timer

    elif cmd == Constant.CMD_RIDER_BUY_STEP_CASH:
        price = args[0]
        print("Buy rider step with cash.")
        save["playerInfo"]["cash"] = max(int(save["playerInfo"]["cash"] - price), 0)
        save["privateState"]["riderTimeStamp"] = -1 # remove timer

    elif cmd == Constant.CMD_NEXT_RIDER_STEP:
        print("Rider step increased.")
        pState = save["privateState"]
        pState["riderStepNumber"] += 1
        pState["riderTimeStamp"] = timestamp_now()
    
    elif cmd == Constant.CMD_SELECT_RIDER:
        number = int(args[0])
        pState = save["privateState"]
        if number == 1 or number == 2 or number == 3:
            pState["riderNumber"] = number
            print("Rider", number, "Selected.")
        else:
            pState["riderNumber"] = 0
            pState["riderStepNumber"] = 0
            pState["riderTimeStamp"] = -1 # remove timer
            print("Rider reset.")
    
    elif cmd == Constant.CMD_ORIENT:
        x = args[0]
        y = args[1]
        new_orientation = args[2]
        town_id = args[3]
        print("Item at", f"({x},{y})", "changed to orientation", new_orientation)
        map = save["maps"][town_id]
        item = find_item(map["items"], x, y)
        if item is not None:
            item[3] = new_orientation
    
    elif cmd == Constant.CMD_MONSTER_BUY_STEP_CASH:
        price = args[0]
        print("Buy monster step with cash.")
        save["playerInfo"]["cash"] = max(int(save["playerInfo"]["cash"] - price), 0)
        save["privateState"]["timeStampTakeCareMonster"] = -1 # remove timer
    
    elif cmd == Constant.CMD_ACTIVATE_MONSTER:
        currency = args[0]
        print("Monster nest activated.")
        if currency == 'c':
            save["playerInfo"]["cash"] = max(int(save["playerInfo"]["cash"] - 50), 0)
        elif currency == 'g':
            map = save["maps"]
            map[0]["coins"] = max(int(map[0]["coins"] - 100000), 0)
        save["privateState"]["monsterNestActive"] = 1
        save["privateState"]["timeStampTakeCareMonster"] = -1 # remove timer if any
    
    elif cmd == Constant.CMD_DESACTIVATE_MONSTER: # cmd called too late
        print("Monster nest deactivated.")
        pState = save["privateState"]
        pState["monsterNestActive"] = 0
        pState["stepMonsterNumber"] = 0
        pState["monsterNumber"] = 0
        pState["timeStampTakeCareMonster"] = -1 # remove timer if any


    elif cmd == Constant.CMD_NEXT_MONSTER_STEP:
        print("Monster Step increased.")
        pState = save["privateState"]
        pState["stepMonsterNumber"] += 1
        pState["timeStampTakeCareMonster"] = timestamp_now()

    elif cmd == Constant.CMD_NEXT_MONSTER:
        print("Monster Step reset and Monster Number increased.")
        pState = save["privateState"]
        pState["stepMonsterNumber"] = 0
        pState["monsterNumber"] += 1
        pState["timeStampTakeCareMonster"] = -1 # remove timer

    elif cmd == Constant.CMD_WIN_BONUS:
        coins = args[0]
        town_id = args[1]
        hero = args[2]
        claimId = args[3]
        cash = args[4]

        print("Claiming Win Bonus")
        map = save["maps"][town_id]

        if cash != 0:
            save["playerInfo"]["cash"] = save["playerInfo"]["cash"] + cash
            print("Added " + str(cash) + " Cash to players balance")

        if coins != 0:
            map["coins"] = map["coins"] + coins
            print("Added " + str(coins) + " Gold to players balance")

        if hero != 0:
            length = len(save["privateState"]["gifts"])
            if length <= hero:
                for i in range(hero - length + 1):
                    save["privateState"]["gifts"].append(0)
            save["privateState"]["gifts"][hero] += 1
            print("Added Hero ID=" + str(hero))

        pState = save["privateState"]
        pState["bonusNextId"] = claimId + 1
        pState["timestampLastBonus"] = timestamp_now()

    elif cmd == Constant.CMD_ADMIN_ADD_ANIMAL:
        subcatFunc = str(args[0])
        toBeAdded = int(args[1])
        print("Added", toBeAdded, get_item_from_subcat_functional(subcatFunc)["name"])

        # TODO
        oAnimals: dict = save["privateState"]["arrayAnimals"]
        oAnimals[subcatFunc] = toBeAdded + (oAnimals[subcatFunc] if subcatFunc in oAnimals else 0)
    
    elif cmd == Constant.CMD_GRAVEYARD_BUY_POTIONS:
        # no args
        print("Graveyard buy potion")
        # info from config
        graveyard_potions = get_game_config()["globals"]["GRAVEYARD_POTIONS"]
        amount = graveyard_potions["amount"]
        price_cash = graveyard_potions["price"]["c"]
        # pay
        save["playerInfo"]["cash"] = max(int(save["playerInfo"]["cash"] - price_cash), 0)
        # add potion
        save["privateState"]["potion"] += amount

    elif cmd == Constant.CMD_RESURRECT_HERO:
        unit_id = args[0]
        x = args[1]
        y = args[2]
        town_id = int(args[3])
        bool_used_potion = len(args) > 4 and str(args[4]) == '1'
        print("Resurrect", str(get_name_from_item_id(unit_id)), "from graveyard")
        # pay
        if bool_used_potion:
            quantity = 1
            save["privateState"]["potion"] = max(int(save["privateState"]["potion"] - quantity), 0)
        else:
            pass # TODO 
        # Place unit
        collected_at_timestamp = timestamp_now()
        level = 0 # TODO 
        orientation = 0
        save["maps"][town_id]["items"].append([int(unit_id), x, y, orientation, collected_at_timestamp, level])

    elif cmd == Constant.CMD_SET_STRATEGY:
        strategy_type = int(args[0])
        if strategy_type not in (7, 8, 9, 10):
            raise ValueError('invalid defensive strategy')
        type_name = get_strategy_type(strategy_type)
        save["privateState"]["strategy"] = strategy_type
        print(f"Set defense strategy type to {type_name}")

    elif cmd == Constant.CMD_SET_HELP_MAP:
        help_id = str(args[0])
        if not 1 <= len(help_id) <= 64:
            raise ValueError('invalid help identifier')
        seen = save['privateState'].setdefault('helpMap', [])
        if help_id not in seen:
            seen.append(help_id)
        del seen[:-100]

    elif cmd == Constant.CMD_RESET_ISLAND_CHANGE:
        save['privateState']['worldChange'] = 0

    elif cmd == Constant.CMD_RESET_POSITION_UNIVERSE:
        save['maps'][int(save['playerInfo']['default_map'])]['universAttackWin'] = []

    elif cmd == Constant.CMD_SET_ATTACK_TEAM:
        from collections import Counter
        team_name = str(args[0])
        team = json.loads(args[1])
        if team_name not in ('quest', 'tournament') or not isinstance(team, list) or len(team) > 100:
            raise ValueError('invalid team')
        available = Counter()
        for town in save['maps']:
            for item in town['items']:
                if get_attribute_from_item_id(item[0], 'type') == 'u':
                    available[int(item[0])] += 1
                if len(item) > 6 and isinstance(item[6], list):
                    available.update(int(unit) for unit in item[6])
        available.update({index:int(count) for index,count in enumerate(save['privateState']['gifts']) if count})
        selected = Counter(int(unit) for unit in team if int(unit) != 0)
        if any(unit < 0 or count > available[unit] for unit,count in selected.items()):
            raise ValueError('team contains unavailable units')
        save['privateState'].setdefault('teams', {})[team_name] = [int(unit) for unit in team]

    elif cmd == Constant.CMD_ATTACK_PLAYER:
        victim_id = str(args[0])
        if victim_id not in {str(npc['playerInfo']['pid']) for npc in public_neighbors()}:
            raise ValueError('only bundled opponents are supported')
        save['privateState']['activeAttack'] = {'victim_id': victim_id, 'map': int(save['playerInfo']['default_map']), 'time': timestamp_now(), 'status': 'running'}

    elif cmd == Constant.CMD_END_ATTACK:
        result = json.loads(args[0])
        active = save['privateState'].get('activeAttack')
        if not active or str(result['victim']['user_id']) != active['victim_id']:
            raise ValueError('no matching attack')
        town = save['maps'][active['map']]
        gold, xp = int(result['resources']['g']), int(result['resources']['x'])
        if not 0 <= gold <= 2147483647 or not 0 <= xp <= 2147483647:
            raise ValueError('invalid attack reward')
        town['coins'] += gold
        town['xp'] += xp
        # The native client returns counted rows: [id, initial, killed, recovered].
        for row in result.get('attacker_units', []):
            unit_id, initial, killed, recovered = [int(value) for value in row[:4]]
            if not 0 <= recovered <= killed <= initial:
                raise ValueError('invalid surviving army')
            losses = killed - recovered
            for item in list(town['items']):
                if losses and int(item[0]) == unit_id and get_attribute_from_item_id(unit_id,'type') == 'u':
                    town['items'].remove(item)
                    losses -= 1
        history = save['privateState'].setdefault('attacksSent', [])
        record = dict(result)
        record.update(victim_id=active['victim_id'], time=timestamp_now())
        history.append(record)
        del history[:-30]
        if result.get('win'):
            position = next(index+1 for index,npc in enumerate(public_neighbors()) if str(npc['playerInfo']['pid']) == active['victim_id'])
            conquered = town.setdefault('universAttackWin', [])
            if position not in conquered:
                conquered.append(position)
        save['privateState']['activeAttack'] = None

    elif cmd == Constant.CMD_START_QUEST:
        quest_id = args[0]
        town_id = args[1]
        print(f"Start quest {quest_id}")

    elif cmd == Constant.CMD_END_QUEST:
        data = json.loads(args[0])
        town_id = data["map"]
        gold_gained = data["resources"]["g"]
        xp_gained = data["resources"]["x"]
        units = data["units"]
        win = data["win"] == 1
        duration_sec = data["duration"]
        voluntary_end = data["voluntary_end"] == 1
        quest_id = int(data["quest_id"])
        item_rewards = data["item_rewards"] if "item_rewards" in data else None
        activators_left = data["activators_left"] if "activators_left" in data else None
        difficulty = data["difficulty"]

        # Resources
        save["maps"][town_id]["coins"] += int(gold_gained)
        save["maps"][town_id]["xp"] += int(xp_gained)

        # Update quests data
        save["privateState"]["unlockedQuestIndex"] = max(quest_id + 1, save["privateState"]["unlockedQuestIndex"], 0)
        # save["privateState"]["questsRank"] = TODO 
        # save["maps"]["questTimes"] [quest_id] = TODO min (... , duration_sec)
        # save["maps"]["lastQuestTimes"] [quest_id] = TODO min (... , duration_sec)

        print(f"Ended quest {quest_id}.")

    elif cmd == Constant.CMD_ADD_COLLECTABLE:
        collection_id = args[0]
        collectible_id = args[1]
        # TODO 

    else:
        g.setdefault('unsupported_commands', set()).add(str(cmd)[:64])
        print(f"Unhandled command '{cmd}'")
        return
    
