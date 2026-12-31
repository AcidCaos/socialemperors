// Adjuntar imágenes: elegir, arrastrar, pegar o capturar el juego. Se encogen antes de enviarlas.
import { app } from '../core/app.js';
import { h, icon, toast } from './dom.js';

const MAX = 3;
const LIMIT = 850000;
const LONGEST = 1600;
const TYPES = ['image/png', 'image/jpeg', 'image/webp'];

// Algún Safari no sabe crear JPEG y responde vacío: entonces se intenta por otra vía y, si no, en PNG.
async function encode(canvas) {
  for (const type of ['image/jpeg', 'image/png']) {
    const blob = await new Promise(resolve => { canvas.toBlob(resolve, type, 0.86); });
    if (blob?.size) return blob;
    const [head, data] = canvas.toDataURL(type, 0.86).split(',');
    if (data) return new Blob([Uint8Array.from(atob(data), letter => letter.charCodeAt(0))], { type: head.slice(5).split(';')[0] });
  }
  throw new Error('Tu navegador no ha podido preparar la imagen.');
}

async function shrink(source, width, height) {
  for (let longest = LONGEST; longest >= 500; longest *= 0.75) {
    const scale = Math.min(1, longest / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const g = canvas.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.drawImage(source, 0, 0, canvas.width, canvas.height);
    const blob = await encode(canvas);
    if (blob.size <= LIMIT) return blob;
  }
  throw new Error('La imagen pesa demasiado.');
}

async function read(file) {
  const url = URL.createObjectURL(file);
  const image = new Image(); // Respeta el giro de las fotos del móvil en todos los navegadores.
  image.src = url;
  try {
    await image.decode().catch(() => { throw new Error('Ese archivo no es una imagen JPG, PNG o WebP.'); });
    return await shrink(image, image.naturalWidth, image.naturalHeight);
  } finally { URL.revokeObjectURL(url); }
}

export function attachments() {
  const images = [];
  const list = h('div', { class: 'shots' });
  const input = h('input', { type: 'file', accept: TYPES.join(), multiple: true, id: 'attach-files', class: 'offscreen', tabIndex: -1, 'aria-label': 'Elegir imágenes',
    onchange: async () => { await add([...input.files]); input.value = ''; } });
  const pick = h('button', { type: 'button', class: 'drop', id: 'attach-pick', onclick: () => input.click() }, icon('image-plus'),
    h('span', {}, h('strong', {}, 'Adjuntar imágenes'), h('small', {}, 'Elige, arrastra o pega hasta 3')));
  const capture = h('button', { type: 'button', class: 'drop', id: 'attach-capture', onclick: async () => {
    const { canvas } = app.engine;
    await keep(shrink(canvas, canvas.width, canvas.height));
  } }, icon('camera'), h('span', {}, h('strong', {}, 'Capturar el juego'), h('small', {}, 'Una foto del mapa')));

  function draw() {
    list.replaceChildren(...images.map((entry, index) => h('figure', {}, h('img', { src: entry.url, alt: `Imagen ${index + 1}` }),
      h('button', { type: 'button', class: 'round', 'aria-label': 'Quitar imagen', onclick: () => { URL.revokeObjectURL(entry.url); images.splice(images.indexOf(entry), 1); draw(); } }, icon('x')))));
    pick.disabled = images.length >= MAX;
    capture.disabled = images.length >= MAX;
  }
  async function keep(task) {
    try {
      const blob = await task;
      if (images.length >= MAX) { toast('Puedes adjuntar 3 imágenes como máximo.', 'error'); return; }
      images.push({ blob, url: URL.createObjectURL(blob) });
      draw();
    } catch (error) { toast(error.message, 'error'); }
  }
  async function add(files) { for (const file of files) await keep(read(file)); }

  const node = h('div', { class: 'attach' }, h('div', { class: 'drops' }, pick, capture), input, list);
  // Se escucha en todo el formulario: se puede pegar mientras se escribe.
  const listen = form => {
    const files = data => [...(data?.files || [])];
    form.addEventListener('paste', event => { if (files(event.clipboardData).length) { event.preventDefault(); add(files(event.clipboardData)); } });
    form.addEventListener('dragover', event => { event.preventDefault(); node.classList.add('over'); });
    form.addEventListener('dragleave', () => node.classList.remove('over'));
    form.addEventListener('drop', event => { event.preventDefault(); node.classList.remove('over'); add(files(event.dataTransfer)); });
  };
  return { node, listen, blobs: () => images.map(entry => entry.blob), clear: () => images.forEach(entry => URL.revokeObjectURL(entry.url)) };
}
