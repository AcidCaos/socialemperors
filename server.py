print (" [+] Loading basics...")
import os
import sys
import json
import hashlib
import mimetypes
import time
import urllib.request
import urllib.error
import urllib.parse
import shutil
import re
import database
from web_delivery import cached_file, config_response, compress_json_response, asset_lock, recently_missing, remember_missing
if os.name == 'nt':
    os.system("color")
    os.system("title Social Empires Server")
else:
    sys.stdout.write("\x1b]2;Social Empires Server\x07")

print (" [+] Loading game config...")
from get_game_config import get_game_config, patch_game_config

print (" [+] Loading players...")
from get_player_info import get_player_info, get_neighbor_info
from sessions import load_saved_villages, all_saves_userid, save_info, fb_friends_str, neighbor_session, session as player_session
load_saved_villages()

print (" [+] Loading server...")
from flask import Flask, render_template, send_from_directory, request, redirect, session, abort, g, jsonify
from werkzeug.utils import safe_join
from command import command
from engine import timestamp_now
from version import version_name
from constants import Constant
from quests import get_quest_map
from bundle import ASSETS_DIR, STUB_DIR, TEMPLATES_DIR, BASE_DIR

with open(os.path.join(ASSETS_DIR, 'flash', 'SELoaderSettings.swf'), 'rb') as loader_source:
    LOADER_REVISION = hashlib.sha256(loader_source.read()).hexdigest()[:12]

host = os.environ.get('HOST', '127.0.0.1')
port = int(os.environ.get('PORT', '5050'))

STATIC_DIR = os.path.join(BASE_DIR, 'static')
GAME_ASSETS_ROOT = '/default01.static.socialpointgames.com/static/socialempires/'
RUFFLE_ROOT = '/static/vendor/ruffle/0.8.0/'
RUFFLE_DIR = os.path.join(STATIC_DIR, 'vendor', 'ruffle', '0.8.0')
# Ruffle nightly opcional (/play.html?ruffle=nightly) para comparar rendimiento.
RUFFLE_NIGHTLY_ROOT = '/static/vendor/ruffle/nightly/'
RUFFLE_NIGHTLY_DIR = os.path.join(STATIC_DIR, 'vendor', 'ruffle', 'nightly')

try:
    with open(os.path.join(BASE_DIR, 'build', 'web-assets.json'), encoding='utf-8') as manifest:
        ASSET_REVISIONS = json.load(manifest)
except (OSError, ValueError):
    ASSET_REVISIONS = {}  # Local development can use unversioned asset URLs.

mimetypes.add_type('application/wasm', '.wasm')
mimetypes.add_type('application/manifest+json', '.webmanifest')
mimetypes.add_type('application/x-shockwave-flash', '.swf')

app = Flask(__name__, template_folder=TEMPLATES_DIR, static_folder=None)
if os.environ.get("RENDER") and not os.environ.get("SECRET_KEY"):
    raise RuntimeError("SECRET_KEY must be set in Render")
from werkzeug.middleware.proxy_fix import ProxyFix
app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1)
from accounts import setup, account_form, persistent_secret_key
app.secret_key = persistent_secret_key()
setup(app)
from administration import setup as setup_administration
setup_administration(app)
from game_settings import setup as setup_game_settings, preferences_for
setup_game_settings(app)
from social_transport import setup as setup_social_transport
setup_social_transport(app)

@app.context_processor
def public_urls():
    # Render supplies its public HTTPS URL; local runs use the request origin.
    def build_root(root, name):
        revision = ASSET_REVISIONS.get(name)
        return root + f'build/{revision}/' if revision else root

    return {"LOADER_REVISION": LOADER_REVISION,
            "SERVER_URL": (os.environ.get("RENDER_EXTERNAL_URL") or request.url_root).rstrip("/"),
            "GAME_ASSET_ROOT": build_root(GAME_ASSETS_ROOT, 'game'),
            "RUFFLE_ROOT": build_root(RUFFLE_ROOT, 'ruffle'),
            "RUFFLE_NIGHTLY_ROOT": build_root(RUFFLE_NIGHTLY_ROOT, 'ruffle_nightly')}

@app.get("/livez")
def livez():
    """Check that Gunicorn can serve HTTP without touching sessions or PostgreSQL."""
    return '', 204, {'Cache-Control': 'no-store'}


@app.get("/healthz")
def healthz():
    # Include a lightweight Neon round-trip so Render health checks can
    # distinguish an app process from a database outage.
    if not database.configured():
        return {"status": "error", "database": "not_configured"}, 503
    try:
        database.execute(database.request_connection(), 'SELECT 1').fetchone()
    except Exception:
        return {"status": "error", "database": "unavailable"}, 503
    return {"status": "ok", "database": "ok"}


print (" [+] Configuring server routes...")

##########
# ROUTES #
##########

## PAGES AND RESOURCES

@app.route("/", methods=['GET', 'POST'])
def login():
    return account_form()


def game_movie(version, user_id=None):
    if version == 'SocialEmpires0926bsec.swf':
        if user_id:
            try:
                sv = player_session(user_id)
                if sv and int(sv.get('playerInfo', {}).get('completed_tutorial', 0) or 0) == 0:
                    return 'SocialEmpires0926bsec-reconnect.swf'
            except Exception:
                pass
        return 'SocialEmpires1.0.14sec-fast4.swf'
    return version


@app.route("/play.html")
def play():
    """Cliente HTML5: ni Flash Player ni Ruffle."""
    if session.get('USERID') not in all_saves_userid():
        return redirect("/html5")
    return html5_page()

@app.route("/ruffle.html")
def ruffle():

    if 'USERID' not in session:
        return redirect("/")
    if 'GAMEVERSION' not in session:
        return redirect("/")

    if session['USERID'] not in all_saves_userid():
        return redirect("/")
    
    USERID = session['USERID']
    GAMEVERSION = game_movie(session['GAMEVERSION'], USERID)
    print("[RUFFLE] USERID:", USERID)
    print("[RUFFLE] GAMEVERSION:", GAMEVERSION)
    return render_template("ruffle.html", save_info=save_info(USERID), serverTime=timestamp_now(), friendsInfo=fb_friends_str(USERID), preferences=preferences_for(USERID), version=version_name, GAMEVERSION=GAMEVERSION, SERVERIP=host)

@app.route("/flash.html")
def legacy_flash():
    """Legacy Flash-player page for isolated browsers that still support SWF."""
    if 'USERID' not in session or 'GAMEVERSION' not in session:
        return redirect("/")
    USERID = session['USERID']
    if USERID not in all_saves_userid():
        return redirect("/")
    return render_template("flash.html", save_info=save_info(USERID), serverTime=timestamp_now(),
                           friendsInfo=fb_friends_str(USERID), preferences=preferences_for(USERID),
                           version=version_name, GAMEVERSION=game_movie(session['GAMEVERSION'], USERID), SERVERIP=host)


@app.route("/new.html")
def new():
    # Old bookmarks cannot create unowned or replacement empires.
    return redirect('/play.html' if session.get('USERID') else '/register')

CROSSDOMAIN_TEMPLATE = """<?xml version="1.0"?>
<!DOCTYPE cross-domain-policy SYSTEM "http://www.adobe.com/xml/dtds/cross-domain-policy.dtd">
<cross-domain-policy>
   <site-control permitted-cross-domain-policies="master-only"/>
{rules}</cross-domain-policy>
"""


@app.route("/crossdomain.xml")
def crossdomain():
    # Only native Flash Player reads this file; Ruffle relies on browser CORS.
    # The game is same-origin, so allow just this server (or CROSSDOMAIN_ALLOW,
    # a comma-separated list) instead of the former domain="*".
    from xml.sax.saxutils import quoteattr
    configured = os.environ.get('CROSSDOMAIN_ALLOW', '')
    domains = [d.strip() for d in configured.split(',') if d.strip()] or [request.host.split(':')[0]]
    rules = ''.join(f'   <allow-access-from domain={quoteattr(d)} secure="false"/>\n' for d in domains)
    response = app.response_class(CROSSDOMAIN_TEMPLATE.format(rules=rules), mimetype='text/x-cross-domain-policy')
    response.headers['Cache-Control'] = 'public, max-age=3600'
    return response

@app.route("/sw.js")
def service_worker():
    response = send_from_directory(os.path.join(BASE_DIR, 'static'), 'sw.js')
    response.headers['Cache-Control'] = 'no-cache'
    response.headers['Service-Worker-Allowed'] = '/'
    return response

@app.route("/img/<path:path>")
def images(path):
    return cached_file(os.path.join(TEMPLATES_DIR, 'img'), path)

@app.route("/css/<path:path>")
def css(path):
    return cached_file(os.path.join(TEMPLATES_DIR, 'css'), path, max_age=None)


@app.get('/static/<path:path>')
def static(path):
    return cached_file(STATIC_DIR, path, max_age=None)

## GAME STATIC


GAME_ASSET_ALIASES = {
    'fonts/en ErasBold.swf': 'fonts/en_ErasBold.swf',
    'swf/05122012_projectiles.swf': 'swf/20130417_projectiles.swf',
    'swf/05122012_magicParticles.swf': 'swf/20131010_magicParticles.swf',
    'swf/05122012_dynamic.swf': 'swf/120608_dynamic.swf',
}


@app.get('/fonts/<path:path>')
def root_fonts_loader(path):
    return game_asset(f'fonts/{path}')


@app.get('/swf/<path:path>')
def root_swf_loader(path):
    return game_asset(f'swf/{path}')


@app.get('/assets/<path:path>')
def html5_assets(path):
    """Recursos del cliente HTML5: siempre locales, nunca se piden a terceros."""
    return cached_file(ASSETS_DIR, path)


@app.get('/images_new/<path:path>')
def root_images_new_loader(path):
    return game_asset(f'images_new/{path}')


@app.get(GAME_ASSETS_ROOT + '<path:path>')
def static_assets_loader(path):
    return game_asset(path)


def game_asset(path, revision=None):
    # Alias assignments may change independently of the asset files.
    if path in GAME_ASSET_ALIASES:
        revision = None
    path = GAME_ASSET_ALIASES.get(path, path)
    # Keep all user-supplied paths inside the assets/cache directories.
    asset = safe_join(ASSETS_DIR, path)
    cache_dir = os.path.join(BASE_DIR, 'download_assets', 'assets')
    cached = safe_join(cache_dir, path)
    if asset is None or cached is None or path.endswith(('.gz', '.br')):
        abort(404)
    if os.path.isfile(asset):
        return cached_file(ASSETS_DIR, path, revision=revision)
    if recently_missing(path):
        abort(404)
    with asset_lock(path):
        if recently_missing(path):
            abort(404)
        if not os.path.isfile(cached):
            os.makedirs(os.path.dirname(cached), exist_ok=True)
            url = 'https://static.socialpointgames.com/static/socialempires/assets/' + urllib.parse.quote(path, safe='/')
            import tempfile
            temporary = None
            try:
                with urllib.request.urlopen(url, timeout=0.5) as source:
                    with tempfile.NamedTemporaryFile(dir=os.path.dirname(cached), delete=False) as target:
                        temporary = target.name
                        shutil.copyfileobj(source, target)
                os.replace(temporary, cached)
            except urllib.error.HTTPError as error:
                # A real 404 will not fix itself soon; other statuses may.
                remember_missing(path, 6 * 3600 if error.code == 404 else 300)
                abort(404)
            except (urllib.error.URLError, TimeoutError):
                remember_missing(path)
                abort(502)
            finally:
                if temporary is not None and os.path.exists(temporary):
                    os.unlink(temporary)
    return cached_file(cache_dir, path)


def redirect_old_asset(root, path, revision):
    if not re.fullmatch(r'[a-f0-9]{20}', revision) or safe_join('.', path) is None:
        abort(404)
    url = root + urllib.parse.quote(path, safe='/')
    if request.query_string:
        url += '?' + urllib.parse.quote_from_bytes(request.query_string, safe='&=%+;/?:@,')
    response = redirect(url, code=307)
    response.cache_control.no_store = True
    return response


@app.get(GAME_ASSETS_ROOT + 'build/<revision>/<path:path>')
def versioned_game_asset(revision, path):
    if revision != ASSET_REVISIONS.get('game'):
        return redirect_old_asset(GAME_ASSETS_ROOT, path, revision)
    return game_asset(path, revision=revision)


@app.get(RUFFLE_ROOT + '<path:path>')
def ruffle_runtime(path):
    return cached_file(RUFFLE_DIR, path)


@app.get(RUFFLE_ROOT + 'build/<revision>/<path:path>')
def versioned_ruffle_runtime(revision, path):
    if revision != ASSET_REVISIONS.get('ruffle'):
        return redirect_old_asset(RUFFLE_ROOT, path, revision)
    return cached_file(RUFFLE_DIR, path, revision=revision)


@app.get(RUFFLE_NIGHTLY_ROOT + '<path:path>')
def ruffle_nightly_runtime(path):
    return cached_file(RUFFLE_NIGHTLY_DIR, path)


@app.get(RUFFLE_NIGHTLY_ROOT + 'build/<revision>/<path:path>')
def versioned_ruffle_nightly_runtime(revision, path):
    if revision != ASSET_REVISIONS.get('ruffle_nightly'):
        return redirect_old_asset(RUFFLE_NIGHTLY_ROOT, path, revision)
    return cached_file(RUFFLE_NIGHTLY_DIR, path, revision=revision)

## GAME DYNAMIC

@app.route("/dynamic.flash1.dev.socialpoint.es/appsfb/socialempiresdev/srvempires/track_game_status.php", methods=['POST'])
def track_game_status_response():
    status = request.values['status']
    installId = request.values['installId']
    user_id = request.values['user_id']

    return ("", 200)

@app.route("/dynamic.flash1.dev.socialpoint.es/appsfb/socialempiresdev/srvempires/get_game_config.php", methods=['GET','POST'])
def get_game_config_response():
    spdebug = None

    USERID = request.values['USERID']
    user_key = request.values['user_key']
    if 'spdebug' in request.values:
        spdebug = request.values['spdebug']
    language = request.values['language']

    return config_response(language)

@app.route("/dynamic.flash1.dev.socialpoint.es/appsfb/socialempiresdev/srvempires/get_player_info.php", methods=['GET', 'POST'])
def get_player_info_response():

    USERID = request.values.get('USERID') or session.get('USERID')
    user_key = request.values.get('user_key', '')
    spdebug = request.values.get('spdebug')
    language = request.values.get('language', 'es')
    neighbors = request.values.get('neighbors')
    client_id = request.values.get('client_id', '')
    user = request.values.get('user')
    try:
        map = int(request.values.get('map', 0))
    except ValueError:
        abort(400)
    if map < 0:
        abort(400)


    if user is not None and user != USERID and not user.startswith("100000"):
        neighbor = neighbor_session(user)
        if neighbor is None or map >= len(neighbor['maps']):
            abort(404)

    # Current Player
    if user is None or user == USERID:
        _pvp_preview_targets.pop(str(USERID), None)
        if map >= len(player_session(USERID)["maps"]):
            abort(404)
        return compress_json_response(jsonify(get_player_info(USERID, map)))
    # Arthur
    elif user == Constant.NEIGHBOUR_ARTHUR_GUINEVERE_1 \
    or user == Constant.NEIGHBOUR_ARTHUR_GUINEVERE_2 \
    or user == Constant.NEIGHBOUR_ARTHUR_GUINEVERE_3:
        return (get_neighbor_info(user, map), 200)
    # Quest
    elif user.startswith("100000"):
        if not re.fullmatch(r"100000[0-9]+", user):
            abort(404)
        return get_quest_map(user)
    # Neighbor
    else:
        pend = _pvp_preview_targets.get(str(USERID))
        is_pvp = bool(pend and pend[0] == str(user) and time.time() <= pend[1])
        return (get_neighbor_info(user, map, pvp_center=is_pvp), 200)

@app.route("/dynamic.flash1.dev.socialpoint.es/appsfb/socialempiresdev/srvempires/sync_error_track.php", methods=['POST'])
def sync_error_track_response():
    spdebug = None

    USERID = request.values['USERID']
    user_key = request.values['user_key']
    if 'spdebug' in request.values:
        spdebug = request.values['spdebug']
    language = request.values['language']
    error = request.values['error']
    current_failed = request.values['current_failed']
    tries = request.values['tries'] if 'tries' in request.values else None
    survival = request.values['survival']
    previous_failed = request.values['previous_failed']
    description = request.values.get('description', '')
    database.record_event(database.request_connection(), USERID, 'client_sync_error', error)
    user_id = request.values['user_id']

    return ("", 200)

@app.route("/null")
def flash_sync_error_response():
    # Older cached clients may still issue this navigation. Replace a reload
    # loop with a stop page that lets the player decide when to reopen the game.
    if request.args.get('sp_ref_cat') == 'flash_sync_error':
        return render_template("game_connection.html"), 503, {'Cache-Control': 'no-store'}
    return redirect("/play.html")

@app.route("/dynamic.flash1.dev.socialpoint.es/appsfb/socialempiresdev/srvempires/command.php", methods=['POST'])
def command_response():
    USERID = session['USERID']
    # Authentication comes from the signed session; unused client metadata is optional.
    data_str = request.form.get('data', '')
    if len(data_str) < 65 or data_str[64] != ';':
        abort(400)
    try:
        data = json.loads(data_str[65:])
    except json.JSONDecodeError:
        abort(400)
    if not isinstance(data, dict) or not all(key in data for key in
            ('ts', 'first_number', 'accessToken', 'tries', 'publishActions', 'commands')):
        abort(400)
    if not isinstance(data['commands'], list) or len(data['commands']) > 2000:
        abort(400)
    if any(not isinstance(item, dict) or 'cmd' not in item or not isinstance(item.get('args'), list)
           for item in data['commands']):
        abort(400)

    # A replay can follow a successful commit whose response was lost. Native
    # Flash supplies its own client ID in the form instead of a browser header.
    client = request.headers.get('X-Game-Client') or request.form.get('client_id')
    packet_number = request.form.get('packet_number', '')
    receipt = None
    if client and re.fullmatch(r'[A-Za-z0-9_.+-]{1,64}', client):
        key = [USERID, g.current_account['game_generation'], client, data['first_number'], data['commands']]
        if packet_number.isdigit() and len(packet_number) <= 16:
            key.append(packet_number)
        receipt = hashlib.sha256(json.dumps(key, sort_keys=True).encode()).hexdigest()
        if database.execute(database.request_connection(), 'SELECT id FROM command_receipts WHERE id=%s', (receipt,)).fetchone():
            return {'result': 'success', 'state': database.save_status(USERID), 'warnings': [], 'sync_cash': False}
    try:
        command(USERID, data)
    except (KeyError, IndexError, TypeError, ValueError) as error:
        print(f'[CMD_ERR] {type(error).__name__}: {error} cmds={data.get("commands")}', flush=True)
        g.game_error_code = 'invalid_command_' + type(error).__name__
        return {'result': 'error', 'error': 'invalid_command',
                'message': 'No se pudo guardar esta acción. Sincroniza la partida antes de continuar.'}, 400
    if receipt:
        database.execute(database.request_connection(), 'INSERT INTO command_receipts (id,user_id,created_epoch) VALUES (%s,%s,%s)', (receipt,USERID,time.time_ns()))
        if int(time.time_ns()) % 50 == 0:
            database.execute(database.request_connection(), 'DELETE FROM command_receipts WHERE user_id=%s AND id NOT IN (SELECT id FROM command_receipts WHERE user_id=%s ORDER BY created_epoch DESC,id DESC LIMIT 200)', (USERID,USERID))
    database.mark_command(USERID, len(data['commands']))
    warnings = sorted(g.get('unsupported_commands', set()))
    if warnings:
        database.record_event(database.request_connection(), USERID, 'unsupported_command', ', '.join(warnings))
    return {'result': 'success', 'state': database.save_status(USERID),
            'sync_cash': bool(g.get('cash_changed') and g.current_account['test_cash']),
            'warnings': warnings}, 200

@app.route("/dynamic.flash1.dev.socialpoint.es/appsfb/socialempiresdev/srvempires/get_continent_ranking.php", methods=['GET', 'POST'])
@app.route("/dynamic.flash1.dev.socialpoint.es/appsfb/socialempiresdev/srvempires/get_continent.php", methods=['GET', 'POST'])
@app.route("/dynamic.flash1.dev.socialpoint.es/appsfb/socialempiresdev/srvempires/get_user_world.php", methods=['GET', 'POST'])
def get_continent_ranking_response():
    from world import exploration_ranking
    uid = request.values.get('USERID') or session.get('USERID')
    if not uid:
        return {'result': 'error', 'error': 'missing_user'}, 400
    return exploration_ranking(uid)

_pvp_cursor = {}
_pvp_alerts = {}

def _push_pvp_alert(victim_id, title, message, kind='begin'):
    if not victim_id:
        return
    vid = str(victim_id)
    arr = _pvp_alerts.setdefault(vid, [])
    arr.append({
        'id': f"{time.time():.6f}",
        'ts': time.time(),
        'kind': kind,
        'title': title,
        'message': message,
    })
    del arr[:-15]

@app.route("/api/pvp/alerts", methods=['GET'])
def api_pvp_alerts():
    uid = session.get('USERID')
    if not uid:
        return jsonify({'alerts': []})
    since = float(request.args.get('since', 0) or 0)
    now = time.time()
    arr = _pvp_alerts.get(str(uid), [])
    # Mantener alertas de los ultimos 5 minutos
    arr[:] = [a for a in arr if now - a['ts'] < 300]
    fresh = [a for a in arr if a['ts'] > since]
    return jsonify({'alerts': fresh, 'now': now})

_pvp_preview_targets = {}

@app.route("/dynamic.flash1.dev.socialpoint.es/appsfb/socialempiresdev/srvempires/pvp/web/app.php/<path:subpath>", methods=['GET', 'POST'])
@app.route("/dynamic.flash1.dev.socialpoint.es/appsfb/socialempiresdev/pvp/web/app.php/<path:subpath>", methods=['GET', 'POST'])
@app.route("/pvp/web/app.php/<path:subpath>", methods=['GET', 'POST'])
def pvp_service_response(subpath):
    def signed(obj):
        payload = json.dumps(obj, separators=(',', ':'), ensure_ascii=False)
        sig = hashlib.sha256(payload.encode('utf-8')).hexdigest()
        return f"{sig};{payload}", 200, {'Content-Type': 'text/plain; charset=utf-8'}
    uid = session.get('USERID') or request.values.get('USERID') or request.values.get('user_id') or ''
    raw_data = request.values.get('data', '')
    pdata = {}
    if raw_data:
        try:
            pdata = json.loads(raw_data.split(';', 1)[1] if ';' in raw_data and len(raw_data) > 65 else raw_data)
        except Exception:
            pdata = {}
    print(f"[PVP] {request.method} {subpath} uid={uid}", flush=True)
    if subpath.endswith('pvp/enemy'):
        from sessions import registered_neighbors, public_neighbors
        pls = registered_neighbors(uid)
        pool = pls if pls else public_neighbors()
        if not pool:
            return signed({'result': 'error', 'error': 'No hay rivales disponibles'})
        idx = _pvp_cursor.get(str(uid), 0) % len(pool)
        _pvp_cursor[str(uid)] = idx + 1
        target = pool[idx]
        pid = str(target['playerInfo']['pid'])
        if uid:
            _pvp_preview_targets[str(uid)] = (pid, time.time() + 30.0)
        print(f"[PVP] -> enemy pid={pid} name={target['playerInfo'].get('name')}", flush=True)
        return signed({'result': 'success', 'data': {'id': pid}})
    if subpath.endswith('pvp/attack/begin'):
        victim_id = str(pdata.get('attacked_id') or '')
        if uid and victim_id:
            _pvp_preview_targets[str(uid)] = (victim_id, time.time() + 600.0)
        attacker = player_session(uid) if uid else None
        aname = (attacker or {}).get('playerInfo', {}).get('name') or pdata.get('name') or 'Un jugador'
        alvl = pdata.get('level') or (attacker or {}).get('maps', [{}])[0].get('level', 1)
        _push_pvp_alert(
            victim_id,
            '¡Tu imperio está siendo atacado!',
            f'{aname} (Nivel {alvl}) comenzó un ataque contra tu imperio.',
            'begin'
        )
        return signed({'result': 'success', 'data': {'status': 'ok'}})
    if subpath.endswith('pvp/attack/end'):
        victim_id = str(pdata.get('attacked_id') or '')
        if uid:
            _pvp_preview_targets.pop(str(uid), None)
        attacker = player_session(uid) if uid else None
        aname = (attacker or {}).get('playerInfo', {}).get('name') or pdata.get('name') or 'Un jugador'
        pct = pdata.get('percentage', 0)
        res = pdata.get('resources') or {}
        _push_pvp_alert(
            victim_id,
            'Resultado del ataque a tu imperio',
            f'{aname} terminó el ataque ({pct}% de daño · Botín: {res.get("g",0)} oro, {res.get("w",0)} madera, {res.get("f",0)} comida, {res.get("s",0)} piedra).',
            'end'
        )
        return signed({'result': 'success', 'data': {'status': 'ok'}})
    if subpath.endswith('pvp/pool/check'):
        return signed({'result': 'success', 'data': {'in_pool': True}})
    return signed({'result': 'success', 'data': {'status': 'ok'}})

@app.route("/dynamic.flash1.dev.socialpoint.es/appsfb/socialempiresdev/srvempires/get_public_player_info.php", methods=['GET', 'POST'])
def get_public_player_info_response():
    uid = session.get('USERID') or request.values.get('USERID') or ''
    user = request.values.get('user') or uid
    map_id = int(request.values.get('map', 0) or 0)
    pend = _pvp_preview_targets.get(str(uid))
    is_pvp = bool(pend and pend[0] == str(user) and time.time() <= pend[1])
    return (get_neighbor_info(user, map_id, pvp_center=is_pvp), 200)


########
# MAIN #
########

print (" [+] Running server...")


@app.errorhandler(404)
def log_404_route(e):
    print(f"[404] {request.method} {request.full_path}", flush=True)
    return ("Not Found", 404)


@app.errorhandler(400)
def log_400_route(e):
    print(f"[400] {request.method} {request.full_path} vals={dict(request.values)}", flush=True)
    return ("Bad Request", 400)

@app.errorhandler(500)
def log_500_route(e):
    print(f"[500] {request.method} {request.full_path} err={e}", flush=True)
    return ("Internal Server Error", 500)

@app.after_request
def _log_bad_responses(resp):
    if resp.status_code >= 400:
        import sys
        print(f"[HTTP {resp.status_code}] {request.method} {request.path} qs={request.query_string.decode('utf-8', 'replace')}", file=sys.stderr, flush=True)
    return resp


from social_api import social_bp
app.register_blueprint(social_bp)
from html5_api import html5_bp, html5_page
import html5_menu  # noqa: F401  Añade sus rutas antes de registrar el blueprint.
app.register_blueprint(html5_bp)


@app.after_request
def fix_swf_mimetype_oci(response):
    p = (request.path or "").lower()
    if p.endswith(".swf"):
        response.headers["Content-Type"] = "application/x-shockwave-flash"
        response.headers.pop("X-Content-Type-Options", None)
    return response


@app.after_request
def cache_static_30d_oci(response):
    # Default only. Never overwrite a policy chosen by the route: revisioned
    # Ruffle/game URLs are immutable for a year and /sw.js must stay no-cache,
    # otherwise ruffle.js and its hashed .wasm files can drift apart.
    p = (request.path or "").lower()
    if (response.status_code == 200 and "Cache-Control" not in response.headers
            and p.endswith((".swf", ".png", ".jpg", ".jpeg", ".gif", ".mp3", ".js", ".css", ".wasm"))):
        response.headers["Cache-Control"] = "public, max-age=2592000"
    return response

# --- FX 77.SWF FALLBACK ---
@app.errorhandler(404)
def _fx_77_fallback(err):
    req_path = (request.path or "").strip("/")
    if req_path == "fx/77.swf" or req_path.endswith("/fx/77.swf"):
        return game_asset("fx/t.smokeBig.swf")
    return err


if __name__ == '__main__':
    # Production runs init_storage.py first; a local run must create the tables too.
    database.initialize()
    from administration import bootstrap_admin
    sys.modules.setdefault('server', sys.modules[__name__])
    bootstrap_admin()
    app.run(host=host, port=port, debug=False)
