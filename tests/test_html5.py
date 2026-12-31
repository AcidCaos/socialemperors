"""API del cliente HTML5: cuentas, recursos, reglas de juego y batallas."""
import json
import os
import re
import stat
import subprocess
import sys
import time
import uuid

import pytest

import database
import html5_game as rules
import server
from get_game_config import get_game_config

PASSWORD = 'clave-segura-123'


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.delenv('DATABASE_URL', raising=False)
    monkeypatch.delenv('RENDER', raising=False)
    monkeypatch.setenv('LOCAL_DATABASE_PATH', str(tmp_path / 'game.sqlite3'))
    database.initialize()
    server.app.config.update(TESTING=True)
    return server.app.test_client()


class Player:
    """Un navegador con sesión propia."""

    def __init__(self, http=None):
        self.http = http or server.app.test_client()
        self.csrf = self.http.get('/api/html5/session').json['csrf']

    def post(self, path, body=None, **headers):
        return self.http.post(path, json=body or {}, headers={'X-CSRF-Token': self.csrf, **headers})

    def register(self, name=None):
        self.name = name or 'u' + uuid.uuid4().hex[:10]
        answer = self.post('/api/html5/register', {'username': self.name, 'password': PASSWORD, 'email': self.name + '@example.com'})
        assert answer.status_code == 200, answer.data
        self.csrf = answer.json['csrf']
        return self

    def save(self):
        answer = self.http.get('/api/game-save')
        assert answer.status_code == 200, answer.data
        return answer.json

    def do(self, cmd, **args):
        return self.post('/api/html5/command', {'cmd': cmd, 'args': args})

    def edit(self, change):
        """Modifica el guardado directamente para preparar un escenario."""
        with database.connection() as conn:
            row = conn.execute('SELECT s.user_id,s.payload FROM game_saves s JOIN accounts a ON a.user_id=s.user_id WHERE a.username=?', (self.name,)).fetchone()
            save = json.loads(row[1])
            change(save, save['maps'][0])
            conn.execute('UPDATE game_saves SET payload=? WHERE user_id=?', (json.dumps(save), row[0]))
        return row[0]


@pytest.fixture()
def player(client):
    return Player(client).register()


def rich(save, town):
    town.update(coins=10 ** 6, wood=10 ** 6, stone=10 ** 6, food=10 ** 6)
    save['playerInfo']['cash'] = 1000


def rows(player, item_id):
    return [row for row in player.save()['map']['items'] if row[0] == item_id]


# ------------------------------------------------------------ recursos y página

@pytest.mark.parametrize('path', ['images_new/CESPED.jpg', 'images_new/NIEVE.jpg', 'buildingthumbs/arbol1.jpg',
                                  'buildingthumbs/casa1.jpg', 'html5/sprites/casa1.json', 'html5/sprites/casa1.webp',
                                  'html5/ui/gold.webp'])
def test_assets_route_serves_the_files_that_were_404(client, path):
    answer = client.get('/assets/' + path)
    assert answer.status_code == 200 and len(answer.data) > 100


@pytest.mark.parametrize('path', ['../server.py', '..%2fserver.py', 'html5/../../server.py'])
def test_assets_route_cannot_escape(client, path):
    assert client.get('/assets/' + path).status_code == 404


def test_every_catalog_image_exists(client):
    items = client.get('/api/html5/catalog').json
    assert isinstance(items, list) and len(items) > 1600
    assert {'id', 'name', 'type', 'width', 'height', 'life', 'attack', 'thumb'} <= set(items[0])
    base = server.ASSETS_DIR
    for item in items:
        if item['thumb']:
            assert os.path.isfile(os.path.join(base, item['thumb'].removeprefix('/assets/')))
        if item['sprite']:
            for suffix in ('.json', '.webp'):
                assert os.path.isfile(os.path.join(base, item['sprite'].split('?')[0].removeprefix('/assets/') + suffix))
        if item['in_store'] == 1:
            assert item['thumb'] or item['sprite'], item['name']


def test_catalog_is_compressed_and_revalidated(client):
    first = client.get('/api/html5/catalog', headers={'Accept-Encoding': 'br'})
    assert first.headers['Content-Encoding'] == 'br' and len(first.data) < 200_000
    again = client.get('/api/html5/catalog', headers={'Accept-Encoding': 'br', 'If-None-Match': first.headers['ETag']})
    assert again.status_code == 304


def test_page_has_no_flash_or_ruffle(player):
    for path in ('/play.html', '/html5', '/html5/'):
        page = player.http.get(path)
        assert page.status_code == 200
        text = page.get_data(as_text=True).lower()
        assert 'ruffle' not in text and '.swf' not in text and '<embed' not in text and '<object' not in text
    script = page.get_data(as_text=True).split('/html5-client/')[1].split('"')[0]
    answer = player.http.get('/html5-client/' + script)
    assert answer.status_code == 200 and 'immutable' in answer.headers['Cache-Control']


def test_play_sends_visitors_to_login(client):
    assert client.get('/play.html').headers['Location'] == '/html5'
    assert client.get('/html5').status_code == 200


# --------------------------------------------------------------------- cuentas

def test_register_login_logout(client):
    player = Player(client).register('maria_1')
    assert client.get('/api/html5/session').json['authenticated']
    assert player.save()['playerInfo']['username'] == 'maria_1'
    player.csrf = player.post('/api/html5/logout').json['csrf']
    assert client.get('/api/game-save').status_code == 401
    bad = player.post('/api/html5/login', {'username': 'maria_1', 'password': 'otra-clave-999'})
    assert bad.status_code == 401 and 'incorrectos' in bad.json['message']
    good = player.post('/api/html5/login', {'username': 'MARIA_1@example.com', 'password': PASSWORD})
    assert good.status_code == 200 and good.json['username'] == 'maria_1'


@pytest.mark.parametrize('fields,status', [
    ({'username': 'ab', 'password': PASSWORD, 'email': 'a@example.com'}, 400),
    ({'username': 'valido', 'password': 'corta', 'email': 'a@example.com'}, 400),
    ({'username': 'valido', 'password': PASSWORD, 'email': 'no-es-correo'}, 400),
    ({'username': ['x'], 'password': PASSWORD, 'email': 'a@example.com'}, 400),
])
def test_register_validation(client, fields, status):
    answer = Player(client).post('/api/html5/register', fields)
    assert answer.status_code == status and answer.json['message']


def test_duplicate_user_and_form_login_share_accounts(client):
    Player(client).register('pepe')
    assert Player().post('/api/html5/register', {'username': 'pepe', 'password': PASSWORD, 'email': 'z@example.com'}).status_code == 409
    other = server.app.test_client()
    csrf = other.get('/').get_data(as_text=True).split('name="csrf" value="')[1].split('"')[0]
    answer = other.post('/', data={'csrf': csrf, 'username': 'pepe', 'password': PASSWORD})
    assert answer.headers['Location'] == '/play.html'
    assert other.get('/play.html').status_code == 200


def test_csrf_and_origin_are_required(player):
    body = {'cmd': 'exchange', 'args': {}}
    assert player.http.post('/api/html5/command', json=body).status_code == 403
    assert player.post('/api/html5/command', body, Origin='https://malo.example').status_code == 403
    assert player.post('/api/html5/command', body, **{'X-Game-Generation': '77'}).status_code == 409


def test_secret_key_survives_restarts_and_is_shared(tmp_path):
    env = {**os.environ, 'LOCAL_DATABASE_PATH': str(tmp_path / 'a.sqlite3')}
    env.pop('SECRET_KEY', None)
    code = 'from accounts import persistent_secret_key as k; print(k())'
    runs = [subprocess.Popen([sys.executable, '-c', code], env=env, stdout=subprocess.PIPE, text=True) for _ in range(3)]
    keys = {run.communicate()[0].strip().splitlines()[-1] for run in runs}
    assert len(keys) == 1 and len(keys.pop()) == 64
    assert stat.S_IMODE((tmp_path / '.secret_key').stat().st_mode) == 0o600


# --------------------------------------------------------------- reglas de juego

def test_game_save_contract(player):
    data = player.save()
    assert {'playerInfo', 'map', 'privateState', 'neighbors', 'resources', 'objective'} <= set(data)
    assert all(len(row) == 8 and isinstance(row[6], list) and isinstance(row[7], dict) for row in data['map']['items'])
    assert data['resources']['populationMax'] == 11 and data['resources']['population'] == 6
    assert any(row[0] in rules.ENEMY_PATROL_IDS for row in data['map']['items'])


def test_buy_charges_and_persists(player):
    before = player.save()['resources']
    answer = player.do('buy', id=10, x=47, y=55)
    assert answer.status_code == 200, answer.data
    assert answer.json['resources']['wood'] == before['wood'] - 60
    assert answer.json['changes'][0][1][:3] == [10, 47, 55]
    assert rows(player, 10)[0][1:3] == [47, 55]


@pytest.mark.parametrize('args,error', [
    (dict(id=10, x=52, y=52), 'occupied'), (dict(id=10, x=10, y=10), 'land_not_owned'), (dict(id=10, x=40, y=45), 'land_not_owned'),
    (dict(id=22, x=48, y=58), 'not_enough'), (dict(id=26, x=47, y=55), 'not_available'), (dict(id=999999, x=47, y=55), 'not_available'),
    (dict(id='10', x=47, y=55), 'invalid_argument'), (dict(id=10, x=-1, y=5), 'invalid_argument'), (dict(id=True, x=1, y=5), 'invalid_argument'),
])
def test_buy_rejections_leave_the_save_untouched(player, args, error):
    before = player.save()['resources']
    answer = player.do('buy', **args)
    assert (answer.status_code, answer.json['error']) == (409, error)
    assert player.save()['resources'] == before


def test_retry_with_same_request_is_not_charged_twice(player):
    body = {'cmd': 'buy', 'args': {'id': 10, 'x': 47, 'y': 55}, 'request': 'reintento-0001'}
    first, second = player.post('/api/html5/command', body), player.post('/api/html5/command', body)
    assert second.json['duplicate'] and first.json['resources'] == second.json['resources']
    assert len(rows(player, 10)) == 1


def test_villager_farm_cycle(player):
    now = time.time()
    assert player.do('buy', id=10, x=47, y=55).status_code == 200
    assert player.do('train', id=26, x=52, y=52).status_code == 200
    assert not rows(player, 500)
    player.edit(lambda save, town: [row[7].update(queue=[[500, int(now) - 1]]) for row in town['items'] if row[7].get('queue')])
    villager = rows(player, 500)[0]
    assert player.do('collect', id=10, x=47, y=55).json['error'] == 'no_workers'
    pushed = player.do('push_unit', id=500, x=villager[1], y=villager[2], bid=10, bx=47, by=55)
    assert pushed.status_code == 200 and not rows(player, 500)
    assert player.do('collect', id=10, x=47, y=55).json['error'] == 'not_ready'
    player.edit(lambda save, town: [row.__setitem__(4, int(now) - 40) for row in town['items'] if row[0] == 10])
    food = player.save()['resources']['food']
    done = player.do('collect', id=10, x=47, y=55)
    assert done.json['resources']['food'] == food + 15 and done.json['events'][0]['resource'] == 'f'
    assert player.do('collect', id=10, x=47, y=55).json['error'] == 'not_ready'
    assert player.do('pop_unit', id=10, x=47, y=55).status_code == 200
    assert len(rows(player, 500)) == 1


def test_harvest_needs_workers_and_is_limited(player):
    player.edit(rich)
    trees = [row for row in player.save()['map']['items'] if row[0] in rules.TREES]
    assert player.do('harvest', id=trees[0][0], x=trees[0][1], y=trees[0][2]).json['error'] == 'no_workers'
    player.edit(lambda save, town: town['items'].append([500, 50, 58, 0, 0, 0, [], {}]))
    answers = [player.do('harvest', id=row[0], x=row[1], y=row[2]) for row in trees[:5]]
    assert answers[0].status_code == 200 and answers[-1].json['error'] == 'not_ready'
    assert answers[0].json['events'][0] == {'type': 'collect', 'resource': 'w', 'amount': 20, 'x': trees[0][1], 'y': trees[0][2]}


def test_move_sell_store_upgrade(player):
    player.edit(rich)
    assert player.post('/api/game-save/move', dict(id=1, x=44, y=50, nx=44, ny=58)).status_code == 200
    assert player.do('move', id=1, x=44, y=58, nx=52, ny=52).json['error'] == 'occupied'
    assert player.do('move', id=1, x=44, y=58, nx=45, ny=58).status_code == 200  # Se solapa consigo misma.
    assert player.do('upgrade', id=1, x=45, y=58).json['changes'][-1][1][0] == 2
    assert player.do('orient', id=2, x=45, y=58).json['changes'][-1][1][3] == 1
    assert player.do('store', id=2, x=45, y=58).json['stored'] == {'2': 1}
    assert player.do('place_stored', id=2, x=45, y=58).json['stored'] == {}
    assert player.do('place_stored', id=2, x=48, y=58).json['error'] == 'not_found'
    wood = player.save()['resources']['wood']
    assert player.do('sell', id=2, x=45, y=58).json['resources']['wood'] == wood + 3
    assert player.do('sell', id=26, x=52, y=52).json['error'] == 'not_allowed'


def test_training_respects_population(player):
    player.edit(rich)
    answers = [player.do('train', id=26, x=52, y=52) for _ in range(6)]
    assert [answer.status_code for answer in answers] == [200] * 5 + [409]
    assert answers[-1].json['error'] == 'population'


def test_expand_only_to_adjacent_land(player):
    player.edit(rich)
    assert player.do('expand', land=1).json['error'] == 'not_available'
    assert player.do('expand', land=14).status_code == 200
    assert player.save()['map']['expansions'] == [13, 14]


def test_market_exchange_and_name(player):
    player.edit(rich)
    assert player.do('trade', resource='w', amount=100).json['error'] == 'not_available'
    player.edit(lambda save, town: town['items'].append([23, 48, 58, 0, 0, 0, [], {}]))
    bought = player.do('trade', resource='s', amount=200).json
    assert bought['resources']['coins'] == 10 ** 6 - 300 and bought['resources']['stone'] == 10 ** 6 + 200
    assert player.do('trade', resource='s', amount=100, sell=True).status_code == 200
    assert player.do('exchange').json['resources']['cash'] == 995
    assert player.do('name_map', name='  Reino   Ñandú ').json['name'] == 'Reino Ñandú'
    assert player.do('name_map', name='').status_code == 409


def test_kill_only_accepts_enemies(player):
    troll = next(row for row in player.save()['map']['items'] if row[0] in rules.ENEMY_PATROL_IDS)
    target = dict(id=troll[0], x=troll[1], y=troll[2])
    xp = player.save()['resources']['xp']
    assert player.do('kill', **target).json['resources']['xp'] > xp
    assert player.do('kill', id=512, x=50, y=44).json['error'] == 'not_allowed'
    # Una partida abierta con el cliente anterior ya no puede borrar tropas.
    assert player.do('unit_lost', id=512, x=50, y=44).status_code >= 400
    assert rows(player, 512)


def test_unknown_rows_are_kept_aside_and_come_back(player):
    strange = [[987654, 50, 50, 0, 0, 0], ['x'], None]
    player.edit(lambda save, town: town['items'].extend(strange))
    before = len(player.save()['map']['items'])
    town = player.save()['map']
    assert town['unknownItems'] == strange and len(town['items']) == before
    player.edit(lambda save, town: town['unknownItems'].append([2, 45, 58]))
    town = player.save()['map']
    assert town['unknownItems'] == strange and any(row[:3] == [2, 45, 58] for row in town['items'])


@pytest.mark.parametrize('units', [{'512': 2}, [512, 512]])
def test_units_from_the_old_warehouse_can_be_placed(player, units):
    player.edit(lambda save, town: town.update(warehousedUnits=units))
    before = len(rows(player, 512))
    assert player.save()['stored'] == {'512': 2}
    assert player.do('place_stored', id=512, x=51, y=52).json['stored'] == {'512': 1}
    assert player.do('place_stored', id=512, x=51, y=53).json['stored'] == {}
    assert player.do('place_stored', id=512, x=51, y=54).json['error'] == 'not_found'
    assert len(rows(player, 512)) == before + 2


def review(tmp_path, *options):
    answer = subprocess.run([sys.executable, 'tools/revisar_cuentas.py', '--copias', str(tmp_path / 'copias'), *options],
                            capture_output=True, text=True, env=dict(os.environ, LOCAL_DATABASE_PATH=str(tmp_path / 'game.sqlite3')))
    assert answer.returncode == 0, answer.stderr
    return answer.stdout


def test_review_finds_and_returns_what_was_lost(player, tmp_path):
    import sqlite3
    other = Player().register()
    player.edit(lambda save, town: town['items'].extend([[512, 60, 60, 0, 0, 0], [512, 61, 60, 0, 0, 0], [2, 45, 58, 0, 0, 0]]))
    folder = tmp_path / 'copias' / '20260101-000000'
    folder.mkdir(parents=True)
    with sqlite3.connect(tmp_path / 'game.sqlite3') as source, sqlite3.connect(folder / 'game.sqlite3') as copy:
        source.backup(copy)

    def lose(save, town):  # Se van dos soldados y un árbol; la casa solo pasa al almacén.
        town['items'] = [row for row in town['items'] if row[1:3] not in ([60, 60], [61, 60], [45, 58])]
        town['items'].remove(next(row for row in town['items'] if row[0] == 19))
        save['privateState']['gifts'] = [0, 0, 1]
    player.edit(lose)
    saved = player.save()
    text = review(tmp_path)
    assert f'{player.name}: faltan 2' in text and f'{other.name}: completa' in text and 'solo lectura' in text.lower()
    assert player.save()['stored'] == saved['stored'], 'sin --recuperar no cambia nada'
    assert 'faltan' not in review(tmp_path, '--recuperar', '--cuenta', other.name)
    review(tmp_path, '--recuperar')
    assert player.save()['stored'] == {'2': 1, '512': 2}
    assert len(player.save()['map']['items']) == len(saved['map']['items'])
    assert 'faltan' not in review(tmp_path, '--recuperar')
    assert player.save()['stored'] == {'2': 1, '512': 2}, 'repetirlo no duplica'


def test_level_up_pays_reward(player):
    player.edit(lambda save, town: (rich(save, town), town.update(xp=28)))
    events = player.do('buy', id=10, x=47, y=55).json['events']
    assert events[0]['type'] == 'level' and events[0]['level'] == 2


def test_objectives_advance_in_order(player):
    first = player.save()['objective']
    assert first['id'] == 2 and first['progress'] == 0
    assert player.do('objective', id=2).json['error'] == 'not_ready'
    player.edit(lambda save, town: save['privateState']['html5'].update(stats={'train:worker': 1}))
    assert player.do('objective', id=2).json['objective']['id'] == 7
    assert player.do('objective', id=2).json['error'] == 'not_available'


def test_every_store_item_can_be_bought(player):
    """Ningún elemento de la tienda debe romper el servidor por datos incompletos."""
    game_save = {'playerInfo': {'cash': 0}, 'privateState': {}, 'maps': []}
    for item in get_game_config()['items']:
        if str(item.get('in_store')) != '1':
            continue
        town = {'items': [[26, 52, 52]], 'expansions': [13], 'coins': 10 ** 7, 'wood': 10 ** 7, 'stone': 10 ** 7, 'food': 10 ** 7, 'xp': 0, 'level': 99, 'increasedPopulation': 50}
        game = rules.Game({**game_save, 'playerInfo': {'cash': 10 ** 6}, 'privateState': {}, 'maps': [town]}, 0, now=1000)
        rules.execute(game, 'buy', {'id': int(item['id']), 'x': 47, 'y': 47})
        row = game.town['items'][1]
        rules.seconds_to_collect(row[0]), rules.production(row, 1)
        if int(item['trains']):
            game.town['items'].append([1, 58, 58, 0, 0, 0, [], {}])
            if item['cost_type'] in 'gwsfc':
                rules.execute(game, 'train', {'id': row[0], 'x': 47, 'y': 47})


# ------------------------------------------------------------------- batallas

def battle(player, **target):
    squad = [row[:3] for row in player.save()['map']['items'] if row[0] in (512, 516)]
    return squad, player.post('/api/html5/skirmish/start', {'units': squad, **target})


def age_battle(player):
    player.edit(lambda save, town: save['privateState']['html5']['battle'].update(at=int(time.time()) - 100))


def test_skirmish_reward_is_validated_and_paid_once(player):
    listing = player.http.get('/api/html5/skirmishes').json['skirmishes']
    assert [entry['level'] for entry in listing] == [1, 3, 5, 8]
    squad, started = battle(player, id=listing[0]['id'])
    result = started.json['result']
    kills = {str(item): amount for item, amount in listing[0]['enemies']}
    assert started.status_code == 200 and result['units'] == squad
    body = {'token': result['token'], 'kills': kills, 'lost': squad[:1]}
    assert player.post('/api/html5/skirmish-reward', body).json['error'] == 'not_ready'
    age_battle(player)
    assert player.post('/api/html5/skirmish-reward', {**body, 'kills': {**kills, '525': 50}}).json['error'] == 'invalid_argument'
    assert player.post('/api/html5/skirmish-reward', {**body, 'token': 'x'}).json['error'] == 'not_found'
    assert player.post('/api/html5/skirmish-reward', {**body, 'lost': [[500, 1, 1]]}).json['error'] == 'invalid_argument'
    coins = player.save()['resources']['coins']
    paid = player.post('/api/html5/skirmish-reward', body).json
    assert paid['result']['won'] and paid['resources']['coins'] == coins + 1500 + sum(e['amount'] for e in paid['events'] if e.get('reward') == 'g')
    assert player.post('/api/html5/skirmish-reward', body).json['error'] == 'not_found'
    assert len([row for row in player.save()['map']['items'] if row[0] in (512, 516)]) == 3
    assert battle(player, id=listing[0]['id'])[1].json['error'] == 'not_ready'
    assert battle(player, id=listing[3]['id'])[1].json['error'] == 'level'


def test_retreat_pays_no_gold(player):
    squad, started = battle(player, id='100000006')
    age_battle(player)
    answer = player.post('/api/html5/skirmish-reward', {'token': started.json['result']['token'], 'kills': {}, 'lost': []}).json
    assert not answer['result']['won'] and answer['result']['gold'] == 0


def test_every_skirmish_has_reachable_enemies():
    for mission, _, _, _, _, tiles in rules.SKIRMISHES:
        items = rules.quest_items(mission)
        x, y = rules.spawn_point(items, tiles, 5)
        assert len(tiles) == 25 and tiles[rules.land_id(5, x, y) - 1] != rules.SEA_FRAME
        assert rules.foes(items)


def test_visit_and_attack_other_empires(player):
    rival = Player().register('rival')
    rival_id = rival.edit(rich)
    neighbors = player.save()['neighbors']
    assert {'rival', 'AcidCaos'} <= {entry['name'] for entry in neighbors}
    seen = player.http.get('/api/html5/village/' + rival_id).json
    assert seen['name'] == 'rival' and 'coins' not in seen['map'] and 'privateState' not in seen
    before = rival.save()
    _, started = battle(player, village=rival_id)
    assert started.status_code == 200, started.data
    after = rival.save()
    assert before['map']['items'] == after['map']['items'] and before['resources'] == after['resources']
    assert player.http.get('/api/html5/village/no-existe').status_code == 404


def test_admin_cannot_play(client):
    boss = Player(client).register('jefa')
    with database.connection() as conn:
        conn.execute("UPDATE accounts SET is_admin=1 WHERE username='jefa'")
    assert client.get('/api/game-save').status_code == 403
    assert client.get('/api/html5/session').json['admin'] is True
    assert boss.do('exchange').status_code == 403


def test_two_tabs_do_not_lose_updates(player):
    from concurrent.futures import ThreadPoolExecutor
    player.edit(rich)
    cookie = player.http.get_cookie('session').value

    def buy(x):
        tab = server.app.test_client()
        tab.set_cookie('session', cookie)
        return tab.post('/api/html5/command', json={'cmd': 'buy', 'args': {'id': 34, 'x': x, 'y': 59}},
                        headers={'X-CSRF-Token': player.csrf}).status_code
    with ThreadPoolExecutor(4) as pool:
        assert set(pool.map(buy, range(40, 52))) == {200}
    assert len(rows(player, 34)) == 12


def test_old_v2_service_worker_is_retired():
    from server import app
    response = app.test_client().get("/html5/sw.js")
    assert response.status_code == 200 and response.mimetype == 'text/javascript'
    assert 'unregister' in response.get_data(as_text=True)


def test_football_statues_are_equally_big(player):
    items = {item['id']: item for item in player.http.get('/api/html5/catalog').json}
    assert [(items[key]['width'], items[key]['height']) for key in (50033, 50034)] == [(3, 3)] * 2
    heights = []
    for key in (50033, 50034):
        with open('.' + items[key]['sprite'].split('?')[0] + '.json') as source:
            meta = json.load(source)
        heights.append(meta['frames'][0][3] / meta['scale'])
    assert heights[0] == heights[1] > 300
    # Las que ya estaban pegadas en fila se conservan y se pueden separar.
    player.edit(lambda save, town: town['items'].extend([[50033, 50, 57, 0, 0, 0], [50033, 51, 57, 0, 0, 0]]))
    assert len(rows(player, 50033)) == 2
    assert player.do('move', id=50033, x=51, y=57, nx=55, ny=57).status_code == 200
    assert player.do('move', id=50033, x=50, y=57, nx=53, ny=57).json['error'] == 'occupied'


def test_detailed_characters_match_the_normal_ones(client):
    items = [item for item in client.get('/api/html5/catalog').json if item.get('hd')]
    assert len(items) > 500 and all(item['type'] == 'u' for item in items)
    for path, normal in {(item['hd'].split('?')[0], item['sprite'].split('?')[0]) for item in items}:
        with open('.' + path + '.json') as fine, open('.' + normal + '.json') as rough:
            fine, rough = json.load(fine), json.load(rough)
        assert os.path.isfile('.' + path + '.webp')
        assert fine['scale'] > rough.get('scale', 1) and fine['fps'] == rough['fps'], path
        for new, old in zip(fine['states'], rough['states']):  # Misma animación y mismo sitio.
            assert new.get('s') == old.get('s') and new['b'] == old['b'], path
            if new['f'][0] >= 0 and old['f'][0] >= 0:
                a, b = fine['frames'][new['f'][0]], rough['frames'][old['f'][0]]
                tall = (a[3] / fine['scale'], b[3] / rough.get('scale', 1))
                assert abs(tall[0] - tall[1]) <= 4 + 0.1 * tall[1] and abs(a[5] - b[5]) <= 4 + 0.1 * tall[1], (path, tall)


# ------------------------------------------------------------------ menú

def test_online_counts_only_recent_players(client):
    first, second = Player().register(), Player().register()
    assert first.post('/api/html5/online').json == {'online': 1}
    assert second.post('/api/html5/online').json == {'online': 2}
    with database.connection() as conn:
        conn.execute('UPDATE presence SET seen=seen-1000')
    assert first.post('/api/html5/online').json == {'online': 1}
    assert client.post('/api/html5/online', json={}).status_code == 401
    assert first.http.post('/api/html5/online', json={}).status_code == 403


def test_cash_purchases_are_listed(client):
    player = Player().register()
    player.edit(lambda save, town: save['playerInfo'].update(cash=50))
    assert player.do('exchange').status_code == 200
    listed = player.http.get('/api/html5/purchases').json['purchases']
    assert [(entry['kind'], entry['cash']) for entry in listed] == [('exchange', 50 - player.save()['resources']['cash'])]
    assert Player().register().http.get('/api/html5/purchases').json['purchases'] == []


def test_report_reaches_the_admin_panel_escaped(client):
    player = Player().register()
    assert player.post('/api/html5/report', {'message': 'corto'}).status_code == 400
    assert player.post('/api/html5/report', {'message': 'No carga <script>alert(1)</script>', 'detail': 'v1'}).status_code == 200
    for _ in range(4):
        player.post('/api/html5/report', {'message': 'otro problema más'})
    assert player.post('/api/html5/report', {'message': 'otro problema más'}).status_code == 429
    admin = owner()
    html = admin.http.get('/admin').get_data(as_text=True)
    assert 'No carga &lt;script&gt;' in html and '<script>alert' not in html
    for report in re.findall('name="report_id" value="([^"]+)"', html):
        assert admin.http.post('/admin', data={'csrf': admin.csrf, 'action': 'close-report', 'report_id': report}).status_code == 302
    assert 'No carga' not in admin.http.get('/admin').get_data(as_text=True)


def owner():
    name = os.environ.get('ADMIN_USERNAME', 'PedroNarvaez').strip().lower()
    admin = Player().register('provisional')
    with database.connection() as conn:
        conn.execute("UPDATE accounts SET is_admin=1, username=? WHERE username='provisional'", (name,))
    return admin


def test_community_links_only_accept_their_own_network(client):
    admin = owner()

    def send(**links):
        return admin.http.post('/admin', data={'csrf': admin.csrf, 'action': 'community', **links}).status_code
    assert client.get('/api/html5/site').json['community'] == {}
    for bad in ('javascript:alert(1)', 'https://discord.gg.malo.com/x', 'http://discord.gg/x', 'https://malo@discord.gg/x', 'https://malo.com/discord.gg'):
        assert send(discord=bad) == 400, bad
    assert send(discord='discord.gg/abc', whatsapp='https://chat.whatsapp.com/xyz') == 302
    assert client.get('/api/html5/site').json['community'] == {'discord': 'https://discord.gg/abc', 'whatsapp': 'https://chat.whatsapp.com/xyz'}
    assert Player().register().http.post('/admin', data={'action': 'community'}).status_code in (302, 403)


def test_email_change_needs_the_password(client):
    player, other = Player().register(), Player().register()
    assert player.post('/api/html5/email', {'email': 'nuevo@example.com', 'password': 'otra-clave-999'}).status_code == 400
    assert player.post('/api/html5/email', {'email': other.name + '@example.com', 'password': PASSWORD}).status_code == 409
    assert player.post('/api/html5/email', {'email': 'Nuevo@Example.com', 'password': PASSWORD}).json['email'] == 'nu•••@example.com'
    assert Player().post('/api/html5/login', {'username': 'nuevo@example.com', 'password': PASSWORD}).status_code == 200


def test_password_recovery_by_email(client, monkeypatch):
    import html5_menu
    player, visitor = Player().register(), Player()
    address = player.name + '@example.com'
    monkeypatch.setattr(html5_menu, 'mail_settings', lambda: None)
    assert visitor.post('/api/html5/recover', {'email': address}).status_code == 503
    sent = []
    monkeypatch.setattr(html5_menu, 'mail_settings', lambda: {'site': 'https://juego.example'})
    monkeypatch.setattr(html5_menu, 'deliver_later', lambda app, settings, to, subject, text: sent.append((to, text)))
    # Misma respuesta exista o no la cuenta; el enlace usa la dirección configurada.
    unknown = visitor.post('/api/html5/recover', {'email': 'nadie@example.com'})
    known = visitor.post('/api/html5/recover', {'email': address})
    assert (unknown.status_code, unknown.json) == (known.status_code, known.json) == (200, {'ok': True})
    assert [to for to, _ in sent] == [address]
    token = sent[0][1].split('https://juego.example/html5#recuperar=')[1].split()[0]
    assert visitor.post('/api/html5/reset', {'token': token + 'x', 'password': 'clave-nueva-456'}).status_code == 400
    assert visitor.post('/api/html5/reset', {'token': token, 'password': 'corta'}).status_code == 400
    assert visitor.post('/api/html5/reset', {'token': token, 'password': 'clave-nueva-456'}).json == {'ok': True, 'username': player.name}
    assert visitor.post('/api/html5/reset', {'token': token, 'password': 'clave-nueva-789'}).status_code == 400
    assert player.http.get('/api/game-save').status_code == 401, 'las sesiones anteriores se cierran'
    assert Player().post('/api/html5/login', {'username': player.name, 'password': PASSWORD}).status_code == 401
    assert Player().post('/api/html5/login', {'username': player.name, 'password': 'clave-nueva-456'}).status_code == 200


def test_english_catalog(client):
    names = {lang: {item['id']: item['name'] for item in client.get(f'/api/html5/catalog?lang={lang}').json} for lang in ('es', 'en')}
    assert names['es'][26] != names['en'][26] and len(names['es']) == len(names['en'])


def test_every_server_message_is_translated():
    """Un mensaje nuevo sin traducir se vería en español con el juego en inglés."""
    root = os.path.dirname(server.__file__)
    words = open(os.path.join(root, 'static/js/core/english.js'), encoding='utf-8').read()
    keys = {key.replace("\\'", "'") for key in re.findall(r"^  '((?:[^'\\\\]|\\\\.)*)':", words, re.M)}
    missing = []
    for name in ('html5_game.py', 'html5_api.py', 'html5_menu.py'):
        source = open(os.path.join(root, name), encoding='utf-8').read()
        for text in re.findall(r"(?:Rejected|failure)\('\w+', f?'([^'\n]+)'", source):
            if re.sub(r'\{[^}]+\}', '{}', text) not in keys:
                missing.append(text)
    assert not missing


def test_updated_server_creates_the_missing_tables(client):
    """Como en producción: base de datos anterior y despliegue sin init_storage.py."""
    player = Player().register()
    with database.connection() as conn:
        for table in ('presence', 'site_settings', 'purchases', 'reports'):
            conn.execute(f'DROP TABLE {table}')
    database._ready.clear()
    assert client.get('/api/html5/site').status_code == 200
    assert player.post('/api/html5/online').json == {'online': 1}
    assert player.http.get('/api/html5/purchases').status_code == 200
    assert owner().http.get('/admin').status_code == 200


# ------------------------------------------------- máquinas, imágenes y GitHub Pages

def build(player, item_id, x=50, y=50, **values):
    player.edit(lambda save, town: (rich(save, town), town['items'].append([item_id, x, y, 0, 0, 0, [], {}])))


def test_units_have_their_original_speed(client):
    items = {item['id']: item for item in client.get('/api/html5/catalog').json}
    speeds = [item['velocity'] for item in items.values() if item['type'] == 'u' and item['attack']]
    assert len(set(speeds)) > 5 and max(speeds) <= 20
    assert sum(speed > 12 for speed in speeds) < len(speeds) * 0.02


def test_time_machine_moves_the_game_forward(player):
    assert player.do('time_buy', packet=0).status_code in (400, 409)
    build(player, 1463)
    player.edit(lambda save, town: town['items'].append([10, 44, 44, 0, int(time.time()), 0, [], {}]))
    before = rows(player, 10)[-1][4]
    assert player.do('time_use', packet=1).status_code in (400, 409)
    bought = player.do('time_buy', packet=1)
    assert bought.status_code == 200, bought.data
    assert player.save()['playerInfo']['cash'] == 996
    game = player.save()
    assert game['hourglasses'][1] == 1
    used = player.do('time_use', packet=1)
    assert used.status_code == 200, used.data
    assert before - rows(player, 10)[-1][4] >= 3600
    assert player.save()['hourglasses'][1] == 0
    assert player.do('time_use', packet=1).status_code in (400, 409)
    for bad in (-1, 6, '1', None, True):
        assert player.do('time_buy', packet=bad).status_code in (400, 409)


def test_weather_machine_unlocks_a_landscape_once(player):
    assert player.do('skin', skin=2).status_code in (400, 409)
    build(player, 373)
    assert player.do('skin', skin=2).status_code == 200
    assert player.save()['playerInfo']['cash'] == 980
    assert player.do('skin', skin=0).status_code == 200
    assert player.do('skin', skin=2).status_code == 200
    assert player.save()['playerInfo']['cash'] == 980
    game = player.save()
    assert game['skin'] == 2 and set(game['skins']) >= {0, 2}
    assert player.do('skin', skin=3).status_code in (400, 409)


PNG = b'\x89PNG\r\n\x1a\n' + b'0' * 50


def send_image(player, report, data=PNG, csrf=None):
    return player.http.post(f'/api/html5/report/{report}/image', data=data, content_type='image/png', headers={'X-CSRF-Token': csrf or player.csrf})


def test_report_images(player):
    report = player.post('/api/html5/report', {'message': 'Se cierra al entrenar tropas'}).json['id']
    assert send_image(player, report, csrf='no').status_code == 403
    assert send_image(player, report, b'<svg onload=alert(1)>').status_code == 400
    assert send_image(player, report, PNG + b'0' * 900_001).status_code in (400, 413)
    assert [send_image(player, report).status_code for _ in range(4)] == [200, 200, 200, 409]
    assert player.http.get('/admin/report-image/1').status_code != 200
    boss = owner()
    picture = re.search(r'/admin/report-image/[^"]+', boss.http.get('/admin').get_data(as_text=True)).group()
    shown = boss.http.get(picture)
    assert shown.data == PNG and shown.mimetype == 'image/png'
    other = Player(server.app.test_client()).register()
    assert other.http.get(picture).status_code == 403
    assert send_image(other, report).status_code in (400, 404)


PAGES = 'https://pnarvaez-code.github.io'


def test_playing_from_github_pages_uses_a_signed_header_instead_of_cookies(client):
    http = server.app.test_client(use_cookies=False)
    preflight = http.options('/api/html5/register', headers={'Origin': PAGES, 'Access-Control-Request-Method': 'POST'})
    assert preflight.status_code == 204
    assert preflight.headers['Access-Control-Allow-Origin'] == PAGES
    assert 'X-Session' in preflight.headers['Access-Control-Allow-Headers']

    def call(path, body=None, token='', origin=PAGES, csrf=''):
        headers = {'Origin': origin, 'X-CSRF-Token': csrf, **({'X-Session': token} if token else {})}
        return http.post(path, json=body, headers=headers) if body is not None else http.get(path, headers=headers)

    start = call('/api/html5/session')
    assert 'Set-Cookie' not in start.headers
    name = 'p' + uuid.uuid4().hex[:10]
    made = call('/api/html5/register', {'username': name, 'password': PASSWORD, 'email': name + '@example.com'}, start.headers['X-Session'], csrf=start.json['csrf'])
    assert made.status_code == 200, made.data
    token, csrf = made.headers['X-Session'], made.json['csrf']
    assert call('/api/game-save', token=token).status_code == 200
    assert call('/api/game-save').status_code == 401
    assert call('/api/game-save', token=token[:-3] + 'abc').status_code == 401
    # Ni otra web ni el resto del servidor aceptan esa cabecera.
    stranger = call('/api/game-save', token=token, origin='https://otra.github.io')
    assert stranger.status_code == 401 and 'Access-Control-Allow-Origin' not in stranger.headers
    assert http.get('/admin', headers={'Origin': PAGES, 'X-Session': token}).status_code != 200
    assert call('/api/html5/command', {'cmd': 'collect', 'args': {}}, token, csrf='malo').status_code == 403
    out = call('/api/html5/logout', {}, token, csrf=csrf)
    assert out.status_code == 200


def test_pages_build(tmp_path, monkeypatch):
    from pathlib import Path
    from tools import build_pages
    monkeypatch.setattr(build_pages, 'FOLDERS', (('templates/img', 'img'),))
    build_pages.build(tmp_path / 'web', 'https://juego.example', '/imperio')
    page = (tmp_path / 'web' / 'index.html').read_text(encoding='utf-8')
    assert 'data-api="https://juego.example"' in page and '{{' not in page
    links = re.findall(r'(?:src|href)="(/imperio/[^"?]+)', page)
    assert len(links) > 5
    for link in links:
        if '/assets/' not in link:
            assert (tmp_path / 'web' / Path(link).relative_to('/imperio')).is_file(), link


def test_late_answers_do_not_reopen_a_closed_session(player, monkeypatch):
    first = player.http.get('/api/html5/purchases')
    assert first.status_code == 200 and 'Set-Cookie' not in first.headers
    # La sesión se alarga sola cuando lleva más de un día sin renovarse.
    with monkeypatch.context() as patch:
        patch.setattr('pages_access.RENEW_AFTER', -1)
        assert 'Set-Cookie' in player.http.get('/api/html5/purchases').headers
    assert 'Set-Cookie' not in player.http.get('/api/html5/purchases').headers
