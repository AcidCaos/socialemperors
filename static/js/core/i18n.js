// Idioma. El juego está escrito en español; en inglés, un observador traduce cada texto
// justo antes de pintarse, así que el resto del código no necesita saberlo.
import { setLocale } from './format.js';

export let language = 'es';
let exact = {};
let patterns = [];
let memo = new Map();

export function useWords(words) {
  exact = {};
  patterns = [];
  memo = new Map();
  for (const [from, to] of Object.entries(words)) {
    if (!from.includes('{}')) { exact[from] = to; continue; }
    const parts = from.split('{}').map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    patterns.push([new RegExp(`^${parts.join('(.+?)')}$`, 's'), to, from.length]);
  }
  patterns.sort((a, b) => b[2] - a[2]); // La frase más larga es la más concreta.
}

function find(text) {
  if (Object.hasOwn(exact, text)) return exact[text];
  for (const [pattern, to] of patterns) {
    const match = text.match(pattern);
    // Lo que va dentro («20 de madera») también se traduce si se conoce.
    if (match) return to.replace(/\{(\d)\}/g, (_, index) => find(match[Number(index) + 1]));
  }
  return text;
}

export function tr(value) {
  if (language === 'es' || !/\p{L}{2}/u.test(value)) return value;
  let result = memo.get(value);
  if (result === undefined) {
    const text = value.trim();
    result = value.replace(text, () => find(text));
    if (memo.size > 3000) memo.clear();
    memo.set(value, result);
  }
  return result;
}

const ATTRIBUTES = ['title', 'aria-label', 'placeholder', 'data-name'];
// Los nombres de jugadores y los correos llevan data-raw.
const fixed = node => node?.closest('[data-raw]');

function words(node) {
  if (fixed(node.parentElement)) return;
  const next = tr(node.data);
  if (next !== node.data) node.data = next;
}
function attribute(node, name) {
  const value = node.getAttribute(name);
  const next = value && tr(value);
  if (value && next !== value) node.setAttribute(name, next);
}
function whole(root) {
  if (root.nodeType === Node.TEXT_NODE) { words(root); return; }
  if (root.nodeType !== Node.ELEMENT_NODE) return;
  for (const node of [root, ...root.querySelectorAll('[title],[aria-label],[placeholder],[data-name]')]) for (const name of ATTRIBUTES) attribute(node, name);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) words(walker.currentNode);
}

export async function speak(wanted) {
  if (wanted !== 'en') return;
  useWords((await import('./english.js')).WORDS);
  language = 'en';
  setLocale('en');
  document.documentElement.lang = 'en';
  whole(document.body);
  new MutationObserver(changes => {
    for (const { type, target, addedNodes, attributeName } of changes) {
      if (type === 'childList') addedNodes.forEach(whole);
      else if (type === 'characterData') words(target);
      else attribute(target, attributeName);
    }
  }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRIBUTES });
}
