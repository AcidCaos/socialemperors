// Dónde está cada cosa. En el servidor del juego todo cuelga de la misma dirección; en
// GitHub Pages los dibujos están allí y la partida sigue en el servidor (data-api).
const { base = '', api = '' } = globalThis.document?.documentElement.dataset ?? {};
export const remote = Boolean(api);
export const asset = path => (path?.startsWith('/') ? base + path : path);
export const server = path => api + path;

const KEY = 'social-empires-session';
let memory = '';
// Entre dos webs distintas los navegadores bloquean las cookies: la sesión firmada viaja en una cabecera.
export function token() {
  if (!remote) return '';
  try { return localStorage.getItem(KEY) || memory; } catch { return memory; }
}
export function keepToken(value) {
  if (!remote || value === null) return;
  memory = value;
  try { if (value) localStorage.setItem(KEY, value); else localStorage.removeItem(KEY); } catch { /* sin almacenamiento */ }
}
