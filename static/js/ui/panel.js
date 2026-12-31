// Ficha de lo que está seleccionado: datos en vivo y acciones.
import { app } from '../core/app.js';
import { clock, number, RESOURCE } from '../core/format.js';
import { canFight, isWorker } from '../game/combat.js';
import * as eco from '../game/economy.js';
import { menuOf } from './machines.js';
import { $, confirm, h, icon, price, thumb, toast } from './dom.js';

let live = null; // Actualiza cifras sin rehacer los botones.
export const refreshPanel = () => live?.();

function action(label, name, run, { id = label, cost = null, main = false, title = label, danger = false } = {}) {
  return h('button', { class: `act${main ? ' main' : ''}${danger ? ' danger' : ''}`, 'data-action': id, title, onclick: run }, icon(name), h('span', {}, label),
    cost ? cost.map(([kind, amount]) => price(kind, amount, eco.enough(kind, amount))) : null);
}
const fact = (name, text) => h('span', { class: 'fact' }, icon(name), text);

export function renderPanel(scene) {
  const panel = $('panel');
  const chosen = [...app.engine.selection].filter(entity => !entity.dead);
  live = null;
  const was = panel.hidden;
  panel.hidden = !chosen.length;
  document.body.classList.toggle('selected', Boolean(chosen.length));
  if (!chosen.length) return;
  const units = chosen.filter(entity => entity.unit);
  panel.replaceChildren(h('button', { class: 'round close', id: 'panel-close', 'aria-label': 'Cerrar la ficha', onclick: () => app.engine.select([]) }, icon('x')),
    ...(units.length ? unitPanel(units, scene) : buildingPanel(chosen[0], scene)));
  if (was && panel.animate) panel.classList.add('enter');
  refreshPanel();
}

function unitPanel(units, scene) {
  const mine = units[0].side === 0 && scene.name !== 'visit';
  const groups = new Map();
  for (const unit of units) groups.set(unit.id, [...(groups.get(unit.id) || []), unit]);
  const [first] = units;
  const life = h('i');
  const text = h('small', {});
  live = () => {
    const alive = units.filter(unit => !unit.dead);
    const hp = alive.reduce((sum, unit) => sum + unit.hp, 0);
    const max = units.reduce((sum, unit) => sum + unit.maxHp, 0);
    life.style.transform = `scaleX(${hp / max})`;
    text.textContent = units.length === 1 ? `${Math.ceil(first.hp)} / ${first.maxHp} de vida` : `${alive.length} ${alive.length === 1 ? 'unidad' : 'unidades'}`;
  };
  const actions = [];
  if (mine) {
    const workers = units.filter(isWorker);
    if (workers.length && scene.name === 'home') actions.push(action('Talar', 'axe', () => scene.chop(workers), { main: true }));
    if (scene.name === 'battle' && units.some(canFight)) actions.push(action('Atacar', 'swords', () => scene.autoAttack(units), { main: true }));
    actions.push(action('Detener', 'circle-stop', () => units.forEach(unit => scene.simulation.stop(unit))));
    if (units.length === 1 && scene.name === 'home') {
      actions.push(action('Despedir', 'log-out', () => confirm(`Despedir a ${first.item.name}`, 'La unidad se marchará para siempre.', 'Despedir', () => scene.sell(first), { danger: true }), { danger: true }));
    }
  }
  return [
    h('div', { class: 'who' }, groups.size === 1 ? thumb(first.item) : null, h('div', {}, h('strong', {}, groups.size === 1 ? first.item.name : 'Tu ejército'), text, h('div', { class: 'meter life' }, life))),
    groups.size === 1 ? h('div', { class: 'facts' }, fact('swords', `Ataque ${first.item.attack}`), first.item.defense ? fact('shield', `Defensa ${first.item.defense}`) : null, fact('target', `Alcance ${first.item.attack_range}`))
      : h('div', { class: 'groups' }, [...groups.values()].slice(0, 7).map(list => h('button', { title: `Elegir solo: ${list[0].item.name}`, onclick: () => app.engine.select(list) }, thumb(list[0].item, 48), h('b', {}, `${list.length}`)))),
    actions.length ? h('div', { class: 'acts' }, actions) : null].filter(Boolean);
}

function buildingPanel(entity, scene) {
  const { item } = entity;
  const { config } = eco.state;
  const facts = h('div', { class: 'facts' });
  const note = h('small', {});
  const fill = h('i');
  const meter = h('div', { class: 'meter', hidden: true }, fill);
  const queue = h('div', { class: 'queue' });
  const acts = h('div', { class: 'acts' });
  const parts = [h('div', { class: 'who' }, thumb(item), h('div', {}, h('strong', {}, item.name), note, meter)), facts, queue, acts];
  const key = scene.key;

  if (scene.name !== 'home' || entity.side !== 0) {
    if (item.attack) facts.append(fact('swords', `Ataque ${item.attack}`), fact('target', `Alcance ${item.attack_range}`));
    meter.hidden = false;
    meter.classList.add('life');
    live = () => {
      note.textContent = `${number(Math.max(0, Math.ceil(entity.hp)))} / ${number(entity.maxHp)} de vida`;
      fill.style.transform = `scaleX(${Math.max(0, entity.hp / entity.maxHp)})`;
    };
    return parts;
  }
  if (eco.isNode(entity)) {
    const [label, name] = { w: ['Talar', 'axe'], s: ['Picar piedra', 'pickaxe'], g: ['Picar oro', 'pickaxe'] }[item.collect_type];
    note.textContent = `Un aldeano saca ${item.collect || config.treeWood} de ${RESOURCE[item.collect_type].name}`;
    acts.append(action(label, name, () => scene.sendWorker(entity, 'harvest'), { main: true }));
    if (config.trees.includes(entity.id)) acts.append(action('Quitar', 'trash-2', () => scene.sell(entity), { danger: true }));
    return parts;
  }
  if (eco.isRegrowing(entity)) {
    live = () => { note.textContent = `Vuelve a crecer en ${clock(item.activation - (eco.now() - entity.row[4]))}`; };
    return parts;
  }

  const menu = menuOf(entity);
  if (menu) acts.append(action(menu[0], menu[1], menu[2], { id: 'menu', main: true }));
  const unit = app.catalog.get(item.trains);
  if (unit?.type === 'u') acts.append(action(`Entrenar ${unit.name}`, 'users', () => scene.train(entity, unit), { id: 'train', main: true, cost: eco.unitCost(scene.world, unit) }));
  if (eco.produces(entity)) {
    acts.append(action('Recoger', 'hand', () => { if (eco.ready(entity)) scene.collect(entity); else toast('Todavía no está listo.'); }, { id: 'collect', main: !unit }));
  }
  if (item.unit_capacity) {
    acts.append(action('Enviar aldeano', 'user-plus', () => {
      if (entity.row[6].length >= item.unit_capacity) toast('El edificio está lleno.', 'error'); else scene.sendWorker(entity, 'enter');
    }, { id: 'enter' }));
    if (entity.row[6].length) acts.append(action('Sacar', 'door-open', () => scene.act('pop_unit', scene.alive(entity, () => key(entity))), { id: 'pop' }));
  }
  if (item.subcat_functional === 132) acts.append(action('Comerciar', 'scale', () => scene.market(), { id: 'trade', main: true }));
  const next = app.catalog.get(item.upgrades_to);
  if (next) acts.append(action('Mejorar', 'chevrons-up', () => scene.upgrade(entity, next), { id: 'upgrade', cost: [[next.cost_type, next.cost]], title: `Mejorar a ${next.name}` }));
  acts.append(action('Mover', 'move', () => app.shop.start(item, 'move', entity), { id: 'move' }));
  if (item.max_frame > 1) acts.append(action('Girar', 'rotate-cw', () => scene.act('orient', scene.alive(entity, () => key(entity))), { id: 'orient' }));
  if (!config.townHalls.includes(entity.id)) {
    acts.append(action('Almacén', 'archive', () => scene.store(entity), { id: 'store' }));
    const refund = item.cost_type === 'c' ? 0 : Math.floor(item.cost * config.sellRatio);
    acts.append(action('Vender', 'trash-2', () => confirm(`Vender ${item.name}`, refund ? `Recibirás ${number(refund)} de ${RESOURCE[item.cost_type].name}.` : 'No recibirás nada a cambio.',
      'Vender', () => scene.sell(entity), { danger: true }), { id: 'sell', danger: true }));
  }

  if (item.population) facts.append(fact('house', `+${item.population} población`));
  if (item.attack) facts.append(fact('swords', `Ataque ${item.attack}`), fact('target', `Alcance ${item.attack_range}`));
  const guests = item.unit_capacity ? fact('users', '') : null;
  if (guests) facts.append(guests);
  let queued = '';
  live = () => {
    if (guests) guests.lastChild.textContent = `${entity.row[6].length} de ${item.unit_capacity} dentro`;
    const line = entity.row[7].queue || [];
    if (eco.produces(entity)) {
      const ratio = eco.progress(entity);
      const amount = `${number(eco.yieldOf(entity))} de ${RESOURCE[item.collect_type].name}`;
      note.textContent = ratio === null ? 'Necesita un aldeano para producir' : ratio === 1 ? `Listo: ${amount}` : `${amount} en ${clock(eco.timeLeft(entity))}`;
      meter.hidden = ratio === null;
      fill.style.transform = `scaleX(${ratio || 0})`;
    } else if (line.length) {
      const total = app.catalog.get(line[0][0])?.training_time || 5;
      note.textContent = `Entrenando: ${clock(line[0][1] - eco.now())}`;
      meter.hidden = false;
      fill.style.transform = `scaleX(${Math.max(0, Math.min(1, 1 - (line[0][1] - eco.now()) / total))})`;
    } else {
      note.textContent = unit?.type === 'u' ? 'Nadie en la cola' : menu ? 'Pulsa el botón azul para abrir su menú' : '';
      meter.hidden = true;
    }
    const signature = line.map(([id, at]) => `${id}:${at}`).join();
    if (signature === queued) return;
    queued = signature;
    queue.replaceChildren(...line.slice(0, 6).map(([id]) => thumb(app.catalog.get(id), 36)), line.length > 6 ? h('b', {}, `+${line.length - 6}`) : '');
  };
  return parts;
}

