"""Safari de verdad (macOS) con safaridriver: Playwright solo trae WebKit.

    sudo safaridriver --enable
    pip install selenium
    python tests/e2e/safari.py http://127.0.0.1:5050 --shots capturas

Crea una cuenta nueva: úsalo contra un servidor de pruebas.
"""
import os
import argparse
import pathlib
import sys
import time

from selenium import webdriver
from selenium.common.exceptions import WebDriverException
from selenium.webdriver.common.action_chains import ActionChains
from selenium.webdriver.common.by import By
from selenium.webdriver.support.ui import WebDriverWait

parser = argparse.ArgumentParser()
parser.add_argument('url', nargs='?', default='http://127.0.0.1:5050')
parser.add_argument('--shots')
parser.add_argument('--fps', type=float, default=55)
options = parser.parse_args()
driver = webdriver.Safari()
driver.set_window_size(1366, 860)
driver.set_script_timeout(20)
driver.set_page_load_timeout(60)
failed = []


def check(condition, text):
    print('  ok  ' if condition else ' FALLO', text, flush=True)
    if not condition:
        failed.append(text)


def js(code, *args):
    return driver.execute_script(f'const se = window.socialEmpires; {code}', *args)


def until(code, *args, timeout=30):
    WebDriverWait(driver, timeout, 0.15).until(lambda _: js(f'return Boolean({code})', *args), message=code)


def click(selector):
    until('document.querySelector(arguments[0])?.offsetParent', selector)
    # safaridriver se niega a pulsar algo que todavía se está moviendo.
    until("document.getAnimations().every(one => one.playState !== 'running' || one.effect.getTiming().iterations === Infinity)")
    try:
        driver.find_element(By.CSS_SELECTOR, selector).click()
    except WebDriverException as error:
        raise RuntimeError(f'no se pudo pulsar {selector}: {error}') from error


def click_map(item):
    """Clic real de ratón sobre el dibujo de una entidad del mapa."""
    x, y = js('''const { engine } = se; const target = engine.world.entities.find(entity => entity.id === arguments[0]);
        engine.center(target.x - 2, target.y - 2);
        const at = engine.toScreen(54 * (target.x - target.y), 27 * (target.x + target.y) - 27 * target.height);
        return [Math.round(at.x), Math.round(at.y)];''', item)
    time.sleep(0.2)
    actions = ActionChains(driver)
    actions.w3c_actions.pointer_action.move_to_location(x, y)
    actions.w3c_actions.pointer_action.click()
    actions.perform()


def shot(name):
    if options.shots:
        pathlib.Path(options.shots).mkdir(parents=True, exist_ok=True)
        driver.save_screenshot(f'{options.shots}/{name}.png')


def playing(mode='home'):
    until("document.body.dataset.view === 'game' && document.body.dataset.mode === arguments[0]", mode, timeout=40)


# Selenium no lee la consola de Safari: se escuchan los errores desde la propia página.
LISTEN = '''window.trouble = []; window.addEventListener('error', event => window.trouble.push(String(event.message || event.target?.src)), true);
window.addEventListener('unhandledrejection', event => window.trouble.push(String(event.reason)));
const original = console.error; console.error = (...values) => { window.trouble.push(values.join(' ')); original(...values); };'''
FPS = '''const done = arguments[arguments.length - 1]; const times = []; const from = performance.now();
requestAnimationFrame(function step(now) { times.push(now); if (now - from < 3000) requestAnimationFrame(step);
else done(Math.round((times.length - 1) * 1000 / (times.at(-1) - times[0]))); });'''

try:
    print('Safari', driver.capabilities.get('browserVersion'), 'contra', options.url, flush=True)
    driver.get(f'{options.url}/play.html')
    until("document.body.dataset.view === 'auth'")
    js(LISTEN)
    shot('safari-1-acceso')
    user = f'saf{int(time.time() * 10) % 10**9}'
    click('#tab-register')
    for field, value in (('username', user), ('email', f'{user}@example.com'), ('password', 'clave-segura-123')):
        driver.find_element(By.ID, field).send_keys(value)
    click('#auth-submit')
    playing()
    check(True, 'registro y entrada al imperio')
    shot('safari-2-tutorial')
    click('#coach-skip')

    click_map(26)
    click('[data-action="train"]')
    until('se.engine.world.entities.some(entity => entity.id === 500)')
    check(js('return se.eco.state.resources.food') == 650, 'clic en el ayuntamiento y entrenar un aldeano')

    click('[data-tool="shop"]')
    time.sleep(0.6)
    shot('safari-3-tienda')
    click('#shop-cards [data-item="10"]')
    click('#place-ok')
    until('se.engine.world.entities.some(entity => entity.id === 10)')
    check(True, 'construir una granja desde la tienda')

    speed = driver.execute_async_script(FPS)
    check(speed >= options.fps, f'imperio: {speed} FPS')

    click('[data-tool="allies"]')
    click('[data-pid="1111"]')
    playing('visit')
    speed = driver.execute_async_script(FPS)
    check(speed >= options.fps, f'imperio vecino con {js("return se.engine.world.entities.length")} elementos: {speed} FPS')
    shot('safari-4-vecino')
    click('#leave')
    playing()

    click('[data-tool="battles"]')
    click('[data-mission="100000006"]')
    click('#start-battle')
    playing('battle')
    js('se.app.scene.battle.squad.forEach(unit => { unit.hp = unit.maxHp = 5000; unit.item = { ...unit.item, attack: 90 }; });')
    click('#attack-all')
    time.sleep(3)
    shot('safari-5-batalla')
    for _ in range(25):
        if js("return Boolean(document.getElementById('battle-home'))"):
            break
        js("document.getElementById('attack-all').click()")
        time.sleep(2)
    check(js("return document.getElementById('dialog-title').textContent") == '¡Victoria!', 'ganar una escaramuza')
    click('#battle-home')
    playing()

    click('#open-settings')
    click('#open-report')
    js("document.getElementById('report-text').value = 'Prueba automática en Safari.'")
    js('''window.notes = []; new MutationObserver(changes => changes.forEach(change => change.addedNodes.forEach(node => notes.push(node.textContent)))).observe(document.getElementById('toasts'), { childList: true });
        document.addEventListener('click', event => notes.push(`clic en ${event.target.closest('[id]')?.id}`), true);''')
    js("document.getElementById('attach-files').addEventListener('change', event => { window.kept = event.target.files[0]; }, true)")
    driver.find_element(By.CSS_SELECTOR, '#attach-files').send_keys(os.path.abspath(os.path.join(os.path.dirname(__file__), '../../assets/images_new/CESPED.jpg')))
    time.sleep(3)
    if not js("return document.querySelectorAll('.shots figure').length"):
        print(driver.execute_async_script('''const done = arguments[0]; const file = document.getElementById('attach-files').files[0]; const found = [document.getElementById('attach-files').files.length];
            window.kept?.arrayBuffer().then(data => found.push(window.kept.name, window.kept.type, data.byteLength), error => found.push(String(error))).finally(() => createImageBitmap(window.kept).then(() => found.push('bitmap'), error => found.push(String(error))).finally(() => done(found)));
            if (!window.kept) done(found);'''))
    click('#attach-capture')
    try:
        until("document.querySelectorAll('.shots figure').length === 2")
        click('#dialog-body button[type=submit]')
        until("document.getElementById('toasts').textContent.includes('recibido tu reporte')")
    except WebDriverException:
        print(js('return window.notes'))
        print(driver.execute_async_script('''const done = arguments[0]; const { canvas } = window.socialEmpires.engine; const found = [];
            const copy = document.createElement('canvas'); copy.width = 200; copy.height = 100; const g = copy.getContext('2d', { willReadFrequently: true });
            setTimeout(() => done([...found, 'sin respuesta']), 8000);
            try { g.fillStyle = '#123456'; g.fillRect(0, 0, 200, 100); found.push(g.getImageData(5, 5, 1, 1).data.join()); g.drawImage(canvas, 0, 0, 200, 100); found.push(g.getImageData(5, 5, 1, 1).data.join()); } catch (error) { found.push(String(error)); }
            copy.toBlob(small => done([...found, small?.size ?? null]), 'image/jpeg', 0.86);'''))
        print(js("return [document.getElementById('dialog-body')?.innerText, document.getElementById('toasts').textContent, document.querySelectorAll('.shots figure').length]"))
        shot('safari-reporte')
        raise
    check(js("return document.body.textContent.includes('¡Gracias! Hemos recibido')"), 'el reporte se envía con una imagen elegida y la captura del juego')
    click('#open-theme')
    js("document.querySelector('[name=theme][value=dark]').click()")
    click('#dialog-close')
    time.sleep(1)
    check(js('return document.documentElement.dataset.theme') == 'dark', 'tema oscuro')
    shot('safari-6-noche')
    trouble = js('return window.trouble')
    check(not trouble, f'sin errores de JavaScript {trouble or ""}')
    broken = js("return performance.getEntriesByType('resource').filter(entry => entry.responseStatus >= 400).map(entry => entry.name)")
    check(not broken, f'sin recursos 4xx/5xx {broken or ""}')
    before = js('return se.eco.state.resources.wood')
    driver.refresh()
    playing()
    check(js('return se.eco.state.resources.wood') == before, 'la partida persiste al recargar')
except Exception as error:  # Se informa con captura antes de cerrar Safari.
    shot('safari-error')
    failed.append(str(error))
    print(' FALLO', type(error).__name__, error, js('return JSON.stringify([document.body.dataset, window.trouble])'), flush=True)
finally:
    driver.quit()
sys.exit(bool(failed))
