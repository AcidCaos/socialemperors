"""Compatibilidad dual: Ruffle (WebAssembly) y Flash Player nativo."""
import json
import os
import re
import subprocess
import textwrap
from pathlib import Path

os.environ.setdefault('SECRET_KEY', 'integration-tests-only')

from accounts import GAME_PREFIX
from server import app
from tests.test_accounts import isolated_database, register, user_id  # noqa: F401

ROOT = Path(__file__).resolve().parent.parent
SIGNED_KEY = re.compile(r'[0-9]{1,10}\.[0-9a-f]{64}')


def _ruffle_params(html):
    match = re.search(r'var params = (\{.*?\});\n', html, re.S)
    assert match, 'la página Ruffle debe definir los flashvars como objeto JSON'
    return json.loads(match.group(1))


def test_ruffle_page_detects_flash_before_loading_runtime_and_signs_requests():
    client = app.test_client()
    register(client, 'ruffle_dual')
    html = client.get('/ruffle.html').get_data(as_text=True)

    detect = html.index('/static/flash-detect.js')
    runtime = re.search(r'/static/vendor/ruffle/0\.8\.0/(?:build/[a-f0-9]{20}/)?ruffle\.js', html)
    assert runtime and detect < runtime.start(), 'la detección debe ejecutarse antes de ruffle.js'
    assert "window.location.replace('/flash.html')" in html
    assert 'polyfills: false' in html and 'favorFlash: true' in html
    assert 'allowScriptAccess: true' in html
    assert 'callExternalInterface' in html  # flush antes de cerrar sesión

    params = _ruffle_params(html)
    assert SIGNED_KEY.fullmatch(params['user_key']), 'Ruffle usa la misma clave firmada que Flash nativo'
    assert params['fb_sig_user'] == user_id(client)
    assert json.loads(params['friendsInfo']) is not None
    assert 'SELoaderSettings.swf' in html and 'swftoload=' in html


def test_legacy_page_embeds_native_flash_with_signed_key_and_warning():
    client = app.test_client()
    register(client, 'flash_dual')
    response = client.get('/flash.html')
    html = response.get_data(as_text=True)
    assert response.headers['Cache-Control'] == 'no-store'
    assert '<object id="flash-player"' in html and 'type="application/x-shockwave-flash"' in html
    assert '<embed' in html
    assert re.search(r'user_key=[0-9]{1,10}\.[0-9a-f]{64}', html)
    assert 'no recibe parches de seguridad' in html
    assert "window.location.replace('/ruffle.html')" in html
    assert html.index('/static/flash-detect.js') < html.index('<object')


def test_native_flash_request_without_origin_needs_the_signed_key():
    """Flash nativo no envía Origin; Ruffle sí. Ambos caminos deben guardar."""
    client = app.test_client()
    register(client, 'native_post')
    uid = user_id(client)
    html = client.get('/flash.html').get_data(as_text=True)
    key = re.search(r'user_key=([0-9]{1,10}\.[0-9a-f]{64})', html).group(1)
    form = {'USERID': uid, 'user_key': 'x', 'language': 'es'}
    path = GAME_PREFIX + 'get_game_config.php'
    assert client.post(path, data=form).status_code == 403
    assert client.post(path + '?user_key=' + key, data=form).status_code == 200
    assert client.post(path, data=form, headers={'Origin': 'http://localhost'}).status_code == 200
    assert client.post(path, data=form, headers={'Origin': 'https://evil.example'}).status_code == 403


def test_runtime_mime_types_and_cache_policy():
    client = app.test_client()
    wasm = client.get('/static/vendor/ruffle/0.8.0/ruffle_web_bg.QDRSAAAZ.wasm',
                      headers={'Accept-Encoding': 'identity'})
    assert wasm.mimetype == 'application/wasm'
    swf = client.get('/default01.static.socialpointgames.com/static/socialempires/flash/SELoaderSettings.swf')
    assert swf.mimetype == 'application/x-shockwave-flash'
    # El hook global no debe pisar la política de /sw.js.
    assert 'no-cache' in client.get('/sw.js').headers['Cache-Control']


def test_crossdomain_policy_is_limited_to_this_host(monkeypatch):
    client = app.test_client()
    xml = client.get('/crossdomain.xml').get_data(as_text=True)
    assert 'domain="*"' not in xml and 'domain="localhost"' in xml
    monkeypatch.setenv('CROSSDOMAIN_ALLOW', 'juego.example, cdn.example')
    xml = client.get('/crossdomain.xml').get_data(as_text=True)
    assert 'domain="juego.example"' in xml and 'domain="cdn.example"' in xml


def test_flash_detection_logic_in_node():
    script = textwrap.dedent("""
        const assert = require('node:assert/strict');
        const fs = require('node:fs');
        const vm = require('node:vm');
        const source = fs.readFileSync(process.cwd() + '/static/flash-detect.js', 'utf8');

        function run({plugin = null, mime = null, search = '', stored = null, activeX = false, storageThrows = false}) {
            const store = new Map(stored ? [['se.playerMode', stored]] : []);
            const storage = {
                getItem(k) { if (storageThrows) throw new Error('blocked'); return store.has(k) ? store.get(k) : null; },
                setItem(k, v) { if (storageThrows) throw new Error('blocked'); store.set(k, v); },
                removeItem(k) { store.delete(k); },
            };
            const win = {
                navigator: {
                    plugins: {namedItem: name => (name === 'Shockwave Flash' ? plugin : null)},
                    mimeTypes: mime ? {'application/x-shockwave-flash': {enabledPlugin: mime}} : {},
                },
                location: {search},
                localStorage: storage,
                WebAssembly: {},
            };
            if (activeX) win.ActiveXObject = function () { return {}; };
            const context = vm.createContext({window: win});
            vm.runInContext(source, context);
            return {result: win.SEFlashDetect.choose(win), store};
        }

        const real = {filename: 'libpepflashplayer.so', description: 'Shockwave Flash 32.0 r0'};
        const fake = {filename: 'ruffle.js', description: 'Shockwave Flash 32.0 r0'};

        // Navegador moderno sin Flash -> Ruffle.
        assert.equal(run({}).result.mode, 'ruffle');
        // Flash real (PPAPI/NPAPI) -> nativo, con versión.
        const native = run({plugin: real}).result;
        assert.equal(native.mode, 'flash');
        assert.deepEqual(Array.from(native.detection.version), [32, 0, 0]);
        // Plugin falso de la extensión/polyfill de Ruffle -> no cuenta como Flash.
        const ext = run({plugin: fake}).result;
        assert.equal(ext.mode, 'ruffle');
        assert.equal(ext.detection.ruffleExtension, true);
        // Solo vía mimeTypes (navegadores antiguos) y ActiveX (IE11).
        assert.equal(run({mime: real}).result.mode, 'flash');
        assert.equal(run({activeX: true}).result.detection.source, 'activex');
        // Preferencias: ?mode gana y se recuerda; auto la borra.
        const forced = run({plugin: real, search: '?mode=ruffle'});
        assert.equal(forced.result.mode, 'ruffle');
        assert.equal(forced.store.get('se.playerMode'), 'ruffle');
        assert.equal(run({plugin: real, stored: 'ruffle'}).result.mode, 'ruffle');
        assert.equal(run({search: '?mode=flash'}).result.reason, 'user-without-plugin');
        assert.equal(run({plugin: real, stored: 'ruffle', search: '?mode=auto'}).store.size, 0);
        // localStorage bloqueado no rompe la detección.
        assert.equal(run({plugin: real, storageThrows: true}).result.mode, 'flash');
    """)
    subprocess.run(['node', '-e', script], check=True, cwd=ROOT)


def test_pages_do_not_embed_a_foreign_server_url(monkeypatch):
    """Azure: RENDER_EXTERNAL_URL de otro despliegue no debe desviar el juego."""
    monkeypatch.setenv('RENDER_EXTERNAL_URL', 'https://otro-despliegue.onrender.com')
    client = app.test_client()
    register(client, 'azure_player')
    for path in ('/flash.html', '/ruffle.html'):
        html = client.get(path).get_data(as_text=True)
        assert 'onrender.com' not in html, path
        assert 'window.location.origin' in html, path


def test_origin_check_accepts_request_host_and_external_url(monkeypatch):
    client = app.test_client()
    register(client, 'origin_hosts')
    uid = user_id(client)
    form = {'USERID': uid, 'user_key': 'x', 'language': 'es'}
    path = GAME_PREFIX + 'get_game_config.php'
    monkeypatch.setenv('RENDER_EXTERNAL_URL', 'https://otro-despliegue.onrender.com')
    # El propio host (aunque el proxy informe otro esquema) y la URL externa.
    assert client.post(path, data=form, headers={'Origin': 'http://localhost'}).status_code == 200
    assert client.post(path, data=form, headers={'Origin': 'https://localhost'}).status_code == 200
    assert client.post(path, data=form, headers={'Origin': 'https://otro-despliegue.onrender.com'}).status_code == 200
    assert client.post(path, data=form, headers={'Origin': 'https://evil.example'}).status_code == 403
    assert client.post(path, data=form, headers={'Origin': 'ftp://localhost'}).status_code == 403


def test_optional_ruffle_nightly_channel_is_served_and_selectable():
    client = app.test_client()
    register(client, 'nightly_channel')
    html = client.get('/ruffle.html').get_data(as_text=True)
    assert "ruffle=(stable|nightly)" in html and 'se.ruffleChannel' in html
    assert '/static/vendor/ruffle/nightly/' in html
    # La estable sigue siendo la predeterminada.
    assert "if (!RUFFLE_CHANNELS[ruffleChannel]) ruffleChannel = 'stable';" in html
    manifest = json.loads((ROOT / 'static/vendor/ruffle/nightly/manifest.json').read_text())
    wasm = next(name for name in manifest['sha256'] if name.startswith('ruffle_web_bg'))
    response = client.get('/static/vendor/ruffle/nightly/' + wasm, headers={'Accept-Encoding': 'identity'})
    assert response.status_code == 200 and response.mimetype == 'application/wasm'
    import hashlib
    assert hashlib.sha256(response.get_data()).hexdigest() == manifest['sha256'][wasm]
