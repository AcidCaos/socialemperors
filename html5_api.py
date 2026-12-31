"""API JSON y página del cliente HTML5 (sin Flash ni Ruffle)."""
import gzip
import hashlib
import json
import os
import re
import time
from collections import Counter
from functools import lru_cache

import brotli
from flask import Blueprint, Response, g, redirect, render_template, request, session

import database
import html5_game as rules
from accounts import authenticate, csrf_token, open_session, origin_allowed, valid_csrf
from bundle import ASSETS_DIR, BASE_DIR
from engine import timestamp_now
from game_settings import localized_config, preferences_for
from get_game_config import get_game_config
from html5_names import spanish
from sessions import all_saves_userid, lock_session, local_picture, neighbor_session, public_neighbors, save_session
from web_delivery import compress_json_response

html5_bp = Blueprint('html5', __name__)
SPRITES = os.path.join(ASSETS_DIR, 'html5', 'sprites')
DETAILED = os.path.join(os.path.dirname(SPRITES), 'hd')
CLIENT_FILES = ('static/js', 'static/css')


# ------------------------------------------------------------------ respuestas

def failure(code, message, status=400):
    return {'ok': False, 'error': code, 'message': message}, status


def reply(payload):
    response = Response(json.dumps(payload, separators=(',', ':'), ensure_ascii=False), mimetype='application/json')
    return compress_json_response(response)


@html5_bp.errorhandler(rules.Rejected)
def rejected(error):
    # 4xx deshace la transacción en database.finish_request().
    return failure(error.code, error.message, 409)


@html5_bp.after_request
def private_response(response):
    if 'Cache-Control' not in response.headers:
        response.headers['Cache-Control'] = 'no-store'
    return response


def current_player(write=False):
    """Cuenta de la sesión, o la respuesta de error que hay que devolver."""
    if not database.configured():
        return None, failure('not_configured', 'El servidor no tiene base de datos configurada.', 503)
    user_id = session.get('USERID')
    account = database.account_by_id(user_id) if user_id else None
    if account is None or account['disabled'] or session.get('session_version', 0) != account['session_version']:
        return None, failure('authentication_required', 'Inicia sesión para jugar.', 401)
    if account['is_admin']:
        return None, failure('admin_account', 'La cuenta administradora no puede jugar.', 403)
    g.current_account = account
    if write:
        problem = unsafe_request()
        if problem:
            return None, problem
        g.game_transaction = True
        save = lock_session(user_id)  # Relee la cuenta con el guardado ya bloqueado.
        account = g.current_account
        if save is None:
            return None, failure('no_save', 'No se encontró tu partida.', 404)
        generation = request.headers.get('X-Game-Generation')
        if generation is not None and generation != str(account['game_generation']):
            return None, failure('game_reset', 'La partida fue reiniciada. Vuelve a abrir el juego.', 409)
    return account, None


def unsafe_request():
    source = request.headers.get('Origin') or request.headers.get('Referer')
    if source and not origin_allowed(source):
        return failure('origin', 'La petición viene de otro sitio.', 403)
    if not valid_csrf():
        return failure('csrf', 'La sesión caducó. Recarga la página.', 403)
    return None


def json_body():
    body = request.get_json(silent=True)
    return body if isinstance(body, dict) else {}


# ---------------------------------------------------------------------- página

@lru_cache(maxsize=1)
def client_revision():
    """Cambia cuando cambia cualquier archivo del cliente: evita cachés viejas."""
    digest = hashlib.sha256()
    for folder in CLIENT_FILES:
        for root, folders, files in os.walk(os.path.join(BASE_DIR, folder)):
            folders.sort()
            for name in sorted(files):
                if name.endswith(('.js', '.css')):
                    with open(os.path.join(root, name), 'rb') as source:
                        digest.update(name.encode() + source.read())
    return digest.hexdigest()[:12]


def html5_page():
    response = Response(render_template('html5.html', revision=client_revision()))
    response.headers['Cache-Control'] = 'no-store'
    return response


@html5_bp.get('/html5')
@html5_bp.get('/html5/')
def page():
    # Con sesión abre el juego; sin ella, la misma página muestra login/registro.
    if not database.configured():
        return redirect('/')
    return html5_page()


@html5_bp.get('/html5/sw.js')
def retire_old_worker():
    """La edición v2 dejó en los navegadores un service worker que sirve /html5/ desde su
    caché. Este lo sustituye, borra esa caché y recarga; si no, verían el cliente viejo."""
    code = """self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil((async () => {
  await caches.delete('socialempires-html5-v1');
  await self.registration.unregister();
  for (const client of await self.clients.matchAll({ type: 'window', includeUncontrolled: true })) {
    if (new URL(client.url).pathname === '/html5/') await client.navigate(client.url).catch(() => {});
  }
})()));
"""
    return Response(code, mimetype='text/javascript', headers={'Cache-Control': 'no-cache'})


@html5_bp.get('/html5-client/<revision>/<path:path>')
def client_script(revision, path):
    """Módulos con la revisión en la ruta: los import relativos la heredan."""
    from web_delivery import cached_file
    current = revision == client_revision()
    return cached_file(os.path.join(BASE_DIR, 'static', 'js'), path,
                       revision=revision if current else None, max_age=None)


# --------------------------------------------------------------------- cuentas

@html5_bp.get('/api/html5/session')
def session_state():
    if not database.configured():
        return failure('not_configured', 'El servidor no tiene base de datos configurada.', 503)
    user_id = session.get('USERID')
    account = database.account_by_id(user_id) if user_id else None
    if account and (account['disabled'] or session.get('session_version', 0) != account['session_version']):
        account = None
    if user_id and not account:
        session.clear()
    playable = bool(account and not account['is_admin'] and user_id in all_saves_userid())
    return {'authenticated': playable, 'csrf': csrf_token(),
            'username': account['username'] if account else None,
            'admin': bool(account and account['is_admin']),
            'generation': account['game_generation'] if account else None,
            'preferences': preferences_for(user_id) if account else None}


def _authenticate(registering):
    if not database.configured():
        return failure('not_configured', 'El servidor no tiene base de datos configurada.', 503)
    problem = unsafe_request()
    if problem:
        return problem
    body = json_body()
    fields = [body.get(name, '') for name in ('username', 'password', 'email')]
    if not all(isinstance(value, str) for value in fields):
        return failure('invalid_argument', 'Revisa los datos del formulario.')
    user_id, error, status = authenticate(*fields, registering=registering)
    if error:
        return failure('credentials', error, status)
    open_session(user_id)
    account = database.account_by_id(user_id)
    return {'ok': True, 'csrf': csrf_token(), 'username': account['username'], 'admin': bool(account['is_admin']),
            'generation': account['game_generation'], 'preferences': preferences_for(user_id)}


@html5_bp.post('/api/html5/register')
def register():
    return _authenticate(True)


@html5_bp.post('/api/html5/login')
def login():
    return _authenticate(False)


@html5_bp.post('/api/html5/logout')
def logout():
    problem = unsafe_request()
    if problem:
        return problem
    session.clear()
    return {'ok': True, 'csrf': csrf_token()}


# -------------------------------------------------------------------- catálogo

INTEGERS = ('cost', 'xp', 'collect', 'collect_xp', 'category_id', 'subcategory_id', 'subcat_functional', 'min_level',
            'width', 'height', 'max_frame', 'unit_capacity', 'attack', 'defense', 'life', 'velocity', 'attack_range',
            'attack_interval', 'population', 'trains', 'upgrades_to', 'training_time', 'in_store', 'display_order')


def versioned(folder, image):
    revision = int(os.path.getmtime(os.path.join(folder, image + '.webp')))
    return f'/assets/html5/{os.path.basename(folder)}/{image}?v={revision:x}'


def catalog_items(language='es'):
    """Lista plana de elementos con sus imágenes ya comprobadas en disco."""
    thumbs = {name for name in os.listdir(os.path.join(ASSETS_DIR, 'buildingthumbs'))}
    sprites = {name[:-5] for name in os.listdir(SPRITES) if name.endswith('.json')} if os.path.isdir(SPRITES) else set()
    detailed = {name[:-5] for name in os.listdir(DETAILED) if name.endswith('.json')} if os.path.isdir(DETAILED) else set()
    # El catálogo de 2012 modificado pone a todos la misma velocidad: aquí se usa la de cada uno en el juego original.
    with open(os.path.join(BASE_DIR, 'config', 'original_speeds.json'), encoding='utf-8') as source:
        speeds = json.load(source)
    result = []
    for item in get_game_config()['items']:
        image = item['img_name']
        entry = {'id': int(item['id']), 'name': spanish(item['name']) if language == 'es' else item['name'], 'type': item['type'], 'img': image,
                 'cost_type': item['cost_type'], 'collect_type': item['collect_type'], 'race': item['race'],
                 'groups': item.get('groups', ''), 'flying': item.get('flying') == '1',
                 'activation': float(item.get('activation') or 0)}
        entry.update({name: rules.num(item.get(name)) for name in INTEGERS})
        entry['velocity'] = speeds.get(item['id'], entry['velocity'])
        if entry['id'] in rules.MACHINES:
            entry['in_store'] = 1
        if item['type'] != 'u':
            entry['width'], entry['height'] = rules.size_of(entry['id'])
        entry['thumb'] = f'/assets/buildingthumbs/{image}.jpg' if image + '.jpg' in thumbs else None
        # La fecha va en la dirección: al cambiar un dibujo no se queda el antiguo en caché.
        entry['sprite'] = versioned(SPRITES, image) if image in sprites else None
        if item['type'] == 'u' and image in detailed:
            entry['hd'] = versioned(DETAILED, image)
        result.append(entry)
    return result


@lru_cache(maxsize=4)
def encoded(name, language):
    payload = catalog_items(language) if name == 'catalog' else client_config(language)
    raw = json.dumps(payload, separators=(',', ':'), ensure_ascii=False).encode()
    return (hashlib.sha256(raw).hexdigest()[:20],
            {'identity': raw, 'gzip': gzip.compress(raw, 6, mtime=0), 'br': brotli.compress(raw, quality=6)})


def shared_json(name):
    """JSON público, comprimido una vez por proceso y revalidado con ETag."""
    tag, variants = encoded(name, 'en' if request.args.get('lang') == 'en' else 'es')
    encoding = request.accept_encodings.best_match(('br', 'gzip', 'identity')) or 'identity'
    response = Response(variants[encoding], content_type='application/json; charset=utf-8')
    if encoding != 'identity':
        response.headers['Content-Encoding'] = encoding
    response.vary.add('Accept-Encoding')
    response.headers['Cache-Control'] = 'public, no-cache'
    response.set_etag(tag + encoding, weak=True)
    return response.make_conditional(request)


def client_config(language='es'):
    config = localized_config(get_game_config(), language)
    values = config['globals']
    return {'levels': [[rules.num(level['exp_required']), level['name']] for level in config['levels']],
            'expansions': [[price['coins'], price['cash']] for price in config['expansion_prices']],
            'categories': [{'id': int(key), 'name': value['name'], 'sub': [[sub['id'], sub['name']] for sub in value['sub']]}
                           for key, value in config['categories'].items() if value.get('name')],
            'exchange': [rules.num(values['EXCHANGE_CASH']), rules.num(values['EXCHANGE_GOLD'])],
            'enemies': sorted(rules.ENEMY_PATROL_IDS), 'townHalls': sorted(rules.TOWN_HALLS),
            'timePackets': rules.time_packets(), 'skins': rules.SKINS, 'skinCost': rules.num(values['COST_UNLOCK_SKIN']),
            'trees': sorted(rules.TREES), 'stones': sorted(rules.STONES), 'golds': sorted(rules.GOLDS),
            'maxQueue': rules.MAX_QUEUE, 'sellRatio': rules.SELL_RATIO, 'treeWood': rules.TREE_WOOD}


@html5_bp.get('/api/html5/catalog')
def catalog():
    return shared_json('catalog')


@html5_bp.get('/api/html5/config')
def config():
    return shared_json('config')


# -------------------------------------------------------------------- partida

def game_payload(game):
    player = game.player
    names = player.get('map_names') or ['Mi imperio']
    name = names[game.town_index] if game.town_index < len(names) else names[0]
    return {'resources': game.resources(), 'stored': game.stored(), 'market': rules.market_prices(game),
            'objective': rules.objective(game), 'name': name, 'hourglasses': rules.hourglasses(game),
            'skin': rules.num(game.town.get('skin')), 'skins': rules.skins_owned(game),
            'expansionPrice': [rules.num(rules.expansion_price(game.town)[key]) for key in ('coins', 'cash')]}


def neighbor_list(user_id, limit=20):
    """Vecinos recientes sin cargar todas las partidas del servidor."""
    rows = database.execute(database.request_connection(), '''SELECT a.user_id, a.username, s.payload
        FROM accounts a JOIN game_saves s ON s.user_id=a.user_id
        WHERE a.user_id<>%s AND a.is_admin=0 AND a.disabled=0
        ORDER BY s.updated_at DESC, a.user_id LIMIT %s''', (user_id, limit)).fetchall()
    result = []
    for other, username, payload in rows:
        save = json.loads(payload)
        town = save['maps'][0]
        result.append({'pid': other, 'name': username, 'level': rules.num(town.get('level'), 1),
                       'pic': local_picture(save['playerInfo'].get('pic')), 'npc': False})
    for village in public_neighbors():
        info, town = village['playerInfo'], village['maps'][0]
        result.append({'pid': str(info['pid']), 'name': info.get('name') or info['map_names'][0],
                       'level': rules.num(town.get('level'), 1), 'pic': local_picture(info.get('pic')), 'npc': True})
    return result


@html5_bp.get('/api/game-save')
def game_save():
    account, problem = current_player()
    if problem:
        return problem
    try:
        town = int(request.args.get('map', 0))
    except ValueError:
        return failure('invalid_argument', 'Ese imperio no existe.')
    g.game_transaction = True
    user_id = account['user_id']
    save = lock_session(user_id)
    if save is None:
        return failure('no_save', 'No se encontró tu partida.', 404)
    game = rules.Game(save, town)
    game.open()
    game.player['last_logged_in'] = game.now
    save_session(user_id)
    private = {key: value for key, value in game.private.items() if key != 'html5'}
    return reply({'result': 'ok', 'timestamp': game.now, 'generation': g.current_account['game_generation'],
                  'playerInfo': dict(game.player, username=account['username']), 'map': game.town,
                  'privateState': private, 'neighbors': neighbor_list(user_id), **game_payload(game)})


def run_command(name, args, extra=None):
    account, problem = current_player(write=True)
    if problem:
        return problem
    user_id, body = account['user_id'], json_body()
    town = body.get('town', 0)
    if type(town) is not int:
        return failure('invalid_argument', 'Ese imperio no existe.')
    save = g.game_saves[user_id]
    receipt, conn = None, database.request_connection()
    client = body.get('request')
    if isinstance(client, str) and re.fullmatch(r'[A-Za-z0-9-]{8,64}', client):
        # Un reintento tras perder la respuesta no debe cobrar dos veces.
        receipt = hashlib.sha256(f'html5:{user_id}:{client}'.encode()).hexdigest()
        if database.execute(conn, 'SELECT id FROM command_receipts WHERE id=%s', (receipt,)).fetchone():
            game = rules.Game(save, town)
            return reply({'ok': True, 'duplicate': True, 'changes': [], 'events': [], 'timestamp': game.now, **game_payload(game)})
    game = rules.Game(save, town)
    cash = game.resources()['cash']
    result = extra(game) if extra else rules.execute(game, name, args)
    save_session(user_id)
    database.mark_command(user_id, 1)
    spent = cash - game.resources()['cash']
    if spent > 0:
        from html5_menu import record_purchase
        item = args.get('id') if isinstance(args, dict) and type(args.get('id')) is int else None
        record_purchase(user_id, str(name), item, spent)
    if receipt:
        database.execute(conn, 'INSERT INTO command_receipts (id,user_id,created_epoch) VALUES (%s,%s,%s)',
                         (receipt, user_id, time.time_ns()))
        if time.time_ns() % 50 == 0:
            database.execute(conn, '''DELETE FROM command_receipts WHERE user_id=%s AND id NOT IN
                (SELECT id FROM command_receipts WHERE user_id=%s ORDER BY created_epoch DESC,id DESC LIMIT 200)''', (user_id, user_id))
    return reply({'ok': True, 'changes': game.changes, 'events': game.events, 'timestamp': game.now,
                  **game_payload(game), **({'result': result} if result is not None else {})})


@html5_bp.post('/api/html5/command')
def command():
    body = json_body()
    return run_command(body.get('cmd'), body.get('args', {}))


@html5_bp.post('/api/game-save/move')
def move():
    """Atajo para mover: {id, x, y, nx, ny} o {moves: [[id, x, y, nx, ny], ...]}."""
    body = json_body()
    return run_command('move_units' if 'moves' in body else 'move', body)


# ----------------------------------------------------------- vecinos y batallas

def village_of(pid):
    if not re.fullmatch(r'[0-9a-fA-F-]{1,64}', pid):
        return None
    village = neighbor_session(pid)
    account = database.account_by_id(pid)
    if village is None or (account and (account['is_admin'] or account['disabled'])):
        return None
    info, town = village['playerInfo'], village['maps'][0]
    name = account['username'] if account else info.get('name') or info['map_names'][0]
    return {'id': pid, 'name': name, 'town': rules.normalize_town(town)}


@html5_bp.get('/api/html5/village/<pid>')
def village(pid):
    _, problem = current_player()
    if problem:
        return problem
    found = village_of(pid)
    if found is None:
        return failure('not_found', 'Ese imperio no existe.', 404)
    town = found['town']
    enemies = Counter(row[0] for row in rules.foes(rules.village_items(town)))
    # Solo lo visible en el mapa: nada de recursos ni estado privado.
    return reply({'pid': pid, 'name': found['name'], 'level': town['level'], 'timestamp': timestamp_now(),
                  'map': {'items': rules.village_items(town), 'expansions': town['expansions'], 'skin': rules.num(town.get('skin'))},
                  'enemies': enemies.most_common(), 'gold': min(1500, 200 + 60 * town['level'])})


@html5_bp.get('/api/html5/skirmishes')
def skirmishes():
    account, problem = current_player()
    if problem:
        return problem
    from sessions import session as player_session
    return reply({'skirmishes': rules.list_skirmishes(rules.Game(player_session(account['user_id'])))})


@html5_bp.post('/api/html5/skirmish/start')
def skirmish_start():
    body = json_body()
    target = None
    if isinstance(body.get('village'), str):
        if body['village'] == session.get('USERID'):
            return failure('invalid_argument', 'No puedes atacar tu propio imperio.')
        target = village_of(body['village'])
        if target is None:
            return failure('not_found', 'Ese imperio no existe.', 404)
    return run_command(None, None, lambda game: rules.start_skirmish(game, body.get('id'), body.get('units'), target))


@html5_bp.post('/api/html5/skirmish-reward')
def skirmish_reward():
    body = json_body()
    return run_command(None, None, lambda game: rules.finish_skirmish(game, body))


