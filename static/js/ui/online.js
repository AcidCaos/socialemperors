// Jugadores conectados: cada cliente avisa al servidor una vez por minuto mientras se ve.
import { number } from '../core/format.js';
import * as api from '../net/api.js';
import { $ } from './dom.js';

let last = 0;
async function beat() {
  if (document.hidden || document.body.dataset.view !== 'game' || Date.now() - last < 55000) return;
  last = Date.now();
  try {
    const { online } = await api.online();
    $('online-count').textContent = number(online);
    $('online').hidden = false;
  } catch { $('online').hidden = true; } // Un dato accesorio: sin red, se oculta y se reintenta.
}

export function setupOnline() {
  setInterval(beat, 1000);
}
