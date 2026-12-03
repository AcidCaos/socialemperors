"""Request-local player state backed by transactional database saves."""
import copy
import json
import os
import random
import uuid

from flask import g, session as browser_session

import database
from bundle import VILLAGES_DIR
from constants import Constant
from engine import timestamp_now
from version import version_code, migrate_loaded_save

__villages = {}
with open(os.path.join(VILLAGES_DIR, 'initial.json')) as source:
    __initial_village = json.load(source)


def load_saved_villages():
    # Only bundled NPCs are shared in memory. Player saves are fetched on demand.
    for filename in os.listdir(VILLAGES_DIR):
        if filename == 'initial.json' or not filename.endswith('.json'):
            continue
        with open(os.path.join(VILLAGES_DIR, filename)) as source:
            village = json.load(source)
        migrate_loaded_save(village)
        try:
            strategy = int(village['privateState'].get('strategy', 8))
        except (ValueError, TypeError):
            strategy = 8
        village['privateState']['strategy'] = strategy if strategy in (7, 8, 9, 10) else 8
        __villages[str(village['playerInfo']['pid'])] = village


def new_village(user_id=None, name='My Empire'):
    user_id = user_id or str(uuid.uuid4())
    village = copy.deepcopy(__initial_village)
    village['version'] = version_code
    village['playerInfo']['pid'] = user_id
    village['playerInfo']['map_names'][0] = name
    village['maps'][0]['timestamp'] = timestamp_now()
    village['privateState']['dartsRandomSeed'] = random.randrange(2**16)
    g.setdefault('game_saves', {})[user_id] = village
    database.write_save(user_id, village)
    return user_id


def session(USERID):
    # This guard applies even if a caller forgets the route-level ownership check.
    if USERID != browser_session.get('USERID'):
        return None
    cache = g.setdefault('game_saves', {})
    if USERID not in cache:
        save = database.load_save(USERID)
        if save is not None:
            migrate_loaded_save(save)
        cache[USERID] = save
    enforce_test_cash(cache[USERID])
    return cache[USERID]


def lock_session(USERID):
    save = database.load_save(USERID, lock=True)
    if save is not None:
        migrate_loaded_save(save)
    g.setdefault('game_saves', {})[USERID] = save
    if g.get('current_account') is not None:
        g.current_account = database.account_by_id(USERID)
    enforce_test_cash(save)
    return save


def all_saves_userid():
    user_id = browser_session.get('USERID')
    return [user_id] if user_id and session(user_id) is not None else []


def all_userid():
    return list(__villages) + all_saves_userid()


def save_info(USERID):
    save = session(USERID)
    index = save['playerInfo']['default_map']
    return {'userid': USERID, 'name': save['playerInfo']['map_names'][index],
            'xp': save['maps'][index]['xp'], 'level': save['maps'][index]['level']}


def all_saves_info():
    return [save_info(user_id) for user_id in all_saves_userid()]


def neighbor_session(USERID):
    # Registered players' private state is never exposed through neighbor APIs.
    village = copy.deepcopy(__villages.get(USERID))
    if village:
        village['playerInfo']['pic'] = local_picture(village['playerInfo'].get('pic'))
    return village


def public_neighbors():
    arthurs = {Constant.NEIGHBOUR_ARTHUR_GUINEVERE_1,
               Constant.NEIGHBOUR_ARTHUR_GUINEVERE_2,
               Constant.NEIGHBOUR_ARTHUR_GUINEVERE_3}
    return [v for key, v in __villages.items() if key not in arthurs]


def local_picture(value):
    return value if isinstance(value, str) and value.startswith('/img/profile/') else '/img/profile/1025.png'


def fb_friends_str(USERID):
    return [{'uid': v['playerInfo']['pid'],
             'pic_square': local_picture(v['playerInfo'].get('pic'))}
            for v in public_neighbors()]


def neighbors(USERID):
    result = []
    for village in public_neighbors():
        neighbor = copy.deepcopy(village['playerInfo'])
        neighbor['pic'] = local_picture(neighbor.get('pic'))
        for key in ('coins', 'xp', 'level', 'stone', 'wood', 'food'):
            neighbor[key] = village['maps'][0][key]
        result.append(neighbor)
    return result


def save_session(USERID):
    village = session(USERID)
    if village is None:
        raise ValueError('No authenticated save')
    database.write_save(USERID, village)


TEST_CASH = 1_000_000  # Leaves room for arithmetic performed by the original Flash client.


def enforce_test_cash(save):
    # Test cash is a real persisted balance. It is granted when the mode is
    # enabled and can be refilled explicitly from the administration panel;
    # loading a page must never restore it silently.
    return save
