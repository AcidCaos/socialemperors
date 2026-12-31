#!/usr/bin/env node
// Prueba de extremo a extremo en navegadores reales, con ratón y toques reales.
//   node tests/e2e/html5.js [URL] [--shots carpeta] [--browser chromium|chrome|msedge|firefox|webkit]
//                           [--only partida,batalla,vecinos,aliados,ajustes,menu,maquinas,pages,memoria,movil,fluidez] [--fps 55] [--serial]
// «maquinas» necesita LOCAL_DATABASE_PATH (la base del servidor) y «pages», que el servidor tenga PAGES_ORIGIN=http://localhost:5051.
// Crea cuentas nuevas: úsalo contra un servidor de pruebas, no contra producción.
const playwright = require('playwright');
const { execFileSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const path = require('path');
const args = process.argv.slice(2);
const option = (name, fallback) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : fallback);
const base = args[0] && !args[0].startsWith('--') ? args[0] : 'http://127.0.0.1:5050';
const shots = option('shots');
const only = option('only')?.split(',');
const browserName = option('browser', 'chromium');
const minimumFps = Number(option('fps', 55));
const PASSWORD = 'clave-segura-123';
const problems = [];
const results = [];

function check(condition, text) {
  results.push([Boolean(condition), text]);
  console.log(`${condition ? '  ok  ' : ' FALLO'} ${text}`);
  if (!condition) throw new Error(text);
}

class Tester {
  constructor(context, page, label) { Object.assign(this, { context, page, label }); }

  static async open(browser, label, options = {}) {
    const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, locale: 'es', ...options });
    const page = await context.newPage();
    page.setDefaultTimeout(25000);
    page.on('console', message => { if (['error', 'warning'].includes(message.type())) problems.push(`${label} consola: ${message.text()}`); });
    page.on('pageerror', error => problems.push(`${label} excepción: ${error.stack}`));
    page.on('response', response => { if (response.status() >= 400) problems.push(`${label} HTTP ${response.status()} ${response.url()}`); });
    page.on('request', request => { if (/ruffle|\.swf/i.test(request.url())) problems.push(`${label} pide Flash: ${request.url()}`); });
    return new Tester(context, page, label);
  }

  async shot(name) { if (shots) await this.page.screenshot({ path: `${shots}/${name}.png` }); }
  state(run, value) { return this.page.evaluate(run, value); }
  until(run, value, timeout = 25000) { return this.page.waitForFunction(run, value, { timeout, polling: 100 }); }

  async register(path = '/play.html', { tutorial = false, origin = base } = {}) {
    const { page } = this;
    this.user = `e2e${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
    await page.goto(origin + path);
    await page.locator('#tab-register').click();
    await page.fill('#username', this.user);
    await page.fill('#email', `${this.user}@example.com`);
    await page.fill('#password', PASSWORD);
    await page.locator('#auth-submit').click();
    await this.until(() => document.body.dataset.view !== 'auth' || document.getElementById('auth-error').textContent);
    const refused = await page.locator('#auth-error').textContent();
    if (refused) throw new Error(`registro rechazado: ${refused}`);
    await this.playing();
    if (!tutorial) await page.locator('#coach-skip').click();
  }

  playing() { return this.until(() => document.body.dataset.view === 'game'); }

  // Punto de la pantalla de una casilla o entidad; centra la cámara si hace falta.
  async point(target) {
    return this.state(async wanted => {
      const { engine } = window.socialEmpires;
      const tile = wanted.id === undefined ? wanted : engine.world.entities.find(entity => entity.id === wanted.id && !entity.dead && (!wanted.enemy || entity.side === 1));
      if (!tile) throw new Error(`no hay ${JSON.stringify(wanted)}`);
      const lift = tile.unit ? 32 : tile.width ? 27 * tile.height : 14;
      engine.camera.halt();
      const at = () => engine.toScreen(54 * (tile.x - tile.y), 27 * (tile.x + tile.y) - lift);
      const free = spot => spot.x > 0 && spot.y > 0 && spot.x < engine.width && spot.y < engine.height && document.elementFromPoint(spot.x, spot.y) === engine.canvas;
      if (!free(at())) { engine.center(tile.x, tile.y); await new Promise(resolve => setTimeout(resolve, 60)); }
      if (!free(at())) { engine.camera.y += 150 / engine.camera.zoom; await new Promise(resolve => setTimeout(resolve, 60)); }
      return at();
    }, target);
  }

  async click(target, options) {
    const { x, y } = await this.point(target);
    if (this.touch) await this.page.touchscreen.tap(x, y); else await this.page.mouse.click(x, y, options);
    await this.page.waitForTimeout(60);
  }

  async deselect() { await this.page.keyboard.press('Escape'); }

  async buy(id, tab, tile) {
    const { page } = this;
    await page.locator('[data-tool="shop"]').click();
    await page.locator('.tab', { hasText: tab }).click();
    const before = await this.count(id);
    await page.locator(`#shop-cards [data-item="${id}"]`).click();
    await this.click(tile);
    await this.until(([item, amount]) => window.socialEmpires.engine.world.entities.filter(entity => entity.id === item).length > amount, [id, before]);
    await page.keyboard.press('Escape');
    await this.until(() => !window.socialEmpires.engine.ghost);
  }

  count(id) { return this.state(item => window.socialEmpires.engine.world.entities.filter(entity => entity.id === item && !entity.dead).length, id); }
  resources() { return this.state(() => ({ ...window.socialEmpires.eco.state.resources })); }

  async claim(id) {
    await this.until(wanted => window.socialEmpires.app.home.objective?.id === wanted && document.getElementById('claim'), id);
    await this.page.locator('#claim').click();
    await this.until(wanted => window.socialEmpires.app.home.objective?.id !== wanted, id);
  }

  // Las piezas fijas de la pantalla caben enteras, no se pisan y usan las fuentes del juego.
  async layout(name) {
    const wrong = await this.state(async () => {
      await document.fonts.ready;
      const boxes = ['level', 'resources', 'open-settings', 'objective', 'tools', 'minimap'].map(id => [id, document.getElementById(id).getBoundingClientRect()]).filter(([, box]) => box.width);
      const found = boxes.filter(([, box]) => box.left < 0 || box.top < 0 || box.right > innerWidth + 1 || box.bottom > innerHeight + 1).map(([id]) => `${id} se sale`);
      boxes.forEach(([a, one], index) => boxes.slice(index + 1).forEach(([b, two]) => {
        if (one.left < two.right && two.left < one.right && one.top < two.bottom && two.top < one.bottom) found.push(`${a} pisa ${b}`);
      }));
      for (const font of ['Inter Variable', 'Bricolage']) if (![...document.fonts].some(face => face.family.replace(/["']/g, '') === font && face.status === 'loaded')) found.push(`falta la fuente ${font}`);
      return found;
    });
    check(!wrong.length, `interfaz ordenada en ${name} ${wrong.join(', ')}`);
  }

  fps(seconds = 2) {
    return this.state(time => new Promise(resolve => {
      const gaps = [];
      let last = performance.now();
      const end = last + time * 1000;
      const step = now => {
        gaps.push(now - last);
        last = now;
        if (now < end) requestAnimationFrame(step);
        else { gaps.sort((a, b) => a - b); resolve({ fps: Math.round(1000 / (gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length)), p95: Math.round(gaps[Math.floor(gaps.length * 0.95)]) }); }
      };
      requestAnimationFrame(step);
    }), seconds);
  }
}

const flows = {
  async partida(browser) {
    const t = await Tester.open(browser, 'partida');
    const { page } = t;
    await page.goto(`${base}/play.html`);
    await page.locator('#auth-submit').click();
    check(await page.locator('#auth-error').textContent(), 'el login vacío muestra un aviso');
    await t.shot('01-acceso');
    await t.register();
    check(await t.state(() => { const {engine}=window.socialEmpires; const tree=engine.world.entities.find(entity => entity.item.img === 'arbol1'); return new Set([0, .1, .2, .3, 1].map(at => engine.placement(tree, at).frame.join())).size; }) === 1, 'los árboles no parpadean');
    check(await t.count(26) === 1, 'registro desde /play.html y entrada directa al imperio');
    await t.shot('02-imperio');
    // De cerca, los personajes pasan a su atlas en alta definición.
    await t.state(() => { const { engine } = window.socialEmpires; const unit = engine.world.entities.find(entity => entity.id === 512); engine.camera.zoom = 1.6; engine.center(unit.x, unit.y); });
    await t.until(() => { const { engine } = window.socialEmpires; return engine.visible.some(entity => entity.id === 512 && engine.placement(entity)?.image.detail); });
    check(true, 'de cerca los personajes se ven en alta definición');
    await t.shot('02-detalle');
    await t.state(() => { window.socialEmpires.engine.camera.zoom = 0.8; window.socialEmpires.app.home.home(); });
    await page.waitForTimeout(900);
    for (const [width, height] of [[820, 1100], [1024, 700], [1920, 1080], [1366, 768]]) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(150);
      await t.layout(`${width}×${height}`);
    }

    await t.click({ id: 26 });
    await page.locator('[data-action="train"]').click();
    await t.until(() => window.socialEmpires.engine.world.entities.some(entity => entity.id === 500));
    check((await t.resources()).food === 650, 'entrenar un aldeano cuesta 50 de comida');
    await t.shot('03-entrenamiento');
    await t.claim(2);
    check((await t.resources()).coins === 300, 'el objetivo se cobra una vez y suma 50 de oro');

    const wood = (await t.resources()).wood;
    await t.buy(10, 'Aldea', { x: 48, y: 57 });
    check((await t.resources()).wood === wood - 60, 'construir una granja descuenta 60 de madera');
    await t.claim(7);
    await t.click({ id: 500 });
    await t.click({ id: 10 });
    await t.until(() => window.socialEmpires.app.home.world.entities.find(entity => entity.id === 10)?.row[6].length === 1);
    check(await t.count(500) === 0, 'el aldeano camina hasta la granja y entra a trabajar');
    const planted = Date.now();

    await t.deselect();
    await t.click({ id: 26 });
    await page.locator('[data-action="train"]').click();
    await page.locator('[data-action="train"]').click();
    await t.until(() => window.socialEmpires.engine.world.entities.filter(entity => entity.id === 500).length === 2);
    const trees = await t.state(() => window.socialEmpires.engine.world.entities.filter(entity => [19, 20, 21].includes(entity.id)).length);
    await t.deselect();
    await t.click({ id: 500 });
    await page.locator('[data-action="Talar"]').click();
    await t.until(amount => window.socialEmpires.engine.world.entities.filter(entity => [19, 20, 21].includes(entity.id)).length < amount, trees);
    check(true, 'talar un árbol lo retira del mapa');
    await t.shot('04-tala');

    await t.deselect();
    await t.click({ id: 1 });
    await page.locator('[data-action="move"]').click();
    const house = await t.state(() => window.socialEmpires.engine.world.entities.find(entity => entity.id === 1).row.slice(0, 3));
    await t.click({ x: 58, y: 58 });
    await t.until(() => window.socialEmpires.engine.world.entities.some(entity => entity.id === 1 && entity.row[1] === 58 && entity.row[2] === 58));
    check(house[1] !== 58, 'mover una casa la deja en la casilla elegida');

    await page.locator('#empire-name').click();
    await page.locator('#dialog-body input').fill('Villa Ñandú');
    await page.keyboard.press('Enter');
    await t.until(() => document.getElementById('empire-name').textContent === 'Villa Ñandú');

    const food = (await t.resources()).food;
    await page.waitForTimeout(Math.max(0, 33500 - (Date.now() - planted)));
    await t.deselect();
    await t.click({ id: 10 });
    await t.until(amount => window.socialEmpires.eco.state.resources.food === amount + 15, food);
    check(true, 'la granja produce y se recoge comida');

    const before = await t.resources();
    await page.waitForTimeout(4500); // Guardado de posiciones en segundo plano.
    const layout = () => t.state(() => window.socialEmpires.app.home.world.entities.filter(entity => !entity.unit).map(entity => entity.row.slice(0, 4).join()).sort().join('|'));
    const map = await layout();
    await page.reload();
    await t.playing();
    check(await layout() === map, 'tras recargar, el mapa es idéntico');
    const after = await t.resources();
    check(['coins', 'stone', 'food', 'cash'].every(key => before[key] <= after[key]) && await page.locator('#empire-name').textContent() === 'Villa Ñandú', 'recursos y nombre persisten');

    let freed;
    const held = new Promise(resolve => { freed = resolve; });
    let taken;
    const seen = new Promise(resolve => { taken = resolve; });
    await page.route('**/api/html5/purchases', async route => { const response = await route.fetch(); taken(); await held; await route.fulfill({ response }); }, { times: 1 });
    await t.state(() => { fetch('/api/html5/purchases').catch(() => {}); });
    await seen;
    await page.locator('#open-settings').click();
    await page.locator('#logout').click();
    await page.locator('#confirm').click();
    await page.locator('#auth-form').waitFor();
    freed(); // Una respuesta que llega tarde no debe reabrir la sesión.
    await page.waitForTimeout(200);
    await page.goto(`${base}/html5`);
    await page.fill('#username', t.user);
    await page.fill('#password', PASSWORD);
    await page.keyboard.press('Enter');
    await t.playing();
    check(await layout() === map, 'cerrar sesión y entrar por /html5 recupera la misma partida');
    await t.context.close();
  },

  async batalla(browser) {
    const t = await Tester.open(browser, 'batalla');
    const { page } = t;
    await t.register('/html5');
    await page.locator('[data-tool="battles"]').click();
    await page.locator('[data-mission="100000006"]').waitFor();
    await t.shot('05-batallas');
    check(await page.locator('.mission .thumb').count() >= 8, 'la lista de batallas muestra a los enemigos');
    await page.locator('[data-mission="100000006"]').click();
    await page.locator('#start-battle').click();
    await t.until(() => document.body.dataset.mode === 'battle' && document.body.dataset.view === 'game');
    const start = await t.state(() => ({ left: window.socialEmpires.app.scene.battle.left, squad: window.socialEmpires.app.scene.battle.alive.length }));
    check(start.squad === 4 && start.left > 3, `escaramuza con ${start.squad} tropas contra ${start.left} enemigos`);
    await t.shot('06-desembarco');
    // Se refuerza la escuadra solo en el navegador: la prueba mide el flujo, no el equilibrio.
    await t.state(() => window.socialEmpires.app.scene.battle.squad.forEach(unit => { unit.hp = unit.maxHp = 5000; unit.item = { ...unit.item, attack: 90 }; }));
    await page.locator('#attack-all').click();
    const push = setInterval(() => page.locator('#attack-all').click({ timeout: 1000 }).catch(() => {}), 2500);
    try {
      await t.until(amount => window.socialEmpires.app.scene.battle.left < amount, start.left);
      await t.shot('07-combate');
      await page.locator('#battle-home').waitFor({ timeout: 50000 });
    } finally { clearInterval(push); }
    check((await page.locator('#dialog-title').textContent()) === '¡Victoria!', 'al derrotar a todos se gana la escaramuza');
    await t.shot('08-victoria');
    await page.locator('#battle-home').click();
    await t.until(() => document.body.dataset.mode === 'home' && document.body.dataset.view === 'game');
    check((await t.resources()).coins >= 1750, 'la recompensa de 1500 de oro llega al imperio');
    await t.context.close();
  },

  async vecinos(browser) {
    const t = await Tester.open(browser, 'vecinos');
    const { page } = t;
    await t.register();
    for (const [index, category] of ['Aldea', 'Defensa', 'Ejército', 'Decoraciones', 'Maravillas', 'Nuevo'].entries()) {
      await page.locator('[data-tool="shop"]').click();
      await page.locator('.tab', { hasText: category }).click();
      if (!index) await t.shot('09-tienda');
      await page.locator('#sheet-body').evaluate(node => { node.scrollTop = node.scrollHeight; });
      await page.waitForTimeout(250);
      const broken = await page.locator('#shop-cards img.thumb').evaluateAll(nodes => nodes.filter(node => node.complete && !node.naturalWidth).length);
      check(!broken && await page.locator('#shop-cards .card').count() > 0, `tienda: «${category}» sin imágenes rotas`);
      await page.locator('#sheet-close').click();
    }
    // Llevar una casa al almacén pide permiso, avisa de dónde queda y se puede deshacer.
    const count = () => t.state(() => window.socialEmpires.app.home.world.entities.filter(entity => entity.id === 1).length);
    const houses = await count();
    await t.click({ id: 1 });
    await page.locator('[data-action="store"]').click();
    await page.waitForTimeout(300);
    check(await count() === houses, 'el almacén pide confirmación antes de quitar nada');
    await page.locator('#confirm').click();
    await t.until(amount => window.socialEmpires.app.home.world.entities.filter(entity => entity.id === 1).length < amount, houses);
    await page.locator('[data-tool="shop"]').click();
    await page.locator('#tab-storage').click();
    await page.locator('#shop-cards [data-item="1"]').click();
    await page.locator('#place-ok').click();
    await t.until(amount => window.socialEmpires.app.home.world.entities.filter(entity => entity.id === 1).length === amount, houses);
    check(true, 'lo guardado vuelve al mapa desde Construir → Almacén');
    await page.locator('#sheet-close').waitFor({ state: 'hidden' });

    // Una tropa que cae en casa se levanta y sigue ahí al recargar.
    const army = () => t.state(() => window.socialEmpires.app.home.soldiers().length);
    const troops = await army();
    await t.state(() => { const { simulation } = window.socialEmpires.app.home; simulation.kill(window.socialEmpires.app.home.soldiers()[0]); });
    check(await army() === troops - 1, 'una tropa cae');
    await t.until(amount => window.socialEmpires.app.home.soldiers().length === amount, troops, 20000);
    await t.state(() => window.socialEmpires.app.home.reload());
    await t.until(() => window.socialEmpires.engine.visible.length > 0);
    check(await army() === troops, 'la tropa se recupera y no se borra de la partida');

    await t.click({ id: 512 });
    const from = await t.state(() => { const [unit] = window.socialEmpires.engine.selection; return [unit.x, unit.y]; });
    await t.click({ x: 47, y: 47 });
    await t.until(([x, y]) => { const [unit] = window.socialEmpires.engine.selection; return Math.hypot(unit.x - x, unit.y - y) > 2; }, from);
    check(true, 'seleccionar una unidad y mover con dos clics');

    // Patrulla enemiga: se lleva la tropa junto a los trolls iniciales y se combate de verdad.
    const trolls = await t.state(() => window.socialEmpires.app.home.world.entities.filter(entity => entity.side === 1).length);
    await page.locator('[data-tool="army"]').click();
    await t.click({ id: 525, enemy: true });
    await t.until(amount => window.socialEmpires.app.home.world.entities.filter(entity => entity.side === 1 && !entity.dead).length < amount, trolls, 40000);
    check(true, 'el ejército derrota a un troll en el imperio');
    await t.shot('10-patrulla');

    await page.locator('[data-tool="allies"]').click();
    await page.locator('[data-pid="1111"]').click();
    await t.until(() => document.body.dataset.mode === 'visit' && document.body.dataset.view === 'game');
    check(await t.state(() => window.socialEmpires.engine.world.entities.length) > 300, 'visitar a un vecino dibuja su imperio completo');
    await t.shot('11-vecino');
    await page.locator('#leave').click();
    await t.until(() => document.body.dataset.mode === 'home' && document.body.dataset.view === 'game');
    await t.context.close();
  },

  async aliados(browser) {
    const [ana, leo] = await Promise.all([Tester.open(browser, 'ana'), Tester.open(browser, 'leo')]);
    await ana.register();
    await leo.register();
    await ana.page.locator('[data-tool="allies"]').click();
    await ana.page.fill('#ally-name', leo.user);
    await ana.page.keyboard.press('Enter');
    await ana.page.locator('#friends .person', { hasText: leo.user }).waitFor();
    check(await ana.page.locator('#friends').innerText().then(text => text.includes('pendiente')), 'la solicitud de alianza queda pendiente');
    await leo.page.reload();
    await leo.playing();
    await leo.page.locator('#allies-badge').waitFor();
    await leo.page.locator('[data-tool="allies"]').click();
    await leo.page.locator(`[data-accept="${ana.user}"]`).click();
    await leo.page.locator('#friends .person', { hasText: ana.user }).waitFor();
    await leo.shot('15-aliados');
    await leo.page.locator('#friends .person', { hasText: ana.user }).getByRole('button', { name: 'Visitar' }).click();
    await leo.until(() => document.body.dataset.mode === 'visit' && document.body.dataset.view === 'game');
    check(await leo.page.locator('#scene strong').innerText() === ana.user, 'aceptar la solicitud y visitar al nuevo aliado');
    await ana.context.close();
    await leo.context.close();
  },

  async ajustes(browser) {
    const t = await Tester.open(browser, 'ajustes', { colorScheme: 'light' });
    const { page } = t;
    await t.register('/html5', { tutorial: true });
    await page.locator('#coach-next').click();
    await page.mouse.move(700, 420);
    await page.mouse.down();
    await page.mouse.move(600, 400, { steps: 6 });
    await page.mouse.up();
    await page.locator('#coach strong', { hasText: 'Tus recursos' }).waitFor();
    await page.locator('#coach-next').click();
    await page.waitForTimeout(900); // Vuelo de la cámara hasta el ayuntamiento.
    await t.shot('16-tutorial');
    const spot = await page.locator('#coach-spot').boundingBox();
    await page.mouse.click(spot.x + spot.width / 2, spot.y + spot.height * 0.55);
    await page.locator('#coach strong', { hasText: 'objetivos' }).waitFor();
    await page.locator('#coach-next').click();
    check(await page.locator('#coach').isHidden(), 'el tutorial avanza con las acciones del jugador');
    await page.locator('#open-settings').click();
    await page.locator('#set-music').click();
    await page.locator('#open-theme').click();
    await page.locator('[data-choice="dark"]').click();
    await page.locator('#dialog-close').click();
    await page.reload();
    await t.playing();
    check(await t.state(() => document.documentElement.dataset.theme === 'dark') && await page.locator('#coach').isHidden(), 'el tema oscuro se recuerda y el tutorial no se repite');
    await page.waitForTimeout(600);
    await t.shot('17-noche');
    await page.locator('#open-settings').click();
    check(await page.locator('#set-music').isChecked(), 'la música se guarda en la cuenta');
    await page.locator('#open-theme').click();
    await page.locator('[data-choice="auto"]').click();
    check(await t.state(() => document.documentElement.dataset.theme) === 'light', 'el tema automático sigue al sistema');
    await page.emulateMedia({ colorScheme: 'dark' });
    await t.until(() => document.documentElement.dataset.theme === 'dark');
    check(true, 'y cambia con él al instante');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.keyboard.press('Escape');
    // Un corte justo al volver a casa ofrece reintentar, y la partida sigue ahí.
    await page.locator('[data-tool="allies"]').click();
    await page.locator('[data-pid="1111"]').click();
    await t.until(() => document.body.dataset.mode === 'visit' && document.body.dataset.view === 'game');
    await page.route('**/api/game-save', route => route.fulfill({ status: 200, contentType: 'text/plain', body: 'corte' }));
    await page.locator('#leave').click();
    await page.locator('#loading-retry').waitFor();
    await page.unroute('**/api/game-save');
    await page.locator('#loading-retry').click();
    await t.until(() => document.body.dataset.mode === 'home' && document.body.dataset.view === 'game');
    check(true, 'tras un fallo del servidor se puede reintentar');
    await t.context.close();
  },

  async maquinas(browser) {
    const t = await Tester.open(browser, 'maquinas');
    const { page } = t;
    await t.register();
    execFileSync(process.env.PYTHON || 'python3', [path.join(__dirname, 'grant.py'), t.user]);
    await page.reload();
    await t.playing();
    // Doble clic sobre un soldado: se eligen los compañeros cercanos del mismo oficio.
    const id = await t.state(() => {
      const units = window.socialEmpires.engine.world.entities.filter(entity => entity.unit && entity.side === 0);
      const counts = units.map(unit => [units.filter(other => other.id === unit.id).length, unit.id]);
      return counts.sort((a, b) => b[0] - a[0])[0][1];
    });
    const spot = await t.point({ id });
    await t.until(({ x, y }) => window.socialEmpires.engine.pick(x, y)?.unit, spot); // Su dibujo ya se ha cargado.
    await page.mouse.dblclick(spot.x, spot.y);
    const chosen = await t.state(() => [...window.socialEmpires.engine.selection].map(entity => entity.id));
    check(chosen.length > 1, `el doble clic elige ${chosen.length} unidades cercanas`);
    await page.keyboard.press('Escape');
    await t.click({ id: 1463 });
    await page.locator('[data-action="menu"]').click();
    await page.locator('#hourglasses').waitFor();
    check(await page.locator('#hourglasses .tile-card').count() === 6, 'la máquina del tiempo ofrece sus seis relojes');
    await page.locator('[data-buy="1"]').click();
    await page.locator('[data-use="1"]:enabled').waitFor();
    await t.shot('20-maquina-del-tiempo');
    // Una cola de entrenamiento del ayuntamiento debe acabar gracias al viaje.
    const workers = () => t.state(() => window.socialEmpires.engine.world.entities.filter(entity => entity.id === 500).length);
    await page.locator('#dialog-close').click();
    const before = await workers();
    await t.click({ id: 26 });
    await page.locator('[data-action="train"]').click();
    await t.until(() => window.socialEmpires.engine.world.entities.find(entity => entity.id === 26).row[7].queue?.length === 1);
    await t.click({ id: 1463 });
    await page.locator('[data-action="menu"]').click();
    await page.locator('[data-use="1"]').click();
    await page.locator('#travel').waitFor();
    await page.waitForTimeout(700);
    await t.shot('21-viaje');
    await page.locator('#travel').waitFor({ state: 'detached' });
    await t.until(count => window.socialEmpires.engine.world.entities.filter(entity => entity.id === 500).length > count, before, 5000);
    check(true, 'viajar una hora termina al instante el entrenamiento');
    await t.click({ id: 373 });
    await page.locator('[data-action="menu"]').click();
    await page.locator('[data-skin="1"]').click();
    await page.locator('[data-skin="1"][aria-pressed="true"]').waitFor();
    check(await t.state(() => window.socialEmpires.engine.world.skin) === 1, 'la máquina del clima cambia el paisaje');
    await page.locator('#dialog-close').click();
    await t.shot('22-desierto');
    await page.reload();
    await t.playing();
    check(await t.state(() => window.socialEmpires.engine.world.skin) === 1, 'el paisaje se conserva al volver');
    await t.context.close();
  },

  // Como en GitHub Pages: la web en un sitio y las partidas en otro, sin cookies.
  async pages(browser) {
    const root = path.join(__dirname, '../../build', `pages-${process.pid}`);
    execFileSync(process.env.PYTHON || 'python3', [path.join(__dirname, '../../tools/build_pages.py'), root, '--api', new URL(base).origin, '--base', '/socialempires']);
    const kinds = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webp': 'image/webp', '.mp3': 'audio/mpeg' };
    const site = http.createServer((request, response) => {
      const name = decodeURIComponent(new URL(request.url, 'http://x').pathname).replace(/^\/socialempires/, '');
      const file = path.join(root, name.endsWith('/') ? `${name}index.html` : name);
      if (!request.url.startsWith('/socialempires/') || !file.startsWith(root) || !fs.existsSync(file)) { response.writeHead(404).end(); return; }
      response.writeHead(200, { 'Content-Type': kinds[path.extname(file)] || 'application/octet-stream' });
      fs.createReadStream(file).pipe(response);
    });
    await new Promise(resolve => { site.listen(5051, 'localhost', resolve); });
    try {
      const t = await Tester.open(browser, 'pages');
      const { page } = t;
      const strays = [];
      page.on('request', request => { const url = new URL(request.url()); if (url.origin === new URL(base).origin && !url.pathname.startsWith('/api/')) strays.push(url.pathname); });
      await t.register('', { origin: 'http://localhost:5051/socialempires/' });
      check((await t.context.cookies()).length === 0, 'desde otra web se juega sin cookies');
      await t.buy(10, 'Aldea', { x: 48, y: 57 });
      check(await t.count(10) === 1, 'desde otra web se construye y se guarda');
      await page.reload();
      await t.playing();
      check(await t.count(10) === 1, 'la sesión y la partida siguen al recargar');
      check(!strays.length, `los dibujos salen de la propia web ${strays.slice(0, 3)}`);
      await page.locator('#open-settings').click();
      await page.locator('#logout').click();
      await page.locator('#confirm').click();
      await t.until(() => document.body.dataset.view === 'auth');
      await page.reload();
      await t.until(() => document.body.dataset.view === 'auth');
      check(true, 'salir cierra la sesión también allí');
      await t.context.close();
    } finally {
      site.close();
      fs.rmSync(root, { recursive: true, force: true });
    }
  },

  async menu(browser) {
    const t = await Tester.open(browser, 'menu', { viewport: { width: 1100, height: 760 } });
    const { page } = t;
    await page.route('**/api/html5/site', route => route.fulfill({ json: { version: 'prueba', recovery: false, community: { discord: 'https://discord.gg/prueba', whatsapp: 'https://wa.me/1' } } }));
    await t.register();
    check(await page.locator('#online-count').textContent().then(Number) >= 1, 'se ve cuántos jugadores hay en línea');
    const open = () => page.locator('#open-settings').click();
    const sky = name => t.state(key => { const { engine } = window.socialEmpires; return { ...engine.sky, lights: engine.lights, giants: engine.giants, mode: engine.mode, quality: engine.quality }[key]; }, name);
    await open();
    for (const [id, key] of [['set-weather', 'weather'], ['set-cycle', 'cycle'], ['set-lights', 'lights'], ['set-snow', 'snow']]) {
      const before = await sky(key);
      await page.locator(`#${id}`).click();
      if (await sky(key) === before) throw new Error(`${id} no cambia nada`);
    }
    check(true, 'clima, ciclo, luces y nieve actúan al instante');
    const networks = await page.locator('a[data-network]').evaluateAll(links => links.map(link => [link.textContent, link.href]));
    check(JSON.stringify(networks) === '[["Discord","https://discord.gg/prueba"],["WhatsApp","https://wa.me/1"]]', 'solo se enseñan las redes configuradas');
    await page.locator('#open-dragons').click();
    await page.locator('[data-choice="large"]').click();
    check(await sky('giants') > 1, 'los dragones y dioses cambian de tamaño');
    await page.locator('#dialog-back').click();
    await page.locator('#open-quality').click();
    await page.locator('[data-choice="low"]').click();
    check(await sky('quality') === 0.75, 'la calidad gráfica se aplica');
    await page.locator('#dialog-back').click();
    await page.locator('#open-email').click();
    await page.fill('#new-email', `n-${t.user}@example.com`);
    await page.fill('#email-password', PASSWORD);
    await page.locator('#dialog-body .btn').click();
    await page.locator('.toast', { hasText: 'Correo guardado' }).waitFor();
    check(true, 'el correo de recuperación se cambia');
    await page.locator('#open-report').click();
    await page.fill('#report-text', 'Prueba automática del formulario.');
    await page.setInputFiles('#attach-files', path.join(__dirname, '../../assets/images_new/CESPED.jpg'));
    // Como el Safari que devuelve vacío al exportar: el PNG lo escribe el propio juego.
    await t.state(() => { const { toBlob } = HTMLCanvasElement.prototype; window.repair = () => { HTMLCanvasElement.prototype.toBlob = toBlob; }; HTMLCanvasElement.prototype.toBlob = done => done(null); });
    await page.locator('#attach-capture').click();
    await page.locator('.shots figure').nth(1).waitFor();
    await t.state(() => window.repair());
    await t.until(() => { const image = document.querySelectorAll('.shots img')[1]; return image.complete && image.naturalWidth > 400; });
    const colors = await t.state(() => {
      const g = Object.assign(document.createElement('canvas'), { width: 60, height: 40 }).getContext('2d', { willReadFrequently: true });
      g.drawImage(document.querySelectorAll('.shots img')[1], 0, 0, 60, 40);
      return new Set(new Uint32Array(g.getImageData(0, 0, 60, 40).data.buffer)).size;
    });
    check(colors > 100, `la captura del juego no sale en blanco (${colors} colores)`);
    // Pegar una captura con Ctrl+V.
    await t.state(async () => {
      const blob = await (await fetch('/assets/html5/ui/time0.webp')).blob();
      const data = new DataTransfer();
      data.items.add(new File([blob], 'captura.webp', { type: 'image/webp' }));
      document.getElementById('report-text').dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }));
    });
    // Firefox no deja simular el portapapeles; allí quedan las dos anteriores.
    if (browserName !== 'firefox') await page.locator('.shots figure').nth(2).waitFor();
    const images = await page.locator('.shots figure').count();
    let sent = 0;
    const answers = [];
    page.on('response', response => { if (/report\/.+\/image$/.test(response.url())) { answers.push(response.status()); if (response.ok()) sent += 1; } });
    page.on('requestfailed', request => { if (/image$/.test(request.url())) answers.push(request.failure().errorText); });
    await t.shot('19-reporte');
    await page.locator('#dialog-body .btn').click();
    const thanks = page.locator('.toast', { hasText: 'recibido tu reporte' });
    await thanks.waitFor();
    // El aviso del juego distingue si faltó alguna imagen; el navegador puede contar la respuesta algo después.
    check(await thanks.textContent().then(text => text.includes('¡Gracias!')), `el servidor acepta todas las imágenes ${answers}`);
    for (let wait = 0; sent < images && wait < 20; wait += 1) await page.waitForTimeout(100);
    check(sent === images && images >= 2, `el reporte llega al servidor con ${images} imágenes`);
    await page.locator('#open-purchases').click();
    await page.locator('#dialog-body .odds').waitFor();
    await page.locator('#dialog-back').click();
    await page.locator('#open-language').click();
    await Promise.all([page.waitForEvent('load'), page.locator('[data-choice="en"]').click()]);
    await t.playing();
    check(await sky('weather') === false && await sky('mode') === 'low', 'los ajustes se recuerdan al recargar');
    // En inglés no debe quedar ninguna palabra española a la vista en ninguna pantalla.
    const spanish = () => t.state(() => {
      const found = [];
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const { data, parentElement: parent } = walker.currentNode;
        if (parent.closest('[data-raw], script, noscript, #auth') || !parent.checkVisibility?.({ visibilityProperty: true })) continue;
        if (/[áéíóúñ¿¡«]|\b(de|el|la|los|las|tu|un|una|con|para|nivel|madera|oro|comida|piedra)\b/i.test(data) && data.trim() !== 'Español') found.push(data.trim());
      }
      return found;
    });
    const left = new Set();
    const look = async () => { await page.waitForTimeout(250); for (const text of await spanish()) left.add(text); };
    await look();
    await page.locator('[data-tool="shop"]').click();
    for (const tab of await page.locator('#sheet .tab').all()) { await tab.click(); await look(); }
    for (const name of ['battles', 'allies']) { await page.locator(`[data-tool="${name}"]`).click(); await look(); }
    await page.locator('#sheet-close').click();
    for (const id of await t.state(() => { const { engine } = window.socialEmpires; return [...new Map(engine.world.entities.map(entity => [entity.id, entity.uid])).values()]; })) {
      await t.state(uid => { const { engine } = window.socialEmpires; engine.select(engine.world.entities.filter(entity => entity.uid === uid)); }, id);
      await look();
    }
    await t.state(() => window.socialEmpires.engine.select([]));
    await open();
    await look();
    for (const id of ['volume', 'dragons', 'quality', 'theme', 'language', 'email', 'purchases', 'report', 'keys', 'about']) {
      if (!await page.locator(`#open-${id}`).count()) continue;
      await page.locator(`#open-${id}`).click();
      await page.locator('#dialog-back').waitFor();
      await look();
      await page.locator('#dialog-back').click();
    }
    await t.shot('18-menu-ingles');
    check(!left.size, `en inglés no queda español${left.size ? `: ${[...left].slice(0, 40).join(' | ')}` : ''}`);
    await t.context.close();
  },

  async memoria(browser) {
    const t = await Tester.open(browser, 'memoria');
    const { page } = t;
    await t.register();
    const cdp = browserName === 'firefox' || browserName === 'webkit' ? null : await t.context.newCDPSession(page);
    const measure = async () => {
      if (cdp) { await cdp.send('HeapProfiler.enable'); await cdp.send('HeapProfiler.collectGarbage'); }
      const metrics = cdp && (await cdp.send('Memory.getDOMCounters'));
      return { ...(await t.state(() => ({ dom: document.querySelectorAll('*').length, heap: performance.memory?.usedJSHeapSize, ...window.socialEmpires.memory() }))), listeners: metrics?.jsEventListeners };
    };
    const trip = async () => {
      await page.locator('[data-tool="allies"]').click();
      await page.locator('[data-pid="1111"]').click();
      await t.until(() => document.body.dataset.mode === 'visit' && document.body.dataset.view === 'game');
      await page.locator('#leave').click();
      await t.until(() => document.body.dataset.mode === 'home' && document.body.dataset.view === 'game');
      await page.locator('[data-tool="shop"]').click();
      await page.locator('#sheet-close').click();
    };
    await trip();
    await trip();
    const before = await measure();
    for (let index = 0; index < 8; index += 1) await trip();
    await page.waitForTimeout(500);
    const after = await measure();
    check(after.dom <= before.dom + 5, `8 viajes más no acumulan nodos (${before.dom} → ${after.dom})`);
    check(after.sprites === before.sprites && after.megabytes < 420, `ni atlas de imagen (${after.sprites}, ${after.megabytes} MB)`);
    if (cdp) check(after.listeners <= before.listeners + 40, `ni manejadores (${before.listeners} → ${after.listeners})`);
    if (after.heap) check(after.heap < before.heap * 1.25 + 3e6, `ni memoria (${Math.round(before.heap / 1e6)} → ${Math.round(after.heap / 1e6)} MB)`);
    await t.context.close();
  },

  // Se mide sola, sin otras páginas compitiendo por el procesador, y con el mapa en movimiento.
  async fluidez(browser) {
    const t = await Tester.open(browser, 'fluidez');
    const { page } = t;
    await t.register();
    const measure = async name => {
      await t.state(() => {
        const { engine } = window.socialEmpires;
        const { x, y } = engine.camera;
        engine.shake = setInterval(() => { const time = performance.now() / 600; engine.camera.x = x + Math.sin(time) * 260; engine.camera.y = y + Math.cos(time) * 160; }, 8);
      });
      const speed = await t.fps(3);
      await t.state(() => clearInterval(window.socialEmpires.engine.shake));
      const { quality, amount } = await t.state(() => ({ quality: window.socialEmpires.engine.quality, amount: window.socialEmpires.engine.world.entities.length }));
      check(speed.fps >= minimumFps, `${name}: ${speed.fps} FPS, p95 ${speed.p95} ms, ${amount} elementos, resolución ×${quality}`);
    };
    await measure('imperio');
    await page.locator('[data-tool="allies"]').click();
    await page.locator('[data-pid="1111"]').click();
    await t.until(() => document.body.dataset.mode === 'visit' && document.body.dataset.view === 'game');
    await measure('vecino');
    await page.locator('#leave').click();
    await t.until(() => document.body.dataset.mode === 'home' && document.body.dataset.view === 'game');
    await page.locator('[data-tool="battles"]').click();
    await page.locator('[data-mission="100000006"]').click();
    await page.locator('#start-battle').click();
    await t.until(() => document.body.dataset.mode === 'battle' && document.body.dataset.view === 'game');
    await page.locator('#attack-all').click();
    await measure('batalla');
    await t.context.close();
  },

  async movil(browser) {
    // Firefox no emula móviles: se prueba el mismo tamaño y los mismos toques.
    const t = await Tester.open(browser, 'móvil', { viewport: { width: 390, height: 780 }, hasTouch: true, deviceScaleFactor: 3, ...(browserName === 'firefox' ? {} : { isMobile: true }) });
    t.touch = true;
    const { page } = t;
    await t.register();
    await t.shot('12-movil');
    await t.layout('móvil');
    await page.setViewportSize({ width: 780, height: 390 });
    await page.waitForTimeout(200);
    await t.layout('móvil apaisado');
    await page.setViewportSize({ width: 390, height: 780 });
    await page.waitForTimeout(200);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'en móvil no hay desbordamiento horizontal');
    await page.locator('[data-tool="shop"]').tap();
    await t.shot('13-movil-tienda');
    await page.locator('#shop-cards [data-item="10"]').tap();
    await page.locator('#place-ok').tap();
    await t.until(() => window.socialEmpires.engine.world.entities.some(entity => entity.id === 10));
    check(true, 'en móvil se construye tocando la tienda y «Colocar»');
    await t.click({ id: 26 });
    await page.locator('[data-action="train"]').tap();
    await t.until(() => window.socialEmpires.engine.world.entities.find(entity => entity.id === 26).row[7].queue?.length === 1);
    await t.shot('14-movil-panel');
    check(true, 'en móvil se selecciona el ayuntamiento y se entrena');
    await t.context.close();
  },
};

(async () => {
  const channel = ['chrome', 'msedge'].includes(browserName) ? browserName : undefined;
  const browser = await playwright[channel ? 'chromium' : browserName].launch({ channel });
  console.log(`${browserName} ${browser.version()} contra ${base}`);
  let failed = 0;
  const run = async ([name, flow]) => {
    const started = Date.now();
    try { await flow(browser); console.log(`       ${name}: ${Math.round((Date.now() - started) / 1000)} s`); } catch (error) { failed += 1; console.error(` FALLO ${name}: ${error.stack}`); }
  };
  const chosen = Object.entries(flows).filter(([name]) => !only || only.includes(name));
  try {
    const alone = chosen.filter(([name]) => name === 'fluidez' || args.includes('--serial'));
    await Promise.all(chosen.filter(entry => !alone.includes(entry)).map(run));
    for (const entry of alone) await run(entry);
  } finally { await browser.close(); }
  for (const problem of [...new Set(problems)]) console.error(` FALLO ${problem}`);
  console.log(`\n${results.filter(([ok]) => ok).length} comprobaciones correctas, ${failed} recorridos fallidos, ${problems.length} errores de consola o red`);
  process.exit(failed || problems.length ? 1 : 0);
})();
