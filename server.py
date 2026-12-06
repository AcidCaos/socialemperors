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
import secrets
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
app.secret_key = os.environ.get("SECRET_KEY") or secrets.token_hex(32)
from werkzeug.middleware.proxy_fix import ProxyFix
app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1)
from accounts import setup, account_form
setup(app)
from administration import setup as setup_administration
setup_administration(app)
from game_settings import setup as setup_game_settings, preferences_for
setup_game_settings(app)

@app.context_processor
def public_urls():
    # Render supplies its public HTTPS URL; local runs use the request origin.
    def build_root(root, name):
        revision = ASSET_REVISIONS.get(name)
        return root + f'build/{revision}/' if revision else root

    return {"LOADER_REVISION": LOADER_REVISION,
            "SERVER_URL": (os.environ.get("RENDER_EXTERNAL_URL") or request.url_root).rstrip("/"),
            "GAME_ASSET_ROOT": build_root(GAME_ASSETS_ROOT, 'game'),
            "RUFFLE_ROOT": build_root(RUFFLE_ROOT, 'ruffle')}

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

@app.route("/play.html")
def play():

    if 'USERID' not in session:
        return redirect("/")
    if 'GAMEVERSION' not in session:
        return redirect("/")

    if session['USERID'] not in all_saves_userid():
        return redirect("/")
    
    USERID = session['USERID']
    GAMEVERSION = session['GAMEVERSION']
    print("[PLAY] USERID:", USERID)
    print("[PLAY] GAMEVERSION:", GAMEVERSION)
    return render_template("ruffle.html", save_info=save_info(USERID), serverTime=timestamp_now(), friendsInfo=fb_friends_str(USERID), preferences=preferences_for(USERID), version=version_name, GAMEVERSION=GAMEVERSION, SERVERIP=host)

@app.route("/ruffle.html")
def ruffle():

    if 'USERID' not in session:
        return redirect("/")
    if 'GAMEVERSION' not in session:
        return redirect("/")

    if session['USERID'] not in all_saves_userid():
        return redirect("/")
    
    USERID = session['USERID']
    GAMEVERSION = session['GAMEVERSION']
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
                           version=version_name, GAMEVERSION=session['GAMEVERSION'], SERVERIP=host)


@app.route("/new.html")
def new():
    # Old bookmarks cannot create unowned or replacement empires.
    return redirect('/play.html' if session.get('USERID') else '/register')

@app.route("/crossdomain.xml")
def crossdomain():
    return send_from_directory(STUB_DIR, "crossdomain.xml")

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
    'swf/05122012_projectiles.swf': 'swf/20130417_projectiles.swf',
    'swf/05122012_magicParticles.swf': 'swf/20131010_magicParticles.swf',
    'swf/05122012_dynamic.swf': 'swf/120608_dynamic.swf',
}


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
                with urllib.request.urlopen(url, timeout=3) as source:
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

@app.route("/dynamic.flash1.dev.socialpoint.es/appsfb/socialempiresdev/srvempires/get_player_info.php", methods=['POST'])
def get_player_info_response():

    USERID = request.values['USERID']
    user_key = request.values['user_key']
    spdebug = request.values['spdebug'] if 'spdebug' in request.values else None
    language = request.values['language']
    neighbors = request.values['neighbors'] if 'neighbors' in request.values else None
    client_id = request.values['client_id']
    user = request.values['user'] if 'user' in request.values else None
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
        return (get_neighbor_info(user, map), 200)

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
    sp_ref_cat = request.values['sp_ref_cat']
    reason = "reload"

    if sp_ref_cat == "flash_sync_error":
        reason = "reload On Sync Error"
    elif sp_ref_cat == "flash_reload_quest":
        reason = "reload On End Quest"
    elif sp_ref_cat == "flash_reload_attack":
        reason = "reload On End Attack"

    return redirect("/play.html")

@app.route("/dynamic.flash1.dev.socialpoint.es/appsfb/socialempiresdev/srvempires/command.php", methods=['POST'])
def command_response():
    USERID = session['USERID']
    # Authentication comes from the signed session; unused client metadata is optional.
    data_str = request.values['data']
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

    # Ruffle retries packets when a response is lost. Apply each packet once.
    client = request.headers.get('X-Game-Client', '')[:64]
    receipt = None
    if client:
        receipt = hashlib.sha256(json.dumps([USERID, g.current_account['game_generation'], client,
            data['first_number'], data['commands']], sort_keys=True).encode()).hexdigest()
        if database.execute(database.request_connection(), 'SELECT id FROM command_receipts WHERE id=%s', (receipt,)).fetchone():
            return {'result': 'success', 'state': database.save_status(USERID), 'warnings': [], 'sync_cash': False}
    try:
        command(USERID, data)
    except (KeyError, IndexError, TypeError, ValueError) as error:
        g.game_error_code = 'invalid_command_' + type(error).__name__
        return {'result': 'error', 'error': 'invalid_command',
                'message': 'No se pudo guardar esta acción. Sincroniza la partida antes de continuar.'}, 400
    if receipt:
        database.execute(database.request_connection(), 'INSERT INTO command_receipts (id,user_id,created_epoch) VALUES (%s,%s,%s)', (receipt,USERID,time.time_ns()))
        database.execute(database.request_connection(), 'DELETE FROM command_receipts WHERE user_id=%s AND id NOT IN (SELECT id FROM command_receipts WHERE user_id=%s ORDER BY created_epoch DESC,id DESC LIMIT 200)', (USERID,USERID))
    database.mark_command(USERID, len(data['commands']))
    warnings = sorted(g.get('unsupported_commands', set()))
    if warnings:
        database.record_event(database.request_connection(), USERID, 'unsupported_command', ', '.join(warnings))
    return {'result': 'success', 'state': database.save_status(USERID),
            'sync_cash': bool(g.get('cash_changed') and g.current_account['test_cash']),
            'warnings': warnings}, 200

@app.route("/dynamic.flash1.dev.socialpoint.es/appsfb/socialempiresdev/srvempires/get_continent_ranking.php")
def get_continent_ranking_response():

    from world import exploration_ranking
    return exploration_ranking(session['USERID'])


########
# MAIN #
########

print (" [+] Running server...")

if __name__ == '__main__':
    # Production runs init_storage.py first; a local run must create the tables too.
    database.initialize()
    from administration import bootstrap_admin
    sys.modules.setdefault('server', sys.modules[__name__])
    bootstrap_admin()
    app.run(host=host, port=port, debug=False)


# --- Estabilidad global + API de amigos/ataques ---
from social_api import social_bp
app.register_blueprint(social_bp)

@app.errorhandler(Exception)
def handle_unexpected_server_error(exc):
    if (request.path or "").endswith(".php"):
        return jsonify({"result": "retry", "error": "server_busy"}), 503
    return jsonify({"ok": False, "error": "internal_error"}), 500
