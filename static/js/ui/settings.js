// Ajustes: tema, sonido, partículas, ayuda y sesión.
import { app, go } from '../core/app.js';
import { sound } from '../core/audio.js';
import { account, device, setAccount, setDevice } from '../core/settings.js';
import * as api from '../net/api.js';
import { closeDialog, closeSheet, h, icon, openDialog, toast } from './dom.js';
import { startTutorial } from './tutorial.js';

const KEYS = [['B', 'Construir'], ['E', 'Elegir ejército'], ['R', 'Elegir con recuadro'], ['V', 'Aliados'], ['H', 'Ir al ayuntamiento'], ['Esc', 'Cancelar']];

export function openSettings() {
  const saved = (name, value) => setAccount(name, value).catch(error => toast(error.message, 'error'));
  const toggle = (label, value, change, id) => h('label', { class: 'row' }, h('span', {}, label), h('input', { type: 'checkbox', role: 'switch', id, checked: value, onchange: event => change(event.target.checked) }));
  const theme = (value, name, text) => h('label', { class: 'segment' }, h('input', { type: 'radio', name: 'theme', value, checked: device.theme === value, onchange: () => setDevice('theme', value) }), h('span', {}, icon(name), text));
  const inHome = app.scene?.name === 'home';
  openDialog('Ajustes', [
    h('fieldset', { class: 'segments' }, h('legend', {}, 'Tema'), theme('auto', 'monitor', 'Automático'), theme('light', 'sun', 'Claro'), theme('dark', 'moon', 'Oscuro')),
    toggle('Música', account.music, value => saved('music', value), 'set-music'),
    toggle('Efectos de sonido', account.effects, value => { saved('effects', value); if (value) sound('collect'); }, 'set-effects'),
    h('label', { class: 'row' }, h('span', {}, 'Volumen'), h('input', { type: 'range', min: 0, max: 100, value: account.volume, onchange: event => { saved('volume', Number(event.target.value)); sound('collect'); } })),
    toggle('Partículas y destellos', device.particles, value => setDevice('particles', value), 'set-particles'),
    window.matchMedia('(hover: hover)').matches ? h('details', {}, h('summary', {}, 'Atajos de teclado'), h('dl', { class: 'keys' }, KEYS.map(([name, text]) => h('div', {}, h('dt', {}, h('kbd', {}, name)), h('dd', {}, text))))) : null,
    h('div', { class: 'links' },
      inHome ? h('button', { class: 'btn quiet small', id: 'replay-tutorial', onclick: () => { closeDialog(); closeSheet(); app.engine.select([]); startTutorial(); } }, icon('graduation-cap'), 'Repetir tutorial') : null,
      document.fullscreenEnabled ? h('button', { class: 'btn quiet small', onclick: () => { closeDialog(); (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {}); } }, icon('maximize'), 'Pantalla completa') : null,
      h('a', { class: 'btn quiet small', href: '/account' }, icon('user'), 'Mi cuenta'),
      h('button', { class: 'btn quiet small', id: 'logout', onclick: logout }, icon('log-out'), 'Cerrar sesión'))]);
}

async function logout() {
  closeDialog();
  try {
    if (app.scene?.name === 'home') await app.home.flushMoves();
    api.setSession(await api.logout());
    await go('auth');
  } catch (error) { toast(error.message, 'error'); }
}
