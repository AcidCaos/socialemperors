// Arranque del cliente: crea el motor, conecta la barra de herramientas y entra.
import { app, failed, go, veil } from './core/app.js';
import { playMusic } from './core/audio.js';
import { speak } from './core/i18n.js';
import { calm, device, isDark, onChange, particlesOn, snowing } from './core/settings.js';
import { memory, progress } from './engine/assets.js';
import { Engine, GIANT_SIZE } from './engine/engine.js';
import * as eco from './game/economy.js';
import * as api from './net/api.js';
import { resetPassword, setupAuth, startSession } from './scenes/auth.js';
import { openBattles } from './scenes/battle.js';
import { home } from './scenes/home.js';
import { travel } from './scenes/visit.js';
import { openAllies } from './ui/allies.js';
import { $, closeSheet, dialogOpen, setupOverlays, sheetOpen, toast } from './ui/dom.js';
import { setupMinimap } from './ui/hud.js';
import { setupOnline } from './ui/online.js';
import { openSettings } from './ui/settings.js';
import { advance } from './ui/tutorial.js';

setupOverlays();
app.engine = new Engine($('map'));
setupMinimap();
setupAuth();
setupOnline();

const applySettings = () => {
  const { engine } = app;
  const { sky } = engine;
  // Sin ciclo, el mapa acompaña al tema: de noche si los paneles son oscuros.
  Object.assign(sky, { weather: device.weather, cycle: device.dayNight, snow: snowing(), fixedNight: isDark() ? 1 : 0, still: calm.matches });
  engine.lights = device.lights;
  engine.giants = GIANT_SIZE[device.dragons] || 1;
  engine.setQuality(device.quality);
  engine.particles.enabled = particlesOn();
};
onChange(applySettings);
applySettings();
app.engine.night = app.engine.sky.update(0);

app.boxTool = on => {
  app.engine.boxTool = on;
  document.querySelector('[data-tool="box"]').setAttribute('aria-pressed', String(on));
};

const sheets = { shop: () => app.shop.open(), battles: openBattles, allies: () => openAllies(travel) };

app.tool = name => {
  const { engine, scene } = app;
  if (dialogOpen() || !scene?.map || document.body.dataset.view !== 'game') return;
  if (name === 'home') { scene.home(); return; }
  if (name === 'box') {
    app.boxTool(!engine.boxTool);
    if (engine.boxTool) toast('Arrastra sobre el mapa para elegir tropas.');
    return;
  }
  if (name === 'army') {
    const soldiers = scene.name === 'battle' ? scene.battle.alive : home.soldiers();
    if (soldiers.length) engine.select(soldiers); else toast('No tienes tropas. Entrena soldados en un cuartel.');
    return;
  }
  if (scene !== home) return;
  if (engine.ghost) app.shop.cancel();
  if (sheetOpen() === name) { closeSheet(); return; }
  engine.select([]);
  sheets[name]();
};

for (const button of document.querySelectorAll('[data-tool]')) button.addEventListener('click', () => app.tool(button.dataset.tool));
$('open-settings').addEventListener('click', openSettings);
$('empire-name').addEventListener('click', () => home.rename());
$('res-cash').parentElement.addEventListener('click', () => home.exchange());

// Al esconder la pestaña se guarda la posición de las tropas; si se vuelve
// después de un rato largo, el mapa se pone al día con el servidor.
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (app.scene !== home) return;
  if (document.hidden) { hiddenAt = Date.now(); home.flushMoves(); } else if (Date.now() - hiddenAt > 300000 && !app.engine.ghost && !dialogOpen()) home.reload().catch(() => {});
});

async function boot() {
  veil('Conectando…', 0.1);
  try {
    await speak(device.language);
    const [session, site] = await Promise.all([api.session(), api.site().catch(() => ({}))]);
    app.site = site;
    startSession(session);
    const token = window.location.hash.match(/^#recuperar=(.+)$/)?.[1];
    if (token) {
      window.history.replaceState(null, '', window.location.pathname);
      await go('auth');
      resetPassword(token);
    } else if (session.authenticated) await go('home', {}, { text: 'Cargando tu imperio…' });
    else await go('auth', { admin: session.admin });
  } catch (error) { failed(error); }
}
$('loading-retry').addEventListener('click', boot);

// Punto de apoyo para las pruebas automáticas de navegador; no concede ventajas:
// cada acción se valida en el servidor.
window.socialEmpires = { app, engine: app.engine, eco, progress, memory, playMusic, advance };
boot();
