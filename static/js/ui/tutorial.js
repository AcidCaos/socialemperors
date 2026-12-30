// Tutorial breve: cinco pasos que se pueden saltar. Los objetivos enseñan el resto.
import { app } from '../core/app.js';
import { device, setDevice } from '../core/settings.js';
import { state } from '../game/economy.js';
import { $, h } from './dom.js';

const touch = window.matchMedia('(pointer: coarse)');
const townHall = () => app.engine.world?.entities.find(entity => state.config.townHalls.includes(entity.id));

const STEPS = [
  { title: 'Este es tu imperio', text: 'Construye, reúne recursos y entrena un ejército. Te enseño lo básico en cuatro pasos.', next: 'Empezar' },
  { title: 'Muévete por el mapa', text: () => (touch.matches ? 'Arrastra con un dedo y pellizca para acercarte.' : 'Arrastra con el ratón y usa la rueda para acercarte.'), when: 'moved' },
  { title: 'Tus recursos', text: 'Con oro, madera, piedra y comida se construye y se entrena. La última cifra es tu población.', target: () => $('resources').getBoundingClientRect() },
  { title: 'El ayuntamiento', text: 'Púlsalo para entrenar aldeanos. Ellos talan, pican y trabajan en las granjas.', when: 'town',
    enter: () => { const hall = townHall(); if (hall) app.engine.camera.fly(hall.x - 2, hall.y - 2); },
    target: () => {
      const hall = townHall();
      if (!hall) return null;
      const { x, y } = app.engine.toScreen(54 * (hall.x - hall.y), 27 * (hall.x + hall.y));
      const { zoom } = app.engine.camera;
      return { left: x - 200 * zoom, top: y - 400 * zoom, width: 400 * zoom, height: 420 * zoom };
    } },
  { title: 'Sigue los objetivos', text: 'Cada uno enseña algo nuevo y paga oro al cumplirlo. Para construir, usa el botón azul.', target: () => $('objective').getBoundingClientRect(), next: 'A jugar' },
];

let step = -1;
export const tutorialOn = () => step >= 0;

function render() {
  const coach = $('coach');
  const current = STEPS[step];
  coach.hidden = !current;
  if (!current) return;
  current.enter?.();
  $('coach-card').replaceChildren(
    h('strong', {}, current.title), h('p', {}, typeof current.text === 'function' ? current.text() : current.text),
    h('div', { class: 'coach-foot' }, h('span', { class: 'dots', 'aria-label': `Paso ${step + 1} de ${STEPS.length}` }, STEPS.map((_, index) => h('i', { class: index === step ? 'on' : '' }))),
      step < STEPS.length - 1 ? h('button', { class: 'btn quiet small', id: 'coach-skip', onclick: finish }, 'Saltar') : null,
      h('button', { class: 'btn small', id: 'coach-next', onclick: () => advance() }, current.next || 'Siguiente')));
  placeTutorial();
}

// El foco sigue a su objetivo aunque se mueva la cámara o cambie la ventana.
export function placeTutorial() {
  const current = STEPS[step];
  if (!current) return;
  const spot = $('coach-spot');
  const box = current.target?.();
  spot.hidden = !box?.width;
  if (!box?.width) return;
  const pad = 8;
  Object.assign(spot.style, { transform: `translate(${Math.round(box.left - pad)}px, ${Math.round(box.top - pad)}px)`, width: `${Math.round(box.width + pad * 2)}px`, height: `${Math.round(box.height + pad * 2)}px` });
}

export function advance(reason) {
  if (step < 0 || (reason && STEPS[step].when !== reason)) return;
  step += 1;
  if (step >= STEPS.length) finish(); else render();
}

function finish() {
  step = -1;
  $('coach').hidden = true;
  setDevice('tutorial', { ...device.tutorial, [app.session.username]: true });
}

export function startTutorial() { step = 0; render(); }
export function hideTutorial() { if (step >= 0) finish(); }
export function offerTutorial(objective) {
  if (!device.tutorial[app.session.username] && state.resources.level <= 2 && objective?.step === 1) startTutorial();
}
