// Menú: sonido, juego, cuenta, ayuda y comunidad. Cada apartado con flecha abre su página.
import { app, go, veil } from '../core/app.js';
import { sound } from '../core/audio.js';
import { number } from '../core/format.js';
import { language } from '../core/i18n.js';
import { account, device, setAccount, setDevice, snowing } from '../core/settings.js';
import * as api from '../net/api.js';
import { attachments } from './attach.js';
import { asset } from '../net/site.js';
import * as eco from '../game/economy.js';
import { $, closeDialog, closeSheet, confirm, h, icon, openDialog, toast } from './dom.js';
import { startTutorial } from './tutorial.js';

const KEYS = [['B', 'Construir'], ['E', 'Elegir ejército'], ['R', 'Elegir con recuadro'], ['V', 'Aliados'], ['H', 'Ir al ayuntamiento'], ['Esc', 'Cancelar']];
const THEMES = { auto: 'Automático', light: 'Claro', dark: 'Oscuro' };
const DRAGONS = { small: 'Reducido', original: 'Original', large: 'Grande' };
const QUALITIES = { auto: 'Automática', high: 'Alta', medium: 'Media', low: 'Baja' };
const LANGUAGES = { es: 'Español', en: 'English' };
const NETWORKS = { discord: ['Discord', '#5865f2'], facebook: ['Facebook', '#0866ff'], instagram: ['Instagram', '#d6296b'], whatsapp: ['WhatsApp', '#128c4a'], tiktok: ['TikTok', '#111111'] };
const SPENT = { buy: 'Compra', exchange: 'Cambio por oro', expand: 'Ampliación de terreno', upgrade: 'Mejora', time_buy: 'Reloj de arena', skin: 'Paisaje' };

let scroll = 0;
const saved = (name, value) => setAccount(name, value).catch(error => toast(error.message, 'error'));
const tile = (name, color) => h('span', { class: 'tile', style: `background:${color}` }, icon(name));
const words = (label, detail) => h('span', { class: 'words' }, h('span', {}, label), detail ? h('small', {}, detail) : null);
const group = (title, ...rows) => h('section', { class: 'menu-group' }, h('h3', {}, title), h('div', { class: 'menu-list' }, rows.flat()));
// Ajuste rápido: la casilla entera se enciende o se apaga de un toque.
const toggle = (id, name, color, label, value, change) => h('label', { class: 'quick' }, tile(name, color), h('span', {}, label),
  h('input', { type: 'checkbox', role: 'switch', id, checked: value, onchange: event => change(event.target.checked, event.target) }));
const row = (id, name, color, label, detail, open) => h('button', { class: 'menu-row', id, onclick: open }, tile(name, color), words(label, detail), icon('chevron-right'));

// Página interior con flecha para volver al menú, en el mismo punto de la lista.
function page(title, body, focus) {
  scroll = document.getElementById('menu-top') ? document.getElementById('dialog-body').scrollTop : scroll;
  openDialog(title, body, { back: () => openMenu(true) });
  document.getElementById('dialog-body').scrollTop = 0;
  (focus || document.getElementById('dialog-back')).focus({ preventScroll: true });
}
const choices = (name, options, value, change, notes = {}) => h('div', { class: 'menu-list', role: 'radiogroup' },
  Object.entries(options).map(([key, label]) => h('label', { class: 'menu-row', 'data-choice': key }, words(label, notes[key]),
    h('input', { type: 'radio', name, value: key, checked: key === value, onchange: () => change(key) }))));

const qualityNow = () => (device.quality === 'auto' ? `Automática (${QUALITIES[app.engine.level]})` : QUALITIES[device.quality]);
const volume = () => page('Volumen', h('label', { class: 'slider' }, h('span', {}, 'Volumen general'), h('output', { id: 'volume-value' }, `${account.volume} %`),
  h('input', { type: 'range', id: 'set-volume', min: 0, max: 100, value: account.volume,
    oninput: event => { document.getElementById('volume-value').textContent = `${event.target.value} %`; },
    onchange: event => { saved('volume', Number(event.target.value)); sound('collect'); } })));
const theme = () => page('Tema', [h('p', {}, 'Cambia el color de los paneles y botones.'), choices('theme', THEMES, device.theme, value => setDevice('theme', value))]);
const dragons = () => page('Tamaño de dragones y dioses', [h('p', {}, 'Cambia solo cómo se ven en tu pantalla. Su fuerza es la misma.'),
  choices('dragons', DRAGONS, device.dragons, value => setDevice('dragons', value))]);
const quality = () => page('Calidad gráfica', [h('p', {}, 'Bájala si el juego va lento o tu móvil se calienta.'),
  choices('quality', QUALITIES, device.quality, value => setDevice('quality', value),
    { auto: 'Se adapta a tu equipo', high: 'Máxima nitidez', medium: 'Equilibrada', low: 'Menos nitidez y menos efectos' })]);
const languages = () => page('Idioma', [h('p', {}, 'El juego se recarga al cambiar de idioma.'), choices('language', LANGUAGES, language, chooseLanguage)]);

export async function chooseLanguage(value) {
  setDevice('language', value);
  if (app.scene?.name === 'home') await app.home.flushMoves();
  window.location.reload();
}

function fullscreen(on, input) {
  const change = on ? document.documentElement.requestFullscreen() : document.exitFullscreen();
  change.catch(() => { input.checked = !on; toast('El navegador no ha permitido la pantalla completa.', 'error'); });
}
document.addEventListener('fullscreenchange', () => {
  const input = document.getElementById('set-fullscreen');
  if (input) input.checked = Boolean(document.fullscreenElement);
});

// Formulario de una página: bloquea el botón mientras envía y enseña el error debajo.
function form(fields, action, send) {
  const error = h('p', { class: 'error', role: 'alert' });
  const button = h('button', { class: 'btn', type: 'submit' }, action);
  return h('form', { onsubmit: async event => {
    event.preventDefault();
    button.disabled = true;
    error.textContent = '';
    try { await send(); } catch (problem) { error.textContent = problem.message; } finally { button.disabled = false; }
  } }, fields, error, button);
}

async function email() {
  try {
    const { email: current, recovery } = await api.email();
    const address = h('input', { type: 'email', id: 'new-email', autocomplete: 'email', maxLength: 254, required: true });
    const password = h('input', { type: 'password', id: 'email-password', autocomplete: 'current-password', maxLength: 128, required: true });
    page('Correo de recuperación', [
      h('p', {}, 'Con este correo entras en el juego y recuperas la cuenta si olvidas la contraseña.'),
      h('div', { class: 'current' }, icon('mail'), h('strong', { 'data-raw': true }, current || '—')),
      recovery ? null : h('p', { class: 'odds' }, 'El envío de correos aún no está activado en este servidor. Mientras tanto, quien administra el juego puede darte una contraseña nueva.'),
      form([h('label', {}, h('span', {}, 'Correo nuevo'), address), h('label', {}, h('span', {}, 'Tu contraseña actual'), password)], 'Guardar correo', async () => {
        await api.changeEmail({ email: address.value, password: password.value });
        toast('Correo guardado.', 'good');
        openMenu(true);
      })]);
  } catch (error) { toast(error.message, 'error'); }
}

async function purchases() {
  try {
    const { purchases: list } = await api.purchases();
    const date = new Intl.DateTimeFormat(language, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    page('Mis compras', [h('p', {}, 'Lo último que has pagado con cash. El juego no cobra dinero real.'),
      list.length ? h('ul', { class: 'menu-list', id: 'purchases' }, list.map(entry => h('li', { class: 'menu-row' },
        words(entry.kind === 'buy' && app.catalog.get(entry.item)?.name || SPENT[entry.kind] || 'Cash gastado', date.format(entry.at * 1000)),
        h('b', { class: 'price' }, `−${number(entry.cash)}`, h('img', { class: 'art', src: asset('/assets/html5/ui/cash.webp'), alt: 'Cash' })))))
        : h('p', { class: 'odds' }, 'Todavía no hay compras. Aparecerán aquí a partir de ahora.')]);
  } catch (error) { toast(error.message, 'error'); }
}

function report() {
  const text = h('textarea', { id: 'report-text', rows: 5, minLength: 10, maxLength: 1000, required: true, placeholder: '¿Qué ha pasado? ¿Qué estabas haciendo?' });
  const images = attachments();
  const sheet = form([h('label', {}, h('span', {}, 'Describe el problema'), text), images.node], 'Enviar reporte', async () => {
    const { engine, scene, site } = app;
    const { id } = await api.report({ message: text.value, detail: `v${site.version} ${scene?.name} ${engine.width}x${engine.height} ${engine.level} ${Math.round(engine.stats.fps)}fps ${navigator.userAgent}` });
    // El texto ya está guardado: si falla una imagen se avisa, pero no se repite el reporte.
    let lost = 0;
    for (const blob of images.blobs()) await api.reportImage(id, blob).catch(() => { lost += 1; });
    images.clear();
    if (lost) toast('Hemos recibido tu reporte, pero alguna imagen no se pudo enviar.', 'error'); else toast('¡Gracias! Hemos recibido tu reporte.', 'good');
    openMenu(true);
  });
  images.listen(sheet);
  page('Reportar un problema', [h('p', {}, 'Lo leerá quien administra el juego. También se envían la versión del juego, tu navegador y el tamaño de la pantalla.'), sheet], text);
}

const about = () => page('Acerca del juego', [h('p', { class: 'logo' }, 'Social Empires'),
  h('p', {}, 'Recreación no oficial del juego clásico de Facebook. Funciona en el navegador, sin Flash y sin instalar nada.'),
  h('dl', { class: 'keys' }, h('div', {}, h('dt', {}, 'Versión'), h('dd', {}, app.site.version || '—')), h('div', {}, h('dt', {}, 'Iconos'), h('dd', {}, 'Lucide · Simple Icons'))),
  h('small', {}, 'Los personajes y el nombre del juego original pertenecen a sus autores.')]);
const keyboard = () => page('Atajos de teclado', h('dl', { class: 'keys' }, KEYS.map(([name, text]) => h('div', {}, h('dt', {}, h('kbd', {}, name)), h('dd', {}, text)))));

function leave() {
  confirm('Salir', 'Tu imperio queda guardado. Para volver necesitarás tu usuario y tu contraseña.', 'Salir', async () => {
    try {
      if (app.scene?.name === 'home') await app.home.flushMoves();
      veil('Cerrando la sesión…', 0.05); // Con el velo echado ya no sale ningún aviso periódico.
      api.setSession(await api.logout());
      await go('auth');
    } catch (error) {
      document.body.dataset.view = 'game';
      toast(error.message, 'error');
    }
  }, { danger: true });
}

function profile() {
  const [won, needed] = eco.levelProgress();
  return h('header', { class: 'profile' }, h('span', { class: 'medal' }, number(eco.state.resources.level)),
    h('div', {}, h('strong', { 'data-raw': true }, $('empire-name').textContent), h('small', {}, `${number(won)} / ${number(needed)} XP`),
      h('div', { class: 'meter' }, h('i', { style: `transform:scaleX(${Math.min(1, won / needed)})` }))),
    h('span', { class: 'purse' }, h('img', { class: 'art', src: asset('/assets/html5/ui/cash.webp'), alt: 'Cash' }), h('b', {}, number(eco.state.resources.cash))));
}

function openMenu(returning = false) {
  const inHome = app.scene?.name === 'home';
  const links = Object.entries(NETWORKS).filter(([key]) => app.site.community?.[key]);
  openDialog('Menú', [
    h('i', { id: 'menu-top', hidden: true }),
    eco.state.config ? profile() : null,
    h('section', { class: 'menu-group' }, h('h3', {}, 'Ajustes rápidos'), h('div', { class: 'quicks' },
      toggle('set-music', 'music', '#7a4fd0', 'Música', account.music, value => saved('music', value)),
      toggle('set-effects', 'volume-2', '#2872c9', 'Efectos', account.effects, value => { saved('effects', value); if (value) sound('collect'); }),
      toggle('set-weather', 'cloud-sun', '#2b86b8', 'Clima', device.weather, value => setDevice('weather', value)),
      toggle('set-cycle', 'sun-moon', '#4a55b5', 'Ciclo de día y noche', device.dayNight, value => setDevice('dayNight', value)),
      toggle('set-lights', 'lightbulb', '#b57a00', 'Luces de noche', device.lights, value => setDevice('lights', value)),
      toggle('set-snow', 'snowflake', '#2590a8', 'Nieve de Navidad', snowing(), value => setDevice('snow', value)),
      toggle('set-blood', 'droplet', '#b3202c', 'Sangre en combate', device.blood, value => setDevice('blood', value)),
      toggle('set-particles', 'wand-sparkles', '#a13f9c', 'Partículas y destellos', device.particles, value => setDevice('particles', value)),
      document.fullscreenEnabled ? toggle('set-fullscreen', 'expand', '#55637b', 'Pantalla completa', Boolean(document.fullscreenElement), fullscreen) : null)),
    h('div', { class: 'menu-columns' },
      group('Juego',
        row('open-volume', 'sliders-horizontal', '#a8622a', 'Volumen', `${account.volume} %`, volume),
        row('open-quality', 'gem', '#2f7fd6', 'Calidad gráfica', qualityNow(), quality),
        row('open-dragons', 'flame', '#c4511d', 'Tamaño de dragones y dioses', DRAGONS[device.dragons], dragons),
        row('open-theme', 'palette', '#5b6b2f', 'Tema', THEMES[device.theme], theme),
        row('open-language', 'languages', '#1d7d5a', 'Idioma', LANGUAGES[language], languages),
        document.fullscreenEnabled ? null : row('open-fullscreen', 'expand', '#55637b', 'Pantalla completa', '', () => page('Pantalla completa', h('p', {}, 'Este navegador no deja activarla desde el juego. En iPhone, toca Compartir y elige «Añadir a pantalla de inicio»: al abrirlo desde ahí ocupará toda la pantalla.')))),
      group('Cuenta',
        row('open-email', 'mail', '#b8452f', 'Correo de recuperación', '', email),
        row('open-purchases', 'receipt', '#2c7d3a', 'Mis compras', '', purchases)),
      group('Ayuda',
        row('open-report', 'bug', '#b3202c', 'Reportar un problema', 'Puedes adjuntar imágenes', report),
        inHome ? row('replay-tutorial', 'graduation-cap', '#2557d6', 'Repetir tutorial', '', () => { closeDialog(); closeSheet(); app.engine.select([]); startTutorial(); }) : null,
        window.matchMedia('(hover: hover)').matches ? row('open-keys', 'keyboard', '#55637b', 'Atajos de teclado', '', keyboard) : null,
        row('open-about', 'book-open', '#8a5a1f', 'Acerca del juego', '', about)),
      links.length ? group('Comunidad', links.map(([key, [name, color]]) => h('a', { class: 'menu-row', href: app.site.community[key], target: '_blank', rel: 'noopener noreferrer', 'data-network': key },
        tile(`brand-${key}`, color), words(name), icon('chevron-right')))) : null),
    h('button', { class: 'btn quiet leave', id: 'logout', onclick: leave }, icon('log-out'), 'Salir')], { tone: 'wide menu' });
  document.getElementById('dialog-body').scrollTop = returning ? scroll : 0;
}

export const openSettings = () => openMenu();
