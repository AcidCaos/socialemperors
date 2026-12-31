// Música original y efectos suaves sintetizados: no descargan nada.
import { asset } from '../net/site.js';
import { account, onChange } from './settings.js';

const music = new Audio();
music.loop = true;
music.preload = 'none';
let track = null;
let context = null;
let output = null;
let last = 0;

// [notas en Hz, duración, volumen, forma]
const SOUNDS = {
  tap: [[520], 0.05, 0.05, 'sine'],
  open: [[392, 587], 0.09, 0.05, 'sine'],
  hit: [[150], 0.07, 0.05, 'triangle'],
  shot: [[480], 0.08, 0.035, 'triangle'],
  collect: [[784, 1175], 0.1, 0.08, 'sine'],
  build: [[196, 294], 0.12, 0.11, 'triangle'],
  level: [[523, 659, 784, 1047], 0.13, 0.1, 'sine'],
  win: [[523, 784, 659, 1047], 0.16, 0.1, 'sine'],
  lose: [[330, 262, 196], 0.2, 0.09, 'sine'],
  error: [[196, 165], 0.09, 0.07, 'triangle'],
};

export function playMusic(name = track) {
  track = name;
  if (!track) return;
  music.volume = account.volume / 100 * 0.5;
  if (!account.music || document.hidden) { music.pause(); return; }
  const url = asset(`/assets/music/${encodeURIComponent(track)}.mp3`);
  if (!music.src.endsWith(url)) music.src = url;
  music.play().catch(() => {}); // Los navegadores esperan al primer toque del jugador.
}
export function stopMusic() { track = null; music.pause(); }

export function sound(name) {
  if (!account.effects || document.hidden || context?.state !== 'running') return;
  const time = performance.now();
  if ((name === 'hit' || name === 'shot') && time - last < 110) return;
  last = time;
  const [notes, length, gain, type] = SOUNDS[name];
  notes.forEach((frequency, index) => {
    const at = context.currentTime + index * length * 0.75;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = type;
    oscillator.frequency.value = frequency;
    envelope.gain.setValueAtTime(0.0001, at);
    envelope.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain * account.volume / 100), at + 0.012);
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + length * 1.8);
    oscillator.connect(envelope).connect(output);
    oscillator.start(at);
    oscillator.stop(at + length * 1.9);
  });
}

// El audio solo puede empezar dentro de un gesto; Safari exige crearlo ahí.
function unlock() {
  const Context = window.AudioContext || window.webkitAudioContext;
  if (!context && Context) {
    context = new Context();
    output = context.createBiquadFilter();
    output.type = 'lowpass';
    output.frequency.value = 3200;
    output.connect(context.destination);
  }
  if (context?.state === 'suspended') context.resume().catch(() => {});
  if (account.music && track && music.paused) playMusic();
}
for (const type of ['pointerup', 'keydown']) window.addEventListener(type, unlock, { passive: true });
document.addEventListener('visibilitychange', () => { if (document.hidden) music.pause(); else playMusic(); });
onChange(() => playMusic());
