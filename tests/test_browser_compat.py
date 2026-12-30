"""Cross-browser compatibility checks for web shell, MIME types, SW, and JS controllers."""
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


def test_all_static_javascript_files_pass_node_syntax_check():
    js_files = sorted((ROOT / 'static').glob('*.js'))
    assert js_files
    for path in js_files:
        subprocess.run(['node', '--check', str(path)], check=True)


def test_game_command_traces_do_not_write_to_oracle_container_logs_by_default(monkeypatch, capsys):
    import command

    monkeypatch.delenv('SOCIAL_EMPIRES_COMMAND_LOG', raising=False)
    command._command_log('routine action')
    assert capsys.readouterr().out == ''

    monkeypatch.setenv('SOCIAL_EMPIRES_COMMAND_LOG', '1')
    command._command_log('diagnostic action')
    assert capsys.readouterr().out == 'diagnostic action\n'


def test_manifest_and_wasm_mime_types_with_and_without_gzip():
    client = app.test_client()

    manifest = client.get('/static/manifest.webmanifest')
    assert manifest.status_code == 200
    assert manifest.mimetype == 'application/manifest+json'
    data = json.loads(manifest.get_data(as_text=True))
    assert data['icons'][0]['sizes'] == '267x130'

    wasm_path = '/static/vendor/ruffle/0.8.0/ruffle_web_bg.QDRSAAAZ.wasm'
    raw_wasm = client.get(wasm_path, headers={'Accept-Encoding': 'identity'})
    assert raw_wasm.status_code == 200
    assert raw_wasm.mimetype == 'application/wasm'

    js_path = '/static/vendor/ruffle/0.8.0/ruffle.js'
    raw_js = client.get(js_path, headers={'Accept-Encoding': 'identity'})
    assert raw_js.status_code == 200
    assert 'javascript' in raw_js.mimetype


def test_empty_render_external_url_falls_back_to_request_origin(monkeypatch):
    monkeypatch.setenv('RENDER_EXTERNAL_URL', '')
    client = app.test_client()
    register(client, 'origin_player')
    uid = user_id(client)

    html = client.get('/ruffle.html').get_data(as_text=True)
    assert 'http://localhost' in html
    assert 'window.location.origin' in html
    assert 'preferredRenderer' in html
    assert 'webglcontextlost' in html

    payload = {'ts': 0, 'first_number': 0, 'accessToken': 'local', 'tries': 0, 'publishActions': [], 'commands': []}
    form = {'USERID': uid, 'user_key': 'local', 'language': 'en', 'client_id': 'test', 'data': '0' * 64 + ';' + json.dumps(payload)}
    response = client.post(GAME_PREFIX + 'command.php', data=form, headers={'Origin': 'http://localhost'})
    assert response.status_code == 200


def test_service_worker_skips_navigations_and_matches_shell_versions():
    client = app.test_client()
    register(client, 'sw_player')
    html = client.get('/ruffle.html').get_data(as_text=True)

    sw_response = client.get('/sw.js')
    assert sw_response.status_code == 200
    assert sw_response.headers.get('Service-Worker-Allowed') == '/'
    sw_code = sw_response.get_data(as_text=True)
    assert "request.mode === 'navigate'" in sw_code

    assets_block = re.search(r'SHELL_ASSETS\s*=\s*\[(.*?)\];', sw_code, re.S)
    assert assets_block
    sw_assets = re.findall(r"'([^']+)'", assets_block.group(1))
    assert sw_assets
    for asset in sw_assets:
        assert asset in html


def test_browser_controllers_handle_legacy_and_modern_apis_in_node():
    script = textwrap.dedent("""
        const assert = require('node:assert/strict');
        const fs = require('node:fs');
        const vm = require('node:vm');

        function makeElement(id) {
            const listeners = {};
            const classes = new Set();
            const attrs = {};
            const styleProps = {};
            return {
                id,
                style: {
                    setProperty(k, v) { styleProps[k] = v; },
                    removeProperty(k) { delete styleProps[k]; },
                    _props: styleProps,
                },
                dataset: {},
                classList: {
                    toggle(name, force) {
                        const next = force === undefined ? !classes.has(name) : Boolean(force);
                        if (next) classes.add(name);
                        else classes.delete(name);
                        return next;
                    },
                    contains(name) { return classes.has(name); },
                },
                addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
                dispatch(type, event = {}) {
                    for (const fn of (listeners[type] || [])) fn(event);
                },
                setAttribute(k, v) { attrs[k] = String(v); },
                getAttribute(k) { return attrs[k]; },
                hasAttribute(k) { return Object.prototype.hasOwnProperty.call(attrs, k); },
                removeAttribute(k) { delete attrs[k]; },
                closest() { return null; },
                querySelectorAll() { return []; },
                querySelector() { return null; },
                focus() {},
            };
        }

        const elements = {
            'game-frame': makeElement('game-frame'),
            'game-surface': makeElement('game-surface'),
            'fullscreen': makeElement('fullscreen'),
            'setting-fullscreen': makeElement('setting-fullscreen'),
            'settings-dialog': makeElement('settings-dialog'),
            'settings-open': makeElement('settings-open'),
            'settings-close': makeElement('settings-close'),
            'settings-status': makeElement('settings-status'),
            'battle-order': makeElement('battle-order'),
            'battle-help': makeElement('battle-help'),
            'battle-help-status': makeElement('battle-help-status'),
            'disable-visuals': makeElement('disable-visuals'),
            'save-settings': makeElement('save-settings'),
            'tutorial-villager-help': makeElement('tutorial-villager-help'),
            'tutorial-help': makeElement('tutorial-help'),
            'apply-language': makeElement('apply-language'),
            'volume-value': makeElement('volume-value'),
            'save-status': makeElement('save-status'),
            'save-detail': makeElement('save-detail'),
            'sync-game': makeElement('sync-game'),
            'recover-save': makeElement('recover-save'),
            'sync-form': makeElement('sync-form'),
            'test-mode-banner': makeElement('test-mode-banner'),
            'server-cash': makeElement('server-cash'),
            'save-version': makeElement('save-version'),
        };
        const viewportEl = makeElement('viewport');
        viewportEl.clientWidth = 1000;
        viewportEl.clientHeight = 500;
        elements['game-frame'].querySelector = sel => (sel === '.game-viewport' ? viewportEl : null);
        elements['game-frame'].contains = node => Boolean(node && node.id === 'ruffle-player');

        const doc = makeElement('document');
        doc.hidden = false;
        doc.documentElement = makeElement('html');
        doc.body = makeElement('body');
        doc.fullscreenElement = null;
        doc.fullscreenEnabled = true;
        doc.getElementById = id => elements[id] || null;
        doc.querySelectorAll = () => [];

        const win = {
            document: doc,
            location: {href: 'http://192.168.1.10:5050/play.html', origin: 'http://192.168.1.10:5050'},
            fetch: async () => ({ok: true, clone: () => ({json: async () => ({})}), json: async () => ({})}),
            matchMedia: () => ({matches: false}),
            setInterval: () => 1,
            clearTimeout: () => {},
            setTimeout: () => 1,
            requestAnimationFrame: cb => { cb(); return 1; },
            addEventListener: doc.addEventListener.bind(doc),
            confirm: () => true,
        };
        win.window = win;

        const context = vm.createContext({
            window: win,
            document: doc,
            location: win.location,
            Headers: globalThis.Headers,
            URL: globalThis.URL,
            URLSearchParams: globalThis.URLSearchParams,
            Request: globalThis.Request,
            console,
        });

        for (const name of ['game-viewport.js', 'game-sync.js', 'game-settings.js']) {
            vm.runInContext(fs.readFileSync(process.cwd() + '/static/' + name, 'utf8'), context);
        }

        // 1. GameViewport non-Promise legacy webkitRequestFullscreen fallback
        elements['game-frame'].webkitRequestFullscreen = () => undefined;
        const gv = new context.window.GameViewport(elements['game-frame']);
        return (async () => {
            await gv.setExpanded(true);
            assert.equal(gv.expanded, true);
            assert.equal(elements['game-frame'].classList.contains('is-expanded'), true);
            assert.equal(elements['game-surface'].style._props['--game-fit-width'], '633px');
            assert.equal(elements['game-surface'].style._props['--game-fit-height'], '499px');
            doc.dispatch('keydown', {key: 'Escape'});
            assert.equal(gv.expanded, false);

            // Ruffle's in-game fullscreen action targets its player element,
            // which is nested inside #game-frame rather than being the frame itself.
            doc.fullscreenElement = {id: 'ruffle-player'};
            gv.onFullscreenChange();
            assert.equal(gv.expanded, true);
            assert.equal(elements['game-frame'].classList.contains('is-expanded'), true);
            doc.fullscreenElement = null;
            gv.onFullscreenChange();
            assert.equal(gv.expanded, false);
            assert.equal(elements['game-frame'].classList.contains('is-expanded'), false);

            // 2. GameSyncController works without crypto.randomUUID (HTTP LAN origin)
            const calls = [];
            const player = {
                play() { calls.push(['play']); },
                ruffle() {
                    return {
                        callExternalInterface(name, arg) {
                            calls.push([name, arg]);
                            return {ready: true};
                        },
                    };
                },
            };
            const sync = new context.window.GameSyncController(player, {
                userId: 'u1', csrf: 'c1', generation: 0, testCash: false,
                gamePrefix: '/dynamic.flash1.dev.socialpoint.es/appsfb/socialempiresdev/srvempires/',
            });
            assert.ok(sync.clientId.length > 5);
            const nextPlayer = {...player};
            sync.setPlayer(nextPlayer);
            assert.equal(sync.player, nextPlayer);

            let playerSaveCopies = 0;
            sync.originalFetch = async () => ({ok: true, clone() {
                playerSaveCopies++;
                return {json: async () => ({playerInfo: {pid: 'u1'}})};
            }});
            await sync.observeFetch(sync.options.gamePrefix + 'get_player_info.php');
            assert.equal(playerSaveCopies, 0);
            let reloadResolved = false;
            sync.waiter = {resolve() { reloadResolved = true; }};
            await sync.observeFetch(sync.options.gamePrefix + 'get_player_info.php');
            assert.equal(playerSaveCopies, 1);
            assert.equal(reloadResolved, true);

            // 3. GameSettingsController handles dialog fallback, trackpad ctrl+wheel, and Safari gesturechange
            const settings = new context.window.GameSettingsController(player, {
                csrf: 'c1',
                preferences: {music: false, effects: true, volume: 65, weather: false, dayNight: false, snow: false, quality: 'best', language: 'es'},
            });
            settings.openDialog();
            assert.equal(elements['settings-dialog'].hasAttribute('open'), true);
            settings.closeDialog();
            assert.equal(elements['settings-dialog'].hasAttribute('open'), false);

            let prevented = false;
            elements['game-surface'].dispatch('wheel', {
                ctrlKey: true, metaKey: false, altKey: false,
                deltaX: 0, deltaY: -15, deltaMode: 0, timeStamp: 100,
                stopPropagation() {},
                preventDefault() { prevented = true; },
            });
            assert.equal(prevented, true);
            assert.deepEqual(calls.find(c => c[0] === 'zoomMap'), ['zoomMap', 1]);

            elements['game-surface'].dispatch('gesturestart', {preventDefault() {}});
            elements['game-surface'].dispatch('gesturechange', {scale: 0.8, preventDefault() {}});
            assert.deepEqual(calls.filter(c => c[0] === 'zoomMap').pop(), ['zoomMap', -1]);
        })();
    """)
    subprocess.run(['node', '-e', script], cwd=str(ROOT), check=True)
