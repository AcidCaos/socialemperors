// Arranque del cliente: crea el motor, conecta la barra de herramientas y entra.
import { app, failed, go, veil } from './core/app.js';
import { playMusic } from './core/audio.js';
import { isDark, onChange, particlesOn } from './core/settings.js';
import { memory, progress } from './engine/assets.js';
import { Engine } from './engine/engine.js';
import * as eco from './game/economy.js';
import * as api from './net/api.js';
import { setupAuth, startSession } from './scenes/auth.js';
import { openBattles } from './scenes/battle.js';
import { home } from './scenes/home.js';
import { travel } from './scenes/visit.js';
import { openAllies } from './ui/allies.js';
import { $, closeSheet, dialogOpen, setupOverlays, sheetOpen, toast } from './ui/dom.js';
import { setupMinimap } from './ui/hud.js';
import { openSettings } from './ui/settings.js';
import { advance } from './ui/tutorial.js';

setupOverlays();
app.engine = new Engine($('map'));
setupMinimap();
setupAuth();

const applySettings = () => {
  app.engine.nightGoal = isDark() ? 1 : 0;
  app.engine.particles.enabled = particlesOn();
};
onChange(applySettings);
applySettings();
app.engine.night = app.engine.nightGoal;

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
    const session = await api.session();
    startSession(session);
    if (session.authenticated) await go('home', {}, { text: 'Cargando tu imperio…' });
    else await go('auth', { admin: session.admin });
  } catch (error) { failed(error); }
}
$('loading-retry').addEventListener('click', boot);

// Punto de apoyo para las pruebas automáticas de navegador; no concede ventajas:
// cada acción se valida en el servidor.
window.socialEmpires = { app, engine: app.engine, eco, progress, memory, playMusic, advance };
boot();
