// Aliados (solicitudes y amigos) y vecinos para visitar.
import { asset } from '../net/site.js';
import { app } from '../core/app.js';
import * as api from '../net/api.js';
import { $, h, icon, openSheet, sheetOpen, toast } from './dom.js';

let lists = { friends: [], incoming: [], outgoing: [] };
let timer = 0;

export async function refreshAllies() {
  try {
    lists = await api.social('social.list');
  } catch { return; } // Sin red se conserva lo último que se sabía.
  const badge = $('allies-badge');
  badge.hidden = !lists.incoming.length;
  badge.textContent = lists.incoming.length;
}

// Consulta ligera cada minuto, solo con la pestaña a la vista.
export function watchAllies() {
  clearInterval(timer);
  refreshAllies();
  timer = setInterval(() => { if (!document.hidden && app.scene?.name === 'home') refreshAllies(); }, 60000);
}
export function stopAllies() { clearInterval(timer); }

const face = (neighbor, name) => (neighbor?.pic ? h('img', { src: asset(neighbor.pic), alt: '', width: 44, height: 44, loading: 'lazy' }) : h('span', { class: 'avatar' }, name.slice(0, 1).toUpperCase()));

export async function openAllies(visit) {
  await refreshAllies();
  const { neighbors } = app.save;
  const again = () => { if (sheetOpen() === 'allies') openAllies(visit); };
  const input = h('input', { id: 'ally-name', placeholder: 'Nombre de usuario', maxLength: 32, autocapitalize: 'none', spellcheck: false, 'aria-label': 'Usuario que quieres añadir' });
  const invite = async event => {
    event.preventDefault();
    const username = input.value.trim();
    if (!username) { input.focus(); return; }
    try {
      await api.social('friend.request', { username });
      toast(`Solicitud enviada a ${username}.`, 'good');
      again();
    } catch (error) { toast(error.message, 'error'); }
  };
  const accept = request => async () => {
    try {
      await api.social('friend.accept', { request_id: request.id });
      toast(`${request.username} ya es tu aliado.`, 'good');
      app.save.neighbors = (await api.gameSave()).neighbors;
      again();
    } catch (error) { toast(error.message, 'error'); }
  };
  const row = (name, detail, neighbor, action) => h('li', { class: 'person' }, face(neighbor, name), h('div', {}, h('strong', { 'data-raw': true }, name), h('small', {}, detail)), action);
  const visitButton = neighbor => h('button', { class: 'btn quiet small', 'data-pid': neighbor.pid, onclick: () => visit(neighbor) }, 'Visitar');
  const known = name => neighbors.find(entry => !entry.npc && entry.name === name);
  const names = new Set(lists.friends.map(friend => friend.username));
  const others = neighbors.filter(entry => entry.npc || !names.has(entry.name));
  openSheet('allies', 'Aliados', [
    h('form', { class: 'inline', onsubmit: invite }, input, h('button', { class: 'btn' }, icon('user-plus'), 'Añadir')),
    lists.incoming.length ? h('section', {}, h('h3', {}, 'Quieren ser tus aliados'), h('ul', { class: 'people' }, lists.incoming.map(request => row(request.username, 'Te ha enviado una solicitud', null,
      h('button', { class: 'btn small', 'data-accept': request.username, onclick: accept(request) }, 'Aceptar'))))) : null,
    h('section', {}, h('h3', {}, 'Tus aliados'), lists.friends.length || lists.outgoing.length ? h('ul', { class: 'people', id: 'friends' },
      lists.friends.map(({ username }) => { const neighbor = known(username); return row(username, neighbor ? `Nivel ${neighbor.level}` : 'Aliado', neighbor, neighbor ? visitButton(neighbor) : null); }),
      lists.outgoing.map(request => row(request.username, 'Solicitud pendiente', null, null)))
      : h('p', { class: 'empty' }, 'Añade a un jugador por su nombre de usuario para visitarlo desde aquí.')),
    h('section', {}, h('h3', {}, 'Imperios vecinos'), h('ul', { class: 'people' }, others.map(neighbor => row(neighbor.name, `Nivel ${neighbor.level}`, neighbor, visitButton(neighbor)))))]);
}
