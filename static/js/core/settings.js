// Ajustes de este dispositivo (imagen, clima, idioma) y de la cuenta (sonido).
import { isChristmas } from '../engine/sky.js';
import { savePreferences } from '../net/api.js';

const KEY = 'social-empires';
// snow: null sigue el calendario (diciembre a Reyes) hasta que el jugador elige.
const defaults = { theme: 'auto', particles: true, tutorial: {}, weather: true, dayNight: true, lights: true, snow: null, blood: true, dragons: 'original', quality: 'auto', language: 'es' };

function read() {
  try { return { ...defaults, ...JSON.parse(localStorage.getItem(KEY)) }; } catch { return { ...defaults }; }
}

export const device = read();
export const account = { music: false, effects: true, volume: 65 };
export const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
const night = window.matchMedia('(prefers-color-scheme: dark)');
const listeners = new Set();

export const isDark = () => (device.theme === 'auto' ? night.matches : device.theme === 'dark');
export const particlesOn = () => device.particles && !calm.matches;
export const snowing = () => device.snow ?? isChristmas(new Date());
export const onChange = listener => listeners.add(listener);

function applyTheme() {
  document.documentElement.dataset.theme = isDark() ? 'dark' : 'light';
  document.querySelector('meta[name="theme-color"]').content = isDark() ? '#121a28' : '#ffffff';
  for (const listener of listeners) listener();
}
night.addEventListener('change', applyTheme);
calm.addEventListener('change', applyTheme);

export function setDevice(name, value) {
  device[name] = value;
  // En modo privado el almacenamiento puede estar bloqueado: el ajuste vale para esta visita.
  try { localStorage.setItem(KEY, JSON.stringify(device)); } catch { /* sin almacenamiento */ }
  applyTheme();
}

export function loadAccount(values) { Object.assign(account, values || {}); }
export function setAccount(name, value) {
  account[name] = value;
  for (const listener of listeners) listener();
  return savePreferences({ [name]: value });
}

applyTheme();
