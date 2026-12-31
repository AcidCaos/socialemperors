// Cielo: ciclo de día y noche, lluvia, nubes y nieve. Todo sale de la hora, así que
// dos jugadores ven lo mismo a la vez y no hay estado que guardar. Sin DOM hasta dibujar.

const MINUTE = 60000;
const CYCLE = 16; // Minutos: 10 de día, 1 de atardecer, 4 de noche y 1 de amanecer.
const SPELL = 5; // Lo que dura cada rato de clima.

// night: 0 día … 1 noche; warm: luz anaranjada al atardecer y al amanecer.
export function dayCycle(time) {
  const minute = time / MINUTE % CYCLE;
  if (minute < 10) return { night: 0, warm: 0 };
  if (minute < 11) return { night: minute - 10, warm: Math.sin((minute - 10) * Math.PI) };
  if (minute < 15) return { night: 1, warm: 0 };
  return { night: 16 - minute, warm: Math.sin((16 - minute) * Math.PI) };
}

const chance = seed => { const value = Math.sin(seed * 127.1) * 43758.5453; return value - Math.floor(value); };
export function weatherAt(time) {
  const roll = chance(Math.floor(time / MINUTE / SPELL) % 100000);
  return roll < 0.45 ? 'clear' : roll < 0.72 ? 'clouds' : 'rain';
}
export const isChristmas = date => date.getMonth() === 11 || (date.getMonth() === 0 && date.getDate() <= 6);

const around = (value, size) => ((value % size) + size) % size;

function makeCloud() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const g = canvas.getContext('2d');
  for (const [x, y, r] of [[80, 70, 58], [128, 56, 54], [178, 70, 56], [128, 80, 46]]) {
    const shade = g.createRadialGradient(x, y, 0, x, y, r);
    shade.addColorStop(0, 'rgba(14,26,48,.55)');
    shade.addColorStop(1, 'rgba(14,26,48,0)');
    g.fillStyle = shade;
    g.fillRect(0, 0, 256, 128);
  }
  return canvas;
}

export class Sky {
  constructor() {
    Object.assign(this, { weather: false, cycle: false, snow: false, still: false, density: 1, fixedNight: 0, warm: 0, clouds: 0, rain: 0, forced: null });
  }

  // Avanza hacia el tiempo que toca, sin cambios bruscos. Devuelve cuánta noche hay.
  update(seconds, time = Date.now()) {
    const spell = this.forced || (this.weather ? weatherAt(time) : 'clear');
    const near = Math.min(1, seconds * 0.7);
    this.clouds += ((spell === 'clear' ? 0 : 1) - this.clouds) * near;
    this.rain += ((spell === 'rain' ? 1 : 0) - this.rain) * near;
    const { night, warm } = this.cycle ? dayCycle(time) : { night: this.fixedNight, warm: 0 };
    this.warm = warm;
    return night;
  }

  // Sombras de nubes que cruzan el mapa; se dibujan en coordenadas del mundo.
  drawClouds(g, view, now) {
    if (this.clouds < 0.02) return;
    this.cloud ??= makeCloud();
    const width = 1500;
    const spanX = 3600;
    const spanY = 2200;
    g.globalAlpha = 0.42 * this.clouds;
    const drift = this.still ? 0 : now * 34;
    for (let column = Math.floor((view.left - width - drift) / spanX); column * spanX + drift < view.right; column += 1) {
      for (let row = Math.floor((view.top - 900) / spanY); row * spanY < view.bottom; row += 1) {
        const seed = column * 31 + row * 17;
        g.drawImage(this.cloud, column * spanX + drift + chance(seed) * 1500, row * spanY + chance(seed + 5) * 1100, width * (0.7 + chance(seed + 9) * 0.6), 760);
      }
    }
    g.globalAlpha = 1;
  }

  // Lluvia y nieve, en píxeles de pantalla. Un solo trazo por capa.
  drawFalling(g, width, height, quality, camera, now, snowy) {
    const area = Math.min(1.6, width * height / 1e6) * this.density;
    if (this.rain > 0.02) {
      g.globalAlpha = 0.16 * this.rain;
      g.fillStyle = '#33507a';
      g.fillRect(0, 0, width * quality, height * quality);
    }
    if (this.still) { g.globalAlpha = 1; return; }
    const at = (index, speed, sway, depth) => [
      around(chance(index) * width + sway - camera.x * camera.zoom * depth, width + 40) - 20,
      around(chance(index + 0.5) * height + now * speed - camera.y * camera.zoom * depth, height + 40) - 20];
    if (snowy) {
      g.fillStyle = '#ffffff';
      for (const [layer, size, speed] of [[1, 1.5, 38], [2, 2.4, 62], [3, 3.5, 88]]) {
        g.globalAlpha = 0.45 + layer * 0.14;
        g.beginPath();
        const amount = Math.round((60 - layer * 12) * area * (1 + this.rain * 1.6));
        for (let index = 0; index < amount; index += 1) {
          const [x, y] = at(index * 3.7 + layer * 100, speed * (0.8 + chance(index) * 0.4), Math.sin(now * 0.8 + index) * 14, 0.4 + layer * 0.2);
          g.moveTo((x + size) * quality, y * quality);
          g.arc(x * quality, y * quality, size * quality, 0, 6.283);
        }
        g.fill();
      }
    } else if (this.rain > 0.02) {
      g.globalAlpha = 0.5 * this.rain;
      g.strokeStyle = '#dcebff';
      g.lineWidth = 1.3 * quality;
      g.beginPath();
      const amount = Math.round(170 * area);
      for (let index = 0; index < amount; index += 1) {
        const long = 13 + chance(index) * 12;
        const [x, y] = at(index * 2.3, 820 + chance(index + 3) * 260, -now * 190, 0.8);
        g.moveTo(x * quality, y * quality);
        g.lineTo((x - long * 0.23) * quality, (y + long) * quality);
      }
      g.stroke();
    }
    g.globalAlpha = 1;
  }
}
