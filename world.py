"""Playable exploration entries for the bundled training opponent."""
from sessions import session, public_neighbors, local_picture


def exploration_ranking(user_id):
    own = session(user_id)
    town_id = int(own['playerInfo']['default_map'])
    def entry(save, position, map_id=0):
        info, town = save['playerInfo'], save['maps'][map_id]
        return {'posicion': position, 'nivel': 1, 'user_id': str(info['pid']),
                'name': info['map_names'][map_id] if str(info['pid']) == user_id else info.get('name', info['map_names'][map_id]), 'level': int(town['level']),
                'race': town.get('race', 'h'), 'map': str(map_id), 'pic': local_picture(info.get('pic'))}
    entries = [entry(own, 0, town_id)]
    entries += [entry(npc, index+1) for index,npc in enumerate(public_neighbors()[:7])]
    return {'world_id': 0, 'continent': entries}
