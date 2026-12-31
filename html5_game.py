"""Reglas del cliente HTML5, aplicadas en el servidor sobre el guardado original.

El navegador solo pide acciones: aquí se comprueban costes, tiempos, espacio y
propiedad antes de tocar el guardado. El formato es el mismo que usaba el
cliente Flash, así que las partidas existentes siguen valiendo:

    map.items = [[id, x, y, orientación, collected_at, nivel, [unidades], {atributos}], ...]

(x, y) es la casilla frontal del edificio: ocupa x-w+1..x, y-h+1..y.
"""
import json
import math
import os
import random
import secrets
from collections import Counter

from bundle import QUESTS_DIR
from engine import timestamp_now
from get_game_config import get_game_config, get_item_from_id, get_level_from_xp
from get_player_info import ENEMY_PATROL_IDS, _maybe_respawn_enemies

TOWN_HALLS = {26, 139, 140, 141, 289, 321, 322, 50001, 50007, 50015, 50018, 50019}
TREES = {19, 20, 21}
STONES = {69, 70, 71, 72}
GOLDS = {73, 74, 75, 76}
REGEN_GOLD, REGEN_STONE = 80, 81
RESOURCES = {'g': 'coins', 'w': 'wood', 'f': 'food', 's': 'stone'}
RESOURCE_NAMES = {'g': 'oro', 'w': 'madera', 'f': 'comida', 's': 'piedra', 'c': 'cash'}
FARM, WORKER = 122, 71
MAX_POPULATION = 175
MAX_QUEUE = 10
BIG_TILE = 20
SELL_RATIO = 0.05
TREE_WOOD = 20
HARVEST_SECONDS = 3  # Segundos por recurso y aldeano libre.


class Rejected(Exception):
    """Acción no permitida: se responde con un mensaje y se deshace todo."""

    def __init__(self, code, message):
        super().__init__(code)
        self.code, self.message = code, message


# --------------------------------------------------------------- utilidades

def num(value, default=0):
    try:
        return int(float(value))
    except (TypeError, ValueError, OverflowError):
        return default


def attr(item_id, name, default=0):
    item = get_item_from_id(num(item_id, -1))
    return num(item.get(name), default) if item else default


def subcat(item_id):
    return attr(item_id, 'subcat_functional')


def is_unit(item_id):
    item = get_item_from_id(num(item_id, -1))
    return bool(item) and item.get('type') == 'u'


def is_enemy(item_id):
    return num(item_id) in ENEMY_PATROL_IDS


def is_worker(item_id):
    return is_unit(item_id) and subcat(item_id) == WORKER


# En este cliente las estatuas de Cristiano y Messi son monumentos de 3x3; en Flash siguen siendo de 1x1.
MONUMENTS = {50033: (3, 3), 50034: (3, 3)}


def size_of(item_id):
    if num(item_id) in MONUMENTS:
        return MONUMENTS[num(item_id)]
    return max(1, attr(item_id, 'width', 1)), max(1, attr(item_id, 'height', 1))


def integer(args, name, low=0, high=10 ** 6):
    value = args.get(name)
    if type(value) is not int or not low <= value <= high:
        raise Rejected('invalid_argument', 'La acción enviada no es válida.')
    return value


def normalize_town(town):
    """Completa las filas cortas del cliente antiguo. Las que no se entienden se apartan
    en `unknownItems`, sin borrarlas, y vuelven al mapa si el catálogo las reconoce."""
    rows, unknown = [], []
    for row in (town.get('items') or []) + (town.get('unknownItems') or []):
        if not isinstance(row, list) or len(row) < 3 or get_item_from_id(num(row[0], -1)) is None:
            unknown.append(row)
            continue
        row += [0, 0, 0, [], {}][len(row) - 3:] if len(row) < 8 else []
        for index in range(6):
            row[index] = num(row[index])
        if not isinstance(row[6], list):
            row[6] = []
        if not isinstance(row[7], dict):
            row[7] = {}
        rows.append(row)
    town['items'] = rows
    if unknown or 'unknownItems' in town:
        town['unknownItems'] = unknown
    for key in ('coins', 'wood', 'food', 'stone', 'xp', 'level'):
        town[key] = num(town.get(key), 1 if key == 'level' else 0)
    town['expansions'] = [num(value) for value in town.get('expansions') or [13]]
    return town


def grid_columns(town):
    """5 parcelas por lado (100x100) o 9 (180x180) en imperios ampliados."""
    wide = any(value > 25 for value in town['expansions'])
    return 9 if wide or any(max(row[1], row[2]) >= 100 for row in town['items']) else 5


def land_id(columns, x, y):
    return (y // BIG_TILE) * columns + x // BIG_TILE + 1


def footprint(item_id, x, y):
    width, height = size_of(item_id)
    return [(cx, cy) for cx in range(x - width + 1, x + 1) for cy in range(y - height + 1, y + 1)]


def occupied(town, ignore=None):
    cells = set()
    for row in town['items']:
        if row is ignore or is_unit(row[0]) or attr(row[0], 'category_id') == 6:
            continue
        cells.update(footprint(row[0], row[1], row[2]))
    return cells


def check_space(town, item_id, x, y, ignore=None):
    columns = grid_columns(town)
    limit = columns * BIG_TILE
    owned = set(town['expansions'])
    cells = footprint(item_id, x, y)
    if any(not (0 <= cx < limit and 0 <= cy < limit) or land_id(columns, cx, cy) not in owned for cx, cy in cells):
        raise Rejected('land_not_owned', 'Solo puedes construir dentro de tu territorio.')
    if not is_unit(item_id) and occupied(town, ignore).intersection(cells):
        raise Rejected('occupied', 'Ese espacio está ocupado.')


def find(town, args, prefix=''):
    item_id, x, y = (integer(args, prefix + name) for name in ('id', 'x', 'y'))
    for row in town['items']:
        if row[0] == item_id and row[1] == x and row[2] == y:
            return row
    raise Rejected('not_found', 'Ese elemento ya no está ahí. Se ha actualizado el mapa.')


def free_tile_near(town, building):
    """Primera casilla libre rodeando el edificio, empezando por el frente."""
    blocked = occupied(town)
    units = {(row[1], row[2]) for row in town['items'] if is_unit(row[0])}
    limit = grid_columns(town) * BIG_TILE
    width, height = size_of(building[0])
    fallback = None
    for ring in range(1, 12):
        x0, x1 = building[1] - width + 1 - ring, building[1] + ring
        y0, y1 = building[2] - height + 1 - ring, building[2] + ring
        cells = [(x, y1) for x in range(x1, x0 - 1, -1)] + [(x1, y) for y in range(y1, y0 - 1, -1)]
        cells += [(x0, y) for y in range(y1, y0 - 1, -1)] + [(x, y0) for x in range(x1, x0 - 1, -1)]
        for cell in cells:
            if not (0 <= cell[0] < limit and 0 <= cell[1] < limit) or cell in blocked:
                continue
            if cell not in units:
                return cell
            fallback = fallback or cell
    return fallback or (building[1], building[2])


def population(town):
    limit = sum(attr(row[0], 'population') for row in town['items'] if not is_unit(row[0]))
    used = 0
    for row in town['items']:
        if is_unit(row[0]):
            used += 0 if is_enemy(row[0]) else attr(row[0], 'population')
        else:
            used += sum(attr(unit, 'population') for unit in row[6])
            used += sum(attr(entry[0], 'population') for entry in queue_of(row))
    return used, min(limit, MAX_POPULATION) + num(town.get('increasedPopulation'))


def queue_of(row):
    queue = row[7].get('queue')
    return queue if isinstance(queue, list) else []


# ------------------------------------------------------------ cambios de estado

class Game:
    """Una partida bloqueada durante una petición, con el registro de cambios."""

    def __init__(self, save, town_index=0, now=None):
        if not 0 <= town_index < len(save['maps']):
            raise Rejected('invalid_argument', 'Ese imperio no existe.')
        self.save, self.player = save, save['playerInfo']
        self.town = normalize_town(save['maps'][town_index])
        self.town_index = town_index
        self.now = timestamp_now() if now is None else now
        self.private = save.setdefault('privateState', {})
        state = self.private.setdefault('html5', {})
        self.state = state
        state.setdefault('stats', {})
        self.changes, self.events = [], []

    # Registro para el navegador: [antes, después] con None en altas y bajas.
    def add(self, row):
        self.town['items'].append(row)
        self.changes.append([None, row])
        return row

    def remove(self, row):
        self.town['items'].remove(row)
        self.changes.append([row[:3], None])

    def touch(self, row, before=None):
        self.changes.append([before or row[:3], row])

    def count(self, key, amount=1):
        stats = self.state['stats']
        stats[key] = num(stats.get(key)) + amount

    def pay(self, kind, amount):
        amount = max(0, int(amount))
        if kind == 'c':
            holder, key = self.player, 'cash'
        elif kind in RESOURCES:
            holder, key = self.town, RESOURCES[kind]
        else:
            raise Rejected('not_available', 'Este elemento no se puede comprar.')
        if num(holder.get(key)) < amount:
            raise Rejected('not_enough', f'No tienes suficiente {RESOURCE_NAMES[kind]}: necesitas {amount}.')
        holder[key] = num(holder.get(key)) - amount

    def gain(self, kind, amount):
        amount = max(0, int(amount))
        if kind == 'c':
            self.player['cash'] = num(self.player.get('cash')) + amount
        elif kind in RESOURCES:
            self.town[RESOURCES[kind]] += amount

    def gain_xp(self, amount):
        self.town['xp'] += max(0, int(amount))
        levels = get_game_config()['levels']
        reached = min(get_level_from_xp(self.town['xp']), len(levels) - 1)
        while self.town['level'] < reached:
            self.town['level'] += 1
            reward = levels[self.town['level'] - 1]
            self.gain(reward['reward_type'], num(reward['reward_amount']))
            self.events.append({'type': 'level', 'level': self.town['level'], 'name': reward['name'],
                                'reward': reward['reward_type'], 'amount': num(reward['reward_amount'])})

    def spawn(self, unit_id, building):
        x, y = free_tile_near(self.town, building)
        return self.add([num(unit_id), x, y, 0, self.now, 0, [], {}])

    def settle(self):
        """Saca las unidades cuyo entrenamiento terminó, también sin conexión."""
        for row in list(self.town['items']):
            queue = queue_of(row)
            ready = [entry for entry in queue if entry[1] <= self.now]
            if not ready:
                if row[0] in (REGEN_GOLD, REGEN_STONE) and row[4] and self.now - row[4] >= attr(row[0], 'activation'):
                    before = row[:3]
                    row[0] = random.choice(sorted(GOLDS if row[0] == REGEN_GOLD else STONES))
                    row[4] = self.now
                    self.touch(row, before)
                continue
            row[7]['queue'] = [entry for entry in queue if entry[1] > self.now]
            if not row[7]['queue']:
                del row[7]['queue']
            for unit_id, _ in ready:
                self.spawn(unit_id, row)
                self.gain_xp(attr(unit_id, 'xp'))
                self.count(f'train:{num(unit_id)}')
                if is_worker(unit_id):
                    self.count('train:worker')
            self.touch(row)

    def open(self):
        """Puesta al día al entrar: entrenamientos y patrullas enemigas."""
        self.settle()
        before = len(self.town['items'])
        _maybe_respawn_enemies(self.save, self.town_index, self.now)
        if len(self.town['items']) != before:
            normalize_town(self.town)

    def resources(self):
        used, limit = population(self.town)
        return {key: self.town[key] for key in ('coins', 'wood', 'food', 'stone', 'xp', 'level')} | {
            'cash': num(self.player.get('cash')), 'population': used, 'populationMax': limit}

    def stored(self):
        """Regalos y edificios guardados más las tropas del almacén del cliente antiguo."""
        total = Counter(self.warehouse())
        for index, amount in enumerate(self.private.get('gifts') or []):
            total[str(index)] += num(amount)
        return {key: amount for key, amount in total.items() if amount > 0 and get_item_from_id(num(key, -1))}

    def warehouse(self):
        units = self.town.get('warehousedUnits') or {}
        if isinstance(units, list):  # Formato previo: una entrada por unidad.
            units = Counter(str(num(unit)) for unit in units)
        return {str(key): num(amount) for key, amount in units.items()}

    def change_stored(self, item_id, delta):
        units = self.warehouse()
        if delta < 0 and units.get(str(item_id), 0) > 0:
            units[str(item_id)] += delta
            self.town['warehousedUnits'] = {key: amount for key, amount in units.items() if amount > 0}
            return
        gifts = self.private.setdefault('gifts', [])
        gifts.extend([0] * (item_id + 1 - len(gifts)))
        gifts[item_id] = max(0, num(gifts[item_id]) + delta)
        while gifts and not num(gifts[-1]):
            gifts.pop()


# -------------------------------------------------------------------- acciones

def cmd_buy(game, args):
    item_id, x, y = integer(args, 'id'), integer(args, 'x'), integer(args, 'y')
    item = get_item_from_id(item_id)
    if item is None or (str(item.get('in_store')) not in ('1', '3') and item_id not in MACHINES) or num(item.get('cost')) <= 0:
        raise Rejected('not_available', 'Este elemento no está a la venta.')
    if item_id in MACHINES and any(row[0] == item_id for row in game.town['items']):
        raise Rejected('not_available', 'Solo puedes tener una máquina de este tipo.')
    if game.town['level'] < num(item.get('min_level')):
        raise Rejected('level', f'Necesitas el nivel {item["min_level"]}.')
    check_space(game.town, item_id, x, y)
    if is_unit(item_id):
        used, limit = population(game.town)
        if used + num(item['population']) > limit:
            raise Rejected('population', 'No hay población libre. Construye más casas.')
    game.pay(item['cost_type'], num(item['cost']))
    orientation = integer(args, 'o', 0, 9) if 'o' in args else 0
    game.add([item_id, x, y, min(orientation, max(0, num(item['max_frame'], 1) - 1)), game.now, 0, [], {}])
    game.gain_xp(num(item['xp']))
    game.count(f'build:{num(item["subcat_functional"])}')
    if num(item['category_id']) == 4:
        game.count('build:decoration')


def cmd_place_stored(game, args):
    item_id, x, y = integer(args, 'id'), integer(args, 'x'), integer(args, 'y')
    if not game.stored().get(str(item_id)):
        raise Rejected('not_found', 'No tienes ese elemento en el almacén.')
    check_space(game.town, item_id, x, y)
    game.change_stored(item_id, -1)
    game.add([item_id, x, y, 0, game.now, 0, [], {}])


def cmd_move(game, args):
    row = find(game.town, args)
    x, y = integer(args, 'nx'), integer(args, 'ny')
    if row[0] in TREES | STONES | GOLDS | {REGEN_GOLD, REGEN_STONE} or attr(row[0], 'category_id') == 6:
        raise Rejected('not_allowed', 'Los recursos del terreno no se pueden mover.')
    if is_unit(row[0]):
        limit = grid_columns(game.town) * BIG_TILE
        if x >= limit or y >= limit:
            raise Rejected('land_not_owned', 'Esa casilla está fuera del mapa.')
    else:
        check_space(game.town, row[0], x, y, ignore=row)
    before = row[:3]
    row[1], row[2] = x, y
    game.touch(row, before)


def cmd_move_units(game, args):
    """Guarda en bloque las posiciones de las tropas que han caminado."""
    moves = args.get('moves')
    if not isinstance(moves, list) or not 0 < len(moves) <= 200:
        raise Rejected('invalid_argument', 'La acción enviada no es válida.')
    used = set()
    for move in moves:
        if not isinstance(move, list) or len(move) != 5 or any(type(value) is not int for value in move):
            raise Rejected('invalid_argument', 'La acción enviada no es válida.')
        limit = grid_columns(game.town) * BIG_TILE
        if not is_unit(move[0]) or not (0 <= move[3] < limit and 0 <= move[4] < limit):
            continue
        # Un guardado de posición no debe romper la partida si la unidad ya no está.
        for row in game.town['items']:
            if row[:3] == move[:3] and id(row) not in used:
                used.add(id(row))
                row[1], row[2] = move[3], move[4]
                break


def cmd_orient(game, args):
    row = find(game.town, args)
    if is_unit(row[0]):
        raise Rejected('not_allowed', 'Las unidades no se pueden girar.')
    row[3] = (row[3] + 1) % max(1, attr(row[0], 'max_frame', 1))
    game.touch(row)


def _release(game, row):
    for unit in row[6]:
        game.spawn(unit, row)
    row[6] = []


def cmd_sell(game, args):
    row = find(game.town, args)
    item = get_item_from_id(row[0])
    if row[0] in TOWN_HALLS or is_enemy(row[0]) or attr(row[0], 'category_id') == 6 or row[0] in STONES | GOLDS | {REGEN_GOLD, REGEN_STONE}:
        raise Rejected('not_allowed', 'Este elemento no se puede vender.')
    _release(game, row)
    game.remove(row)
    if item['cost_type'] != 'c' and row[0] not in TREES:
        game.gain(item['cost_type'], num(item['cost']) * SELL_RATIO)


def cmd_store(game, args):
    row = find(game.town, args)
    if row[0] in TOWN_HALLS | TREES | STONES | GOLDS | {REGEN_GOLD, REGEN_STONE} or is_enemy(row[0]) or attr(row[0], 'category_id') == 6:
        raise Rejected('not_allowed', 'Este elemento no se puede guardar.')
    if queue_of(row):
        raise Rejected('busy', 'Espera a que termine el entrenamiento.')
    _release(game, row)
    game.remove(row)
    game.change_stored(row[0], 1)


def cmd_upgrade(game, args):
    row = find(game.town, args)
    target = get_item_from_id(attr(row[0], 'upgrades_to'))
    if is_unit(row[0]) or not target or not num(target['id']):
        raise Rejected('not_available', 'Este edificio no tiene más mejoras.')
    if game.town['level'] < num(target['min_level']):
        raise Rejected('level', f'Necesitas el nivel {target["min_level"]}.')
    if queue_of(row):
        raise Rejected('busy', 'Espera a que termine el entrenamiento.')
    if size_of(target['id']) != size_of(row[0]):
        check_space(game.town, num(target['id']), row[1], row[2], ignore=row)
    game.pay(target['cost_type'], num(target['cost']))
    old = get_item_from_id(row[0])
    if old['cost_type'] != 'c':
        game.gain(old['cost_type'], num(old['cost']) * SELL_RATIO)
    before = row[:3]
    row[0], row[5] = num(target['id']), 0
    row[3] = min(row[3], max(0, num(target['max_frame'], 1) - 1))
    game.touch(row, before)
    game.gain_xp(num(target['xp']))
    game.count('upgrade')


def seconds_to_collect(item_id):
    return float(get_item_from_id(item_id).get('activation') or 0)


def production(row, level):
    """Lo que rinde un edificio lleno; más aldeanos y más nivel rinden más."""
    item = get_item_from_id(row[0])
    base = num(item['collect'])
    workers = max(1, len(row[6]))
    amount = math.floor(base + (workers - 1) * base * 0.2)
    if item['collect_type'] == 'g':
        amount *= next((factor for top, factor in ((10, 1), (15, 2), (20, 3), (25, 4)) if level <= top), 5)
    return amount


def cmd_collect(game, args):
    row = find(game.town, args)
    item = get_item_from_id(row[0])
    kind = item['collect_type']
    if is_unit(row[0]) or row[0] in TREES | STONES | GOLDS or num(item['collect']) <= 0 or kind not in RESOURCE_NAMES:
        raise Rejected('not_available', 'Aquí no hay nada que recoger.')
    if num(item['unit_capacity']) > 0 and not row[6]:
        raise Rejected('no_workers', 'Envía un aldeano a trabajar aquí primero.')
    if game.now - row[4] < int(seconds_to_collect(row[0])):
        raise Rejected('not_ready', 'Todavía se está produciendo.')
    amount = production(row, game.town['level'])
    if subcat(row[0]) == FARM:  # Las granjas se reconstruyen con madera en cada cosecha.
        game.pay('w', round(num(item['collect']) / 3))
    game.gain(kind, amount)
    game.gain_xp(num(item['collect_xp']))
    row[4] = game.now
    game.touch(row)
    game.count(f'collect:{subcat(row[0])}')
    game.events.append({'type': 'collect', 'resource': kind, 'amount': amount, 'x': row[1], 'y': row[2]})


def cmd_harvest(game, args):
    row = find(game.town, args)
    if row[0] not in TREES | STONES | GOLDS:
        raise Rejected('not_available', 'Aquí no hay nada que recoger.')
    workers = sum(1 for other in game.town['items'] if is_worker(other[0]))
    if not workers:
        raise Rejected('no_workers', 'Necesitas un aldeano libre.')
    # Cupo temporal: impide talar el mapa de golpe con peticiones fabricadas.
    pool = game.state.setdefault('harvest', {'at': game.now, 'left': workers})
    left = min(workers + 1, float(pool['left']) + max(0, game.now - num(pool['at'])) * workers / HARVEST_SECONDS)
    if left < 1:
        raise Rejected('not_ready', 'Tus aldeanos todavía están trabajando.')
    pool.update(at=game.now, left=round(left - 1, 3))
    item = get_item_from_id(row[0])
    kind = item['collect_type']
    amount = num(item['collect']) or TREE_WOOD
    if row[0] in TREES:
        game.remove(row)
        game.count('harvest:w')
    else:
        before = row[:3]
        row[0] = REGEN_GOLD if row[0] in GOLDS else REGEN_STONE
        row[4] = game.now
        game.touch(row, before)
        game.count('harvest:' + kind)
    game.gain(kind, amount)
    game.gain_xp(num(item['collect_xp']))
    game.events.append({'type': 'collect', 'resource': kind, 'amount': amount, 'x': row[1], 'y': row[2]})


def cmd_push_unit(game, args):
    unit, building = find(game.town, args), find(game.town, args, 'b')
    capacity = attr(building[0], 'unit_capacity')
    if not is_unit(unit[0]) or is_enemy(unit[0]) or is_unit(building[0]) or not capacity or building[0] in TREES | STONES | GOLDS:
        raise Rejected('not_allowed', 'Esa unidad no puede entrar ahí.')
    if attr(building[0], 'collect') > 0 and not is_worker(unit[0]):
        raise Rejected('not_allowed', 'Solo los aldeanos pueden trabajar aquí.')
    if len(building[6]) >= capacity:
        raise Rejected('full', 'El edificio está lleno.')
    if not building[6]:
        building[4] = game.now  # La producción empieza con el primer trabajador.
    game.remove(unit)
    building[6].append(unit[0])
    game.touch(building)
    game.count(f'push:{subcat(building[0])}')


def cmd_pop_unit(game, args):
    row = find(game.town, args)
    if not row[6]:
        raise Rejected('not_found', 'No hay unidades dentro.')
    unit = row[6].pop()
    game.touch(row)
    game.spawn(unit, row)


def unit_cost(town, unit_id):
    """[(recurso, cantidad)] para entrenar, con herrería y universidad."""
    unit = get_item_from_id(unit_id)
    cost, kind = num(unit['cost']), unit['cost_type']
    owned = {subcat(row[0]) for row in town['items']}
    functional = subcat(unit_id)
    if (functional in (78, 79, 80) and 131 in owned) or (functional == 81 and 134 in owned):
        cost = math.floor(cost * 0.9)
    prices = [(kind, cost)]
    if kind == 'g' and functional != WORKER:
        prices.append(('f', cost * 2))
    return prices


def cmd_train(game, args):
    row = find(game.town, args)
    unit_id = attr(row[0], 'trains')
    if is_unit(row[0]) or not unit_id or not is_unit(unit_id):
        raise Rejected('not_available', 'Este edificio no entrena unidades.')
    queue = queue_of(row)
    if len(queue) >= MAX_QUEUE:
        raise Rejected('full', 'La cola de entrenamiento está llena.')
    used, limit = population(game.town)
    if used + attr(unit_id, 'population') > limit:
        raise Rejected('population', 'No hay población libre. Construye más casas.')
    for kind, amount in unit_cost(game.town, unit_id):
        game.pay(kind, amount)
    start = max([game.now] + [entry[1] for entry in queue])
    row[7]['queue'] = queue + [[unit_id, start + max(1, attr(unit_id, 'training_time', 5))]]
    game.touch(row)


def cmd_settle(game, args):
    """Recoge entrenamientos terminados; settle() ya se ejecuta siempre."""


def expansion_price(town):
    prices = get_game_config()['expansion_prices']
    return prices[min(max(len(town['expansions']) - 1, 0), len(prices) - 1)]


def cmd_expand(game, args):
    columns = grid_columns(game.town)
    land = integer(args, 'land', 1, columns * columns)
    owned = game.town['expansions']
    if land in owned:
        raise Rejected('not_available', 'Ese territorio ya es tuyo.')
    column, line = (land - 1) % columns, (land - 1) // columns
    if not any(abs((other - 1) % columns - column) + abs((other - 1) // columns - line) == 1 for other in owned):
        raise Rejected('not_available', 'Solo puedes ampliar hacia un territorio contiguo.')
    price = expansion_price(game.town)
    if args.get('with') == 'cash':
        game.pay('c', num(price['cash']))
    else:
        game.pay('g', num(price['coins']))
    owned.append(land)
    game.count('expand')


def cmd_name_map(game, args):
    name = args.get('name')
    name = ' '.join(name.split()) if isinstance(name, str) else ''
    if not 1 <= len(name) <= 24 or not name.isprintable():
        raise Rejected('invalid_argument', 'El nombre debe tener entre 1 y 24 caracteres.')
    names = game.player.setdefault('map_names', [''])
    names.extend([''] * (game.town_index + 1 - len(names)))
    names[game.town_index] = name
    game.count('name')


def cmd_exchange(game, args):
    values = get_game_config()['globals']
    game.pay('c', num(values['EXCHANGE_CASH'], 5))
    game.gain('g', num(values['EXCHANGE_GOLD'], 2500))


# ------------------------------------------------- máquinas del tiempo y del clima

WEATHER_MACHINE, TIME_MACHINE = 373, 1463
MACHINES = {WEATHER_MACHINE, TIME_MACHINE}
SKINS = (0, 1, 2, 4, 5, 6)  # Pradera, desierto, nieve, montaña, jungla y nubes.
# Relojes del cliente Flash que también adelanta un viaje en el tiempo.
OLD_CLOCKS = ('timestampLastBonus', 'kompuLastTimeStamp', 'timeStampTakeCare', 'timeStampTakeCareMonster', 'riderTimeStamp',
              'timeStampHeavySiegePeriod', 'timeStampHeavySiegeAttack', 'timeStampDartsReset', 'timeStampDartsNewFree', 'lastEnemySpawn')


def time_packets():
    return [(float(packet['hours']), num(packet['price'])) for packet in get_game_config()['globals']['TIME_MACHINE']]


def hourglasses(game):
    """Relojes de arena guardados, en la misma lista que usaba el cliente Flash."""
    kept = game.private.get('countTimePacket')
    kept = kept if isinstance(kept, list) else []
    return [max(0, num(kept[index])) if index < len(kept) else 0 for index in range(len(time_packets()))]


def needs(game, machine):
    if not any(row[0] == machine for row in game.town['items']):
        raise Rejected('not_available', 'Necesitas construir esa máquina en tu imperio.')


def cmd_time_buy(game, args):
    needs(game, TIME_MACHINE)
    packets, kept = time_packets(), hourglasses(game)
    index = integer(args, 'packet', 0, len(packets) - 1)
    game.pay('c', packets[index][1])
    kept[index] += 1
    game.private['countTimePacket'] = kept


def cmd_time_use(game, args):
    """Viajar al futuro equivale a que todo hubiera empezado antes."""
    needs(game, TIME_MACHINE)
    packets, kept = time_packets(), hourglasses(game)
    index = integer(args, 'packet', 0, len(packets) - 1)
    if not kept[index]:
        raise Rejected('not_available', 'Compra ese reloj de arena antes de usarlo.')
    kept[index] -= 1
    game.private['countTimePacket'] = kept
    seconds = int(packets[index][0] * 3600)
    for row in game.town['items']:
        if row[4] > 0:
            row[4] = max(1, row[4] - seconds)
        if queue_of(row):
            row[7]['queue'] = [[unit, end - seconds] for unit, end in queue_of(row)]
    for last in (game.state.get('skirmishes') or {}).values():
        if isinstance(last, dict) and num(last.get('at')):
            last['at'] = num(last['at']) - seconds
    for clock in OLD_CLOCKS:
        if num(game.private.get(clock)) > seconds:
            game.private[clock] = num(game.private[clock]) - seconds
    game.state['travelled'] = num(game.state.get('travelled')) + seconds
    game.settle()
    game.count('travel')
    game.events.append({'type': 'travel', 'seconds': seconds})


def skins_owned(game):
    unlocked = game.private.get('unlockedSkins')
    pairs = enumerate(unlocked) if isinstance(unlocked, list) else (unlocked or {}).items()
    return sorted({0, num(game.town.get('skin'))} | {num(key) for key, value in pairs if value in (True, 'true', 1)})


def cmd_skin(game, args):
    needs(game, WEATHER_MACHINE)
    skin = args.get('skin')
    if type(skin) is not int or skin not in SKINS:
        raise Rejected('invalid_argument', 'La acción enviada no es válida.')
    if skin not in skins_owned(game):
        game.pay('c', num(get_game_config()['globals']['COST_UNLOCK_SKIN']))
        unlocked = game.private.setdefault('unlockedSkins', {})
        if isinstance(unlocked, list):
            unlocked.extend([False] * (skin + 1 - len(unlocked)))
            unlocked[skin] = True
        else:
            unlocked[str(skin)] = True
    game.town['skin'] = skin


def market_day(game):
    return (game.now + num(game.state.get('travelled'))) // 86400


def market_prices(game):
    values = get_game_config()['globals']
    traded = game.state.get('trades') or {}
    if num(traded.get('day')) != market_day(game):
        traded = {}
    result = {}
    for kind in ('w', 's', 'f'):
        base = num(values['MARKET_BASE_COSTS'][kind])
        steps = num(traded.get(kind))
        price = base * (1 + float(values['MARKET_INCREMENT']) * steps)
        result[kind] = {'buy': round(price), 'sell': math.floor(price * float(values['MARKET_SELL_PERCENTAGE'])),
                        'left': max(0, 20 - abs(steps))}
    return result


def cmd_trade(game, args):
    kind, amount, sell = args.get('resource'), integer(args, 'amount', 100, 300), args.get('sell') is True
    if kind not in ('w', 's', 'f') or amount % 100:
        raise Rejected('invalid_argument', 'La acción enviada no es válida.')
    if not any(subcat(row[0]) == 132 for row in game.town['items']):
        raise Rejected('not_available', 'Construye un mercado para comerciar.')
    price = market_prices(game)[kind]
    if price['left'] < 1:
        raise Rejected('not_ready', 'El mercado no acepta más tratos hoy.')
    lots = amount // 100
    if sell:
        game.pay(kind, amount)
        game.gain('g', price['sell'] * lots)
    else:
        game.pay('g', price['buy'] * lots)
        game.gain(kind, amount)
    day = market_day(game)
    traded = game.state.get('trades') or {}
    if num(traded.get('day')) != day:
        traded = {'day': day}
    traded[kind] = num(traded.get(kind)) + (-1 if sell else 1)
    game.state['trades'] = traded


def cmd_kill(game, args):
    """Baja de una patrulla enemiga en el propio imperio."""
    row = find(game.town, args)
    if not is_enemy(row[0]):
        raise Rejected('not_allowed', 'Solo cuentan las tropas enemigas.')
    if not any(attr(other[0], 'attack') > 0 and not is_enemy(other[0]) and other[0] not in TREES for other in game.town['items']):
        raise Rejected('not_allowed', 'No tienes tropas para combatir.')
    # Como mucho una baja por segundo, con un margen de cinco seguidas.
    pool = game.state.setdefault('kills', {'at': game.now, 'left': 5})
    left = min(5, float(pool['left']) + max(0, game.now - num(pool['at'])))
    if left < 1:
        raise Rejected('not_ready', 'Demasiadas bajas seguidas.')
    pool.update(at=game.now, left=left - 1)
    game.remove(row)
    game.gain_xp(attr(row[0], 'collect_xp'))
    game.count('kill')


def cmd_objective(game, args):
    current = objective(game)
    if not current or current['id'] != integer(args, 'id'):
        raise Rejected('not_available', 'Ese objetivo ya no está activo.')
    if current['progress'] < current['goal']:
        raise Rejected('not_ready', 'Todavía no has completado el objetivo.')
    game.private.setdefault('completedMissions', []).append(current['id'])
    game.private.setdefault('rewardedMissions', []).append(current['id'])
    game.gain('g', current['reward'])
    game.gain_xp(current['xp'])
    game.events.append({'type': 'objective', 'title': current['title'], 'amount': current['reward']})


COMMANDS = {name[4:]: function for name, function in list(globals().items()) if name.startswith('cmd_')}


def execute(game, name, args):
    function = COMMANDS.get(name) if isinstance(name, str) else None
    if function is None or not isinstance(args, dict):
        raise Rejected('unknown_command', 'La acción enviada no es válida.')
    game.settle()
    function(game, args)


# ------------------------------------------------------------------- objetivos

# (id de misión original, título, ayuda, contador, meta). "own:N" cuenta edificios.
OBJECTIVES = (
    (2, 'Entrena un aldeano', 'Pulsa el ayuntamiento y luego «Entrenar».', 'train:worker', 1),
    (7, 'Construye una granja', 'Abre la tienda, pestaña Aldea → Recursos.', 'own:122', 1),
    (3, 'Envía un aldeano a la granja', 'Selecciona el aldeano y pulsa la granja.', 'push:122', 1),
    (4, 'Recoge comida', 'Cuando aparezca el icono sobre la granja, púlsalo.', 'collect:122', 1),
    (11, 'Entrena 2 aldeanos más', 'Los necesitas para recoger recursos.', 'train:worker', 3),
    (5, 'Tala un árbol', 'Selecciona un aldeano y pulsa un árbol.', 'harvest:w', 1),
    (8, 'Construye otra casa', 'Más casas permiten más población.', 'own:111', 3),
    (9, 'Construye un cuartel', 'Tienda → Ejército → Infantería.', 'own:31x', 1),
    (10, 'Entrena 3 lanceros', 'Pulsa el cuartel y luego «Entrenar».', 'train:509', 3),
    (12, 'Construye un molino', 'Produce comida mientras no estás.', 'own:121', 1),
    (13, 'Envía un aldeano al molino', 'Selecciona el aldeano y pulsa el molino.', 'push:121', 1),
    (19, 'Derrota a 2 trolls', 'Selecciona tus tropas y pulsa un troll.', 'kill', 2),
    (27, 'Construye una mina de oro', 'Tienda → Aldea → Recursos.', 'own:124g', 1),
    (28, 'Envía un aldeano a la mina', 'Sin aldeanos la mina no produce.', 'push:124', 1),
    (29, 'Construye una arquería', 'Tienda → Ejército → Arqueros.', 'own:32x', 1),
    (30, 'Entrena 3 arqueros', 'Pulsa la arquería y luego «Entrenar».', 'train:516', 3),
    (43, 'Gana una escaramuza', 'Abre «Batallas» y elige una isla.', 'skirmish', 1),
    (24, 'Ten 3 granjas', 'Alimentan a tus soldados.', 'own:122', 3),
    (25, 'Cosecha 5 veces', 'Las granjas gastan un poco de madera.', 'collect:122', 5),
    (34, 'Tala 5 árboles', 'La madera es la base de tus edificios.', 'harvest:w', 5),
    (36, 'Construye 2 torres más', 'Defienden tu ayuntamiento.', 'build:211', 2),
    (32, 'Coloca 5 decoraciones', 'Haz más bonito tu imperio.', 'build:decoration', 5),
    (33, 'Ponle nombre a tu imperio', 'Pulsa el nombre, arriba a la izquierda.', 'name', 1),
    (39, 'Construye un establo', 'Tienda → Ejército → Caballería.', 'own:33x', 1),
    (40, 'Entrena 3 caballeros', 'Rápidos y resistentes.', 'train:512', 3),
    (45, 'Construye un aserradero', 'Madera sin talar más árboles.', 'own:124w', 1),
    (37, 'Levanta 20 murallas', 'Protege la entrada del imperio.', 'own:221', 20),
)


def _progress(game, counter):
    if not counter.startswith('own:'):
        return num(game.state['stats'].get(counter))
    wanted, total = counter[4:], 0
    for row in game.town['items']:
        if is_unit(row[0]):
            continue
        if wanted.endswith('x'):
            total += str(attr(row[0], 'subcategory_id')) == wanted[:-1]
        elif wanted[-1].isalpha():
            total += subcat(row[0]) == int(wanted[:-1]) and get_item_from_id(row[0])['collect_type'] == wanted[-1]
        else:
            total += subcat(row[0]) == int(wanted)
    return total


def objective(game):
    done = {num(value) for value in game.private.get('rewardedMissions') or []}
    for index, (mission, title, hint, counter, goal) in enumerate(OBJECTIVES):
        if mission not in done:
            return {'id': mission, 'title': title, 'hint': hint, 'goal': goal, 'step': index + 1,
                    'total': len(OBJECTIVES), 'progress': min(goal, _progress(game, counter)),
                    'reward': 50 + index * 25, 'xp': 5 + index * 3}
    return None


# ----------------------------------------------------------------- escaramuzas

SAME = [5, 5, 5, 5, 5]
SKIRMISHES = (
    # id, nombre, terreno, oro, nivel, parcelas (fotograma 1-14 del terreno; 5 = mar)
    ('100000006', 'Isla de los trolls', 1001, 1500, 1,
     SAME + [5, 10, 6, 11, 5] + [5, 12, 7, 13, 5] + SAME + SAME),
    ('100000008', 'Isla de los esqueletos', 1004, 2500, 3,
     SAME + [5, 10, 14, 11, 5] + [5, 8, 3, 9, 5] + [5, 12, 7, 13, 5] + SAME),
    ('100000007', 'Isla helada', 1002, 3500, 5,
     SAME + [5, 10, 6, 11, 5] + [5, 12, 7, 13, 5] + SAME + SAME),
    ('100000012', 'Fortaleza de la selva', 1005, 6000, 8,
     SAME + [5, 10, 14, 11, 5] + [5, 12, 3, 9, 5] + [5, 5, 12, 13, 5] + SAME),
)
SEA_FRAME = 5
MAX_SQUAD = 40


def skirmish_by_id(mission):
    return next((entry for entry in SKIRMISHES if entry[0] == mission), None)


def quest_items(mission):
    with open(os.path.join(QUESTS_DIR, mission + '.json'), encoding='utf-8') as source:
        rows = json.load(source)['map']['items']
    town = normalize_town({'items': [list(row) for row in rows], 'expansions': [13]})
    # Las unidades humanas de estos mapas son prisioneros del guion original.
    return [row for row in town['items'] if not is_unit(row[0])
            or get_item_from_id(row[0]).get('race') in ('t', 'e', 'a')]


def village_items(town):
    town = normalize_town(town)
    rows = [[row[0], row[1], row[2], row[3], 0, 0, [], {}] for row in town['items'] if not is_enemy(row[0])]
    return rows


def foes(rows):
    """Lo que hay que derrotar: tropas y edificios que atacan, más el ayuntamiento."""
    return [row for row in rows if (is_unit(row[0]) and not is_worker(row[0])) or row[0] in TOWN_HALLS
            or (attr(row[0], 'attack') > 0 and row[0] not in TREES and attr(row[0], 'category_id') != 4)]


def reachable(rows, tiles, columns):
    """Casillas de tierra unidas a pie; las murallas cuentan porque se derriban."""
    limit = columns * BIG_TILE
    solid = set()
    for row in rows:
        if not is_unit(row[0]) and str(get_item_from_id(row[0]).get('race')) == 'n':
            solid.update(footprint(row[0], row[1], row[2]))

    def land(cell):
        x, y = cell
        return (0 <= x < limit and 0 <= y < limit and cell not in solid
                and (not tiles or tiles[land_id(columns, x, y) - 1] != SEA_FRAME))
    return land


def spawn_point(rows, tiles, columns):
    """Punto de desembarco: tierra firme alejada del enemigo pero conectada."""
    enemies = foes(rows)
    land = reachable(rows, tiles, columns)
    seeds = [(row[1], row[2]) for row in enemies if land((row[1], row[2]))]
    if not seeds:
        return columns * BIG_TILE // 2, columns * BIG_TILE // 2
    distance, frontier = {seed: 0 for seed in seeds}, list(seeds)
    blocked = {cell for row in rows if not is_unit(row[0]) for cell in footprint(row[0], row[1], row[2])}
    while frontier:
        following = []
        for x, y in frontier:
            for cell in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)):
                if cell not in distance and land(cell):
                    distance[cell] = distance[(x, y)] + 1
                    following.append(cell)
        frontier = following

    def room(cell):  # Hueco para desplegar varias unidades juntas.
        around = [(cell[0] + dx, cell[1] + dy) for dx in range(-2, 3) for dy in range(-2, 3)]
        return all(other in distance and other not in blocked for other in around)
    options = [cell for cell in distance if 12 <= distance[cell] <= 30 and room(cell)]
    options = options or [cell for cell in distance if cell not in blocked]
    return max(options, key=lambda cell: (min(distance[cell], 22), cell[0] + cell[1]))


def start_skirmish(game, mission, squad, village=None):
    """Registra la batalla en el guardado y devuelve el escenario."""
    if village is None:
        entry = skirmish_by_id(mission)
        if entry is None:
            raise Rejected('not_found', 'Esa batalla no existe.')
        _, name, terrain, gold, level, tiles = entry
        if game.town['level'] < level:
            raise Rejected('level', f'Necesitas el nivel {level}.')
        rows, columns = quest_items(mission), 5
        won = game.state.setdefault('skirmishes', {}).get(mission)
        if won:
            gold = gold // 4
    else:
        rows, columns = village_items(village['town']), grid_columns(village['town'])
        name, terrain, tiles, mission = village['name'], 1000 + num(village['town'].get('skin')), None, 'v:' + village['id']
        gold = min(1500, 200 + 60 * num(village['town'].get('level'), 1))
    if not isinstance(squad, list) or not 0 < len(squad) <= MAX_SQUAD:
        raise Rejected('no_army', 'Elige al menos una unidad de combate.')
    pool, units = list(game.town['items']), []
    for member in squad:
        row = next((row for row in pool if row[:3] == member), None)
        if row is None or not is_unit(row[0]) or is_enemy(row[0]) or is_worker(row[0]):
            raise Rejected('not_found', 'Una de las unidades elegidas ya no está disponible.')
        pool.remove(row)
        units.append(row[:3])
    last = game.state.setdefault('skirmishes', {}).get(mission) or {}
    wait = (300 if village is None else 1800) - (game.now - num(last.get('at')))
    if wait > 0:
        raise Rejected('not_ready', f'Podrás volver a esta batalla en {wait // 60 + 1} min.')
    enemies = foes(rows)
    if not enemies:
        raise Rejected('not_available', 'Ese imperio no tiene defensas que combatir.')
    battle = {'token': secrets.token_urlsafe(18), 'mission': mission, 'name': name, 'gold': gold,
              'at': game.now, 'units': units, 'enemies': dict(Counter(str(row[0]) for row in enemies))}
    game.state['battle'] = battle
    x, y = spawn_point(rows, tiles, columns)
    return {'token': battle['token'], 'name': name, 'gold': gold, 'terrain': terrain, 'tiles': tiles,
            'columns': columns, 'expansions': None if tiles else village['town']['expansions'],
            'items': rows, 'spawn': [x, y], 'units': units, 'enemies': [row[:3] for row in enemies]}


def finish_skirmish(game, args):
    """Valida el resultado contra lo registrado al empezar y paga una sola vez."""
    battle = game.state.get('battle')
    token = args.get('token')
    if not battle or not isinstance(token, str) or not secrets.compare_digest(token.encode(), battle['token'].encode()):
        raise Rejected('not_found', 'Esa batalla ya ha terminado.')
    kills, lost = args.get('kills'), args.get('lost')
    if not isinstance(kills, dict) or not isinstance(lost, list) or len(lost) > MAX_SQUAD:
        raise Rejected('invalid_argument', 'El resultado de la batalla no es válido.')
    enemies, xp, total = battle['enemies'], 0, 0
    for item_id, amount in kills.items():
        if type(amount) is not int or not 0 <= amount <= num(enemies.get(item_id)):
            raise Rejected('invalid_argument', 'El resultado de la batalla no es válido.')
        xp += attr(item_id, 'collect_xp') * amount
        total += amount
    if game.now - num(battle['at']) < min(60, max(3, total // 2)):
        raise Rejected('not_ready', 'La batalla ha terminado demasiado pronto.')
    remaining = [list(unit) for unit in battle['units']]
    for unit in lost:
        if unit not in remaining:
            raise Rejected('invalid_argument', 'El resultado de la batalla no es válido.')
        remaining.remove(unit)
    won = total == sum(enemies.values()) and bool(remaining)
    for unit in lost:
        row = next((row for row in game.town['items'] if row[:3] == unit), None)
        if row is not None:
            game.remove(row)
    gold = num(battle['gold']) if won else 0
    if won:
        game.gain('g', gold)
        game.state['skirmishes'][battle['mission']] = {'at': game.now}
        game.count('skirmish')
    game.count('kill', total)
    game.gain_xp(min(xp, 7500))
    del game.state['battle']
    return {'won': won, 'gold': gold, 'xp': min(xp, 7500), 'kills': total, 'lost': len(lost)}


def list_skirmishes(game):
    history = game.state.get('skirmishes') or {}
    result = []
    for mission, name, terrain, gold, level, _ in SKIRMISHES:
        past = history.get(mission)
        enemies = Counter(row[0] for row in foes(quest_items(mission)))
        result.append({'id': mission, 'name': name, 'terrain': terrain, 'level': level,
                       'gold': gold // 4 if past else gold, 'won': bool(past),
                       'wait': max(0, 300 - (game.now - num(past['at']))) if past else 0,
                       'enemies': [[item_id, amount] for item_id, amount in enemies.most_common()]})
    return result
