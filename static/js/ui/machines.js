// Menús de los edificios especiales: máquina del tiempo, máquina del clima y accesos directos.
import { app } from '../core/app.js';
import { sound } from '../core/audio.js';
import { number } from '../core/format.js';
import { calm } from '../core/settings.js';
import * as eco from '../game/economy.js';
import { asset } from '../net/site.js';
import { art, closeDialog, dialogOpen, h, icon, openDialog, price, toast } from './dom.js';

const SKINS = { 0: 'Pradera', 1: 'Desierto', 2: 'Nieve', 4: 'Montaña', 5: 'Jungla', 6: 'Nubes' };
const lapse = hours => (hours < 1 ? `${hours * 60} minutos` : hours === 1 ? '1 hora' : hours === 24 ? '1 día' : `${hours} horas`);
const picture = name => h('img', { class: 'photo', src: asset(`/assets/html5/ui/${name}.webp`), alt: '', width: 296, height: 205, draggable: false });
const purse = () => h('span', { class: 'purse' }, art('cash'), h('b', {}, number(eco.state.resources.cash)));

function timeMachine() {
  const { timePackets } = eco.state.config;
  const buy = async (packet, cost) => {
    if (!eco.enough('c', cost)) { toast(eco.missing([['c', cost]]), 'error'); return; }
    if (await app.home.act('time_buy', { packet })) sound('collect');
    if (dialogOpen()) timeMachine();
  };
  openDialog('Máquina del tiempo', [
    h('div', { class: 'lead' }, h('p', {}, 'Viaja al futuro: tus recursos, entrenamientos y batallas avanzan de golpe.'), purse()),
    h('div', { class: 'gallery', id: 'hourglasses' }, timePackets.map(([hours, cost], packet) => {
      const kept = eco.state.hourglasses[packet] || 0;
      return h('article', { class: 'tile-card', 'data-packet': packet }, picture(`time${packet}`), kept ? h('b', { class: 'count' }, `× ${kept}`) : null,
        h('strong', {}, lapse(hours)),
        h('div', { class: 'pair' },
          h('button', { class: 'btn small', 'data-use': packet, disabled: !kept, onclick: () => travel(packet, hours) }, 'Usar'),
          h('button', { class: 'btn small quiet', 'data-buy': packet, title: 'Comprar', onclick: () => buy(packet, cost) }, icon('plus'), price('c', cost, eco.enough('c', cost)))));
    }))], { tone: 'wide' });
}

// La animación original del reloj, mientras el servidor adelanta la partida.
async function travel(packet, hours) {
  if (document.getElementById('travel')) return;
  closeDialog();
  const curtain = h('div', { id: 'travel', role: 'status' }, h('i', { style: `background-image:url("${asset('/assets/html5/ui/timeloop.webp')}")` }),
    h('strong', {}, 'Viajando al futuro'), h('span', {}, lapse(hours)));
  document.body.append(curtain);
  sound('level');
  const wait = new Promise(resolve => { setTimeout(resolve, calm.matches ? 500 : 2400); });
  const done = await app.home.act('time_use', { packet });
  if (done) {
    await wait;
    if (app.scene === app.home) await app.home.reload().catch(error => toast(error.message, 'error'));
  }
  curtain.classList.add('out');
  setTimeout(() => curtain.remove(), 400);
  if (done) toast(`Has viajado al futuro: ${lapse(hours)}.`, 'good');
}

function weather() {
  const { skins, skinCost } = eco.state.config;
  const { skin: current, skins: owned } = eco.state;
  const use = async skin => {
    if (!owned.includes(skin) && !eco.enough('c', skinCost)) { toast(eco.missing([['c', skinCost]]), 'error'); return; }
    if (await app.home.act('skin', { skin })) {
      app.home.world.skin = skin;
      sound('collect');
    }
    if (dialogOpen()) weather();
  };
  openDialog('Máquina del clima', [
    h('div', { class: 'lead' }, h('p', {}, 'Elige el paisaje de tu imperio. Los que desbloquees son tuyos para siempre.'), purse()),
    h('div', { class: 'gallery', id: 'skins' }, skins.map(skin => h('button', { class: 'tile-card', 'data-skin': skin, 'aria-pressed': String(skin === current), disabled: skin === current, onclick: () => use(skin) },
      picture(`skin${skin}`), h('strong', {}, SKINS[skin]),
      skin === current ? h('span', { class: 'state' }, icon('check'), 'En uso') : owned.includes(skin) ? h('span', { class: 'state' }, 'Usar') : price('c', skinCost, eco.enough('c', skinCost)))))], { tone: 'wide' });
}

const battles = ['Ir a batallas', 'ship', () => app.tool('battles')];
const allies = ['Ver aliados', 'users', () => app.tool('allies')];
const MENUS = new Map([
  [1463, ['Viajar en el tiempo', 'hourglass', timeMachine]], [373, ['Cambiar el paisaje', 'cloud-sun', weather]],
  [1284, ['Abrir almacén', 'archive', () => { app.engine.select([]); app.shop.open({ category: 'stored', sub: 0, text: '' }); }]],
  // Puertos, zepelines y arena; mercado aliado, mesa redonda, embajadas y cumbre.
  ...[224, 299, 343, 344, 1283].map(id => [id, battles]), ...[234, 266, 352, 387, 389, 470].map(id => [id, allies]),
]);
export const menuOf = entity => (entity.unit || entity.side !== 0 ? null : MENUS.get(entity.id));
