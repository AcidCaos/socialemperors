"""Prueba de humo E2E: registra una cuenta y comprueba que el juego arranca.

Modo Ruffle (por defecto): abre /ruffle.html en Chromium/Firefox/WebKit vía
Playwright, espera a que Ruffle cargue el SWF y a que el juego pida
get_player_info.php con éxito, y guarda una captura.

    python tools/e2e_player_smoke.py --base http://127.0.0.1:5050 --browser chromium

Requiere: pip install playwright && python -m playwright install --with-deps chromium
"""
import argparse
import re
import secrets
import sys
import time

from playwright.sync_api import sync_playwright

GAME_API = '/dynamic.flash1.dev.socialpoint.es/appsfb/socialempiresdev/srvempires/'


def run(base, browser_name, screenshot, timeout, executable=None):
    username = 'e2e_' + secrets.token_hex(4)
    seen = {}
    errors = []
    with sync_playwright() as p:
        launcher = getattr(p, browser_name)
        options = {'headless': True}
        if executable:
            options['executable_path'] = executable
        if browser_name == 'chromium':
            # WebGL por software en CI (sin GPU).
            options['args'] = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']
        browser = launcher.launch(**options)
        page = browser.new_page(viewport={'width': 1280, 'height': 800})
        page.on('pageerror', lambda e: errors.append(f'pageerror: {e}'))
        page.on('console', lambda m: m.type == 'error' and errors.append(f'console: {m.text}'))

        def on_response(response):
            path = response.url.split('?', 1)[0]
            if GAME_API in path or path.endswith(('.wasm', '.swf', 'ruffle.js')):
                seen.setdefault(path.rsplit('/', 1)[-1], []).append(response.status)
        page.on('response', on_response)

        page.goto(base + '/register')
        page.fill('#username', username)
        page.fill('#email', username + '@example.com')
        page.fill('#password', 'e2e-pass-' + secrets.token_hex(6))
        page.click('#se-login-form [type=submit]')
        page.wait_for_load_state('networkidle')
        if '/ruffle.html' not in page.url:
            page.goto(base + '/ruffle.html')

        page.wait_for_selector('ruffle-player', state='attached', timeout=timeout)
        deadline = time.time() + timeout / 1000
        while time.time() < deadline and 200 not in seen.get('get_player_info.php', []):
            page.wait_for_timeout(500)
        page.wait_for_timeout(4000)  # dejar que dibuje la aldea
        renderer = page.evaluate("document.querySelector('ruffle-player')?.dataset.renderer || null")
        mode = page.evaluate('window.SE_PLAYER_CHOICE && window.SE_PLAYER_CHOICE.mode')
        if screenshot:
            page.screenshot(path=screenshot)
        browser.close()

    print(f'mode={mode} renderer={renderer}')
    for name, statuses in sorted(seen.items()):
        print(f'  {name}: {statuses}')
    for line in errors[:20]:
        print('  ' + line)
    ok = (mode == 'ruffle' and 200 in seen.get('get_player_info.php', [])
          and any(re.search(r'\.wasm$', name) for name in seen)
          and not any(s >= 500 for statuses in seen.values() for s in statuses))
    print('OK' if ok else 'FALLO')
    return 0 if ok else 1


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--base', default='http://127.0.0.1:5050')
    parser.add_argument('--browser', default='chromium', choices=('chromium', 'firefox', 'webkit'))
    parser.add_argument('--screenshot', default=None)
    parser.add_argument('--timeout', type=int, default=90000)
    parser.add_argument('--executable', default=None, help='navegador ya instalado (p. ej. /usr/bin/google-chrome)')
    args = parser.parse_args()
    sys.exit(run(args.base.rstrip('/'), args.browser, args.screenshot, args.timeout, args.executable))
