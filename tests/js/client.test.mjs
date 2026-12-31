// Pruebas unitarias del cliente sin navegador: node --test tests/js/*.test.mjs
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { clock, number, short } from '../../static/js/core/format.js';
import { Camera } from '../../static/js/engine/camera.js';
import { Particles } from '../../static/js/engine/particles.js';
import { dayCycle, isChristmas, weatherAt } from '../../static/js/engine/sky.js';
import { inflateSync } from 'node:zlib';
import { png } from '../../static/js/core/png.js';
import { tr, useWords } from '../../static/js/core/i18n.js';
import { WORDS } from '../../static/js/core/english.js';
import { toTile, toWorld, World } from '../../static/js/engine/world.js';
import { Battle, comrades, Simulation } from '../../static/js/game/combat.js';
import * as eco from '../../static/js/game/economy.js';

const base = { life: 100, attack: 0, attack_range: 0, defense: 0, velocity: 20, groups: [], width: 1, height: 1, collect: 0, collect_type: 'g', activation: 0, unit_capacity: 0, race: 'h', category_id: 1 };
const catalog = new Map([
  { id: 26, type: 'b', width: 5, height: 5, subcat_functional: 141 },
  { id: 10, type: 'b', width: 3, height: 3, subcat_functional: 122, collect: 15, collect_type: 'f', activation: 30, unit_capacity: 1 },
  { id: 40, type: 'b', width: 2, height: 2, subcat_functional: 221 },
  { id: 19, type: 'b', category_id: 4, collect_type: 'w' },
  { id: 500, type: 'u', subcat_functional: 71, attack: 1, attack_range: 1 },
  { id: 509, type: 'u', subcat_functional: 78, attack: 20, attack_range: 1, attack_interval: 30, cost: 100, cost_type: 'g', population: 1 },
  { id: 516, type: 'u', subcat_functional: 79, attack: 12, attack_range: 6, attack_interval: 30 },
  { id: 900, type: 'u', subcat_functional: 78, attack: 5, attack_range: 1, life: 60, race: 't' },
].map(item => [item.id, { ...base, ...item }]));
const world = (items, extra = {}) => new World({ items, columns: 5, expansions: [13], catalog, sideOf: row => (row[0] === 900 ? 1 : 0), ...extra });
const row = (id, x, y) => [id, x, y, 0, 0, 0, [], {}];
const run = (simulation, seconds) => { for (let time = 0; time < seconds; time += 0.05) simulation.update(0.05, simulation.now + 0.05); };

describe('formato', () => {
  it('cifras y tiempos', () => {
    assert.equal(number(1234567.9), '1.234.567');
    assert.equal(short(950), '950');
    assert.equal(short(1250000), '1,3 M');
    assert.deepEqual([5, 65, 3700, -3].map(clock), ['5 s', '1 min 5 s', '1 h 1 min', '0 s']);
  });
});

describe('mapa isométrico', () => {
  it('pantalla y casilla son inversas', () => {
    for (const [x, y] of [[1, 1], [48, 57], [99, 3]]) {
      const point = toWorld(x, y);
      assert.deepEqual(toTile(point.x, point.y - 14), { x, y });
    }
  });
  it('solo deja construir en terreno propio y libre', () => {
    const map = world([row(26, 50, 50)]);
    const house = catalog.get(40);
    assert.equal(map.canPlace(house, 50, 50), false, 'ocupado');
    assert.equal(map.canPlace(house, 53, 53), true);
    assert.equal(map.canPlace(house, 40, 50), false, 'asoma fuera de la parcela');
    assert.equal(map.canPlace(catalog.get(26), 51, 51, map.entities[0]), true, 'un edificio no se estorba a sí mismo al moverse');
  });
  it('las rutas rodean los obstáculos y no cortan esquinas', () => {
    const map = world([row(40, 50, 50), row(40, 50, 52), row(40, 50, 48)]);
    const route = map.path({ x: 47, y: 50 }, { x: 53, y: 50 });
    assert.deepEqual(route.at(-1), { x: 53, y: 50 });
    let from = { x: 47, y: 50 };
    for (const step of route) {
      assert.equal(map.solid[step.y * map.size + step.x], 0);
      if (step.x !== from.x && step.y !== from.y) assert.equal(map.solid[from.y * map.size + step.x] + map.solid[step.y * map.size + from.x], 0);
      from = step;
    }
  });
  it('un destino inaccesible lleva lo más cerca posible', () => {
    const map = world([row(26, 50, 50)]);
    const last = map.path({ x: 42, y: 48 }, { x: 48, y: 48 }).at(-1);
    assert.equal(map.solid[last.y * map.size + last.x], 0);
    assert.ok(Math.hypot(last.x - 48, last.y - 48) <= 3.2);
  });
});

describe('cámara', () => {
  const camera = () => Object.assign(new Camera(), { width: 1000, height: 600 });
  it('el zoom deja quieto el punto bajo el ratón', () => {
    const view = camera();
    view.center(50, 50);
    const before = view.toWorld(200, 150);
    view.zoomBy(1.5, 200, 150);
    for (let index = 0; index < 60; index += 1) view.update(1 / 60);
    const after = view.toWorld(200, 150);
    assert.ok(Math.hypot(after.x - before.x, after.y - before.y) < 0.01);
    assert.ok(Math.abs(view.zoom - 1.2) < 0.01);
  });
  it('vuela, llega y nunca sale del mapa', () => {
    const view = camera();
    view.fly(50, 50, 1);
    for (let index = 0; index < 60; index += 1) view.update(1 / 60);
    assert.deepEqual([view.x, Math.round(view.y), view.zoom, view.flight], [0, 2673, 1, null]);
    view.pan(1e6, 1e6);
    assert.deepEqual([view.x, view.y], [5400, 5400]);
  });
  it('la inercia se detiene sola', () => {
    const view = camera();
    view.center(50, 50);
    view.speed = { x: 900, y: 0 };
    for (let index = 0; index < 120; index += 1) view.update(1 / 60);
    assert.equal(view.speed, null);
  });
});

describe('economía', () => {
  const start = () => Object.assign(eco.state, { offset: 0, resources: { coins: 100, wood: 50, stone: 0, food: 250, cash: 0, level: 2, xp: 40, population: 5, populationMax: 8 },
    config: { trees: [19], stones: [], golds: [], levels: [[0, 'Aldea'], [30, 'Villa'], [70, 'Ciudad']] } });
  it('sabe lo que falta y lo que cuesta entrenar', () => {
    start();
    const cost = eco.unitCost(world([]), catalog.get(509));
    assert.deepEqual(cost, [['g', 100], ['f', 200]]);
    assert.equal(eco.affordable(cost), true);
    assert.equal(eco.missing([['w', 80]]), 'Te faltan 30 de madera.');
    assert.deepEqual(eco.levelProgress(), [10, 40, 'Villa']);
    assert.equal(eco.freePopulation(), 3);
  });
  it('una granja solo produce con un aldeano dentro', () => {
    start();
    const [farm] = world([row(10, 50, 50)]).entities;
    assert.equal(eco.progress(farm), null);
    farm.row[6].push(500);
    farm.row[4] = eco.now() - 15;
    assert.ok(Math.abs(eco.progress(farm) - 0.5) < 0.01);
    farm.row[4] = eco.now() - 90;
    assert.equal(eco.ready(farm), true);
  });
});

describe('unidades y combate', () => {
  it('varias unidades reciben casillas distintas', () => {
    const map = world([row(509, 45, 45), row(509, 46, 45), row(509, 47, 45)]);
    const simulation = new Simulation(map);
    simulation.move(map.entities, 52, 52);
    run(simulation, 8);
    assert.equal(new Set(map.entities.map(unit => `${unit.x},${unit.y}`)).size, 3);
    for (const unit of map.entities) assert.ok(Math.hypot(unit.x - 52, unit.y - 52) < 2);
  });
  it('la velocidad es la original: píxeles por fotograma sobre el eje dominante', () => {
    // De (45,45) a (53,45): 432 px en horizontal; a 6 px por fotograma y 30 fps son 2,4 s.
    const slow = { ...catalog.get(509), velocity: 6 };
    const map = world([row(509, 45, 45)], { catalog: new Map([[509, slow]]) });
    const [unit] = map.entities;
    const simulation = new Simulation(map);
    simulation.move([unit], 53, 45);
    run(simulation, 1.2);
    assert.ok(Math.abs(unit.x - 49) < 0.35, `a mitad de camino: ${unit.x}`);
    run(simulation, 1.4);
    assert.deepEqual([unit.x, unit.y, unit.path], [53, 45, null]);
  });
  it('el aldeano va más rápido con un ayuntamiento mejor', () => {
    const walk = pace => {
      const map = world([row(500, 45, 45)]);
      const simulation = new Simulation(map, { workerSpeed: () => pace });
      simulation.move(map.entities, 55, 45);
      run(simulation, 1);
      return map.entities[0].x - 45;
    };
    assert.ok(Math.abs(walk(6) / walk(3) - 2) < 0.15);
  });
  it('lo que vuela cruza por encima de los edificios en línea recta', () => {
    const map = world([row(26, 52, 52), row(509, 46, 50)], { catalog: new Map([[26, catalog.get(26)], [509, { ...catalog.get(509), flying: 1, velocity: 6 }]]) });
    const unit = map.entities.find(entity => entity.unit);
    const simulation = new Simulation(map);
    simulation.move([unit], 56, 50);
    assert.equal(unit.path.length, 1);
    run(simulation, 1);
    assert.equal(unit.y, 50);
    run(simulation, 4);
    assert.deepEqual([unit.x, unit.y], [56, 50]);
  });
  it('el grupo forma un cuadro que crece desde la casilla pulsada', () => {
    const map = world([1, 2, 3, 4].map(n => row(509, 44 + n, 44)));
    const cells = new Simulation(map).formation(map.entities, 50, 50);
    assert.deepEqual(cells.map(cell => [cell.x, cell.y]), [[50, 50], [51, 50], [51, 51], [50, 51]]);
  });
  it('el doble clic elige a los compañeros del mismo oficio que están cerca', () => {
    const crowd = Array.from({ length: 25 }, (_, n) => row(509, 45 + (n % 5), 45 + Math.floor(n / 5)));
    const map = world([...crowd, row(516, 46, 50), row(500, 47, 50), row(900, 48, 50), row(509, 59, 59)]);
    const near = comrades(map.entities[0], map.entities);
    assert.equal(near[0], map.entities[0]);
    assert.equal(near.length, 20, 'como máximo 20');
    assert.ok(near.every(unit => unit.id === 509 && unit.x < 55));
  });
  it('un soldado derrota a un enemigo débil y avisa una sola vez', () => {
    const map = world([row(509, 45, 45), row(900, 50, 50)]);
    const killed = [];
    const simulation = new Simulation(map, { killed: entity => killed.push(entity.id) });
    simulation.attack([map.entities[0]], map.entities[1]);
    run(simulation, 20);
    assert.deepEqual(killed, [900]);
    assert.equal(map.entities.length, 1, 'el caído desaparece del mapa');
  });
  it('en casa una unidad caída se levanta con media vida', () => {
    const map = world([row(509, 45, 45)]);
    const [unit] = map.entities;
    const simulation = new Simulation(map, { killed: entity => simulation.knockOut(entity) });
    simulation.kill(unit);
    run(simulation, 5);
    assert.equal(unit.dead, true);
    run(simulation, 9);
    assert.deepEqual([unit.dead, map.entities.length], [false, 1]);
    assert.ok(unit.hp >= unit.maxHp * 0.5);
  });
  it('talar da golpes visibles y pide la cosecha una sola vez', () => {
    const map = world([row(500, 45, 45), row(19, 48, 45)]);
    let harvests = 0;
    let chops = 0;
    const simulation = new Simulation(map, { harvest: () => { harvests += 1; }, chop: () => { chops += 1; } });
    simulation.work(map.entities[0], map.entities[1], 'harvest');
    run(simulation, 9);
    assert.equal(harvests, 1);
    assert.ok(chops >= 4);
  });
  it('la batalla termina con el recuento que valida el servidor', () => {
    const battle = new Battle({ token: 't', items: [row(900, 52, 52), row(19, 40, 40)], enemies: [[900, 52, 52]], columns: 5, tiles: Array(25).fill(7), terrain: 1001,
      spawn: [46, 46], units: [[509, 1, 1], [516, 2, 2]] }, catalog, World);
    let won = null;
    battle.onEnd = value => { won = value; };
    battle.simulation.attack(battle.squad, battle.enemies[0]);
    run(battle.simulation, 25);
    assert.equal(won, true);
    assert.deepEqual(battle.result(), { token: 't', kills: { 900: 1 }, lost: [] });
  });
});

describe('partículas', () => {
  const g = new Proxy({}, { get: () => () => {}, set: () => true });
  it('reutilizan siempre los mismos objetos y se apagan', () => {
    const particles = new Particles();
    const { length } = particles.pool;
    for (let index = 0; index < 50; index += 1) particles.burst('party', 0, 0, 40);
    assert.equal(particles.pool.length, length);
    for (let index = 0; index < 60; index += 1) particles.draw(g, 0.1);
    assert.equal(particles.live, 0);
    particles.enabled = false;
    particles.burst('gold', 0, 0, 10);
    particles.draw(g, 0.01);
    assert.equal(particles.live, 0);
  });
});

describe('módulos', () => {
  it('todos los imports existen y cada nombre importado se exporta', () => {
    const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../static/js');
    const files = readdirSync(root, { recursive: true }).filter(name => name.endsWith('.js')).map(name => join(root, name));
    assert.ok(files.length > 20);
    for (const file of files) {
      for (const [, names, target] of readFileSync(file, 'utf8').matchAll(/import \{([^}]+)\} from '(\.[^']+)'/g)) {
        const source = readFileSync(resolve(dirname(file), target), 'utf8');
        for (const name of names.split(',').map(text => text.trim().split(' as ')[0]).filter(Boolean)) {
          assert.match(source, new RegExp(`export (async )?(const|let|function|class) ${name.replace('$', '\\$')}(?![\\w$])`), `${file}: ${name}`);
          const body = readFileSync(file, 'utf8').replace(/import [^;]+;/g, '');
          const local = names.split(',').map(text => text.trim()).find(text => text.startsWith(name))?.split(' as ').at(-1);
          assert.ok(new RegExp(`(?<![\\w$])${local.replace('$', '\\$')}(?![\\w$])`).test(body), `${file}: ${local} se importa y no se usa`);
        }
      }
    }
  });
});

describe('cielo', () => {
  it('el día pasa a la noche sin saltos y vuelve a empezar', () => {
    let last = dayCycle(0).night;
    let darkest = 0;
    for (let time = 0; time <= 16 * 60000; time += 500) {
      const { night, warm } = dayCycle(time);
      assert.ok(Math.abs(night - last) < 0.02 && night >= 0 && night <= 1 && warm >= -1e-9 && warm <= 1);
      last = night;
      darkest = Math.max(darkest, night);
    }
    assert.equal(darkest, 1);
    assert.equal(dayCycle(16 * 60000).night, 0);
  });
  it('el clima varía y es igual para todos a la misma hora', () => {
    const start = Date.UTC(2026, 11, 31);
    const spells = Array.from({ length: 200 }, (_, index) => weatherAt(start + index * 300000));
    assert.deepEqual(new Set(spells), new Set(['clear', 'clouds', 'rain']));
    assert.equal(weatherAt(start + 1000), spells[0]);
  });
  it('la nieve llega en diciembre y se va tras Reyes', () => {
    assert.deepEqual([[11, 1], [0, 6], [0, 7], [6, 1]].map(([month, day]) => isChristmas(new Date(2026, month, day))), [true, true, false, false]);
  });
});

describe('inglés', () => {
  it('cada traducción usa los mismos huecos que su original', () => {
    for (const [from, to] of Object.entries(WORDS)) {
      const holes = from.split('{}').length - 1;
      assert.deepEqual([...new Set(to.match(/\{\d\}/g) || [])].sort(), Array.from({ length: holes }, (_, index) => `{${index}}`), from);
    }
  });
  it('en español no se toca nada', () => {
    useWords(WORDS);
    assert.equal(tr('Construir'), 'Construir');
  });
});

describe('imágenes', () => {
  it('el PNG escrito a mano conserva los puntos', async () => {
    const data = Uint8ClampedArray.from([10, 20, 30, 255, 250, 5, 0, 255, 1, 2, 3, 255, 200, 100, 50, 255]);
    const bytes = Buffer.from(await (await png({ width: 2, height: 2, data })).arrayBuffer());
    assert.deepEqual([...bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [2, 2]);
    const rows = inflateSync(bytes.subarray(41, 41 + bytes.readUInt32BE(33)));
    assert.deepEqual([...rows], [1, 10, 20, 30, 240, 241, 226, 1, 1, 2, 3, 199, 98, 47]);
  });
});
