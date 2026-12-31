// Partículas ligeras: un número fijo de objetos que se reutilizan, sin crear basura.
const LIMIT = 260;

// color(es), gravedad, vida, tamaño, forma
const KINDS = {
  dust: { colors: ['#d9cbb0', '#c9b896', '#eadfc8'], gravity: -30, life: 0.7, size: 13, speed: 70, soft: true },
  wood: { colors: ['#a8703a', '#c98d4f', '#7d4f24', '#6fae3c'], gravity: 620, life: 0.65, size: 6, speed: 190 },
  rock: { colors: ['#b9bec7', '#8d95a3', '#dfe3ea'], gravity: 680, life: 0.6, size: 6, speed: 190 },
  gold: { colors: ['#ffd34d', '#ffb21a', '#fff0b0'], gravity: 520, life: 0.8, size: 6, speed: 210 },
  spark: { colors: ['#ffffff', '#ffe9a3'], gravity: 260, life: 0.32, size: 4, speed: 230 },
  blood: { colors: ['#c3202b', '#9c1420', '#e23a3f'], gravity: 620, life: 0.5, size: 5, speed: 170 },
  shine: { colors: ['#ffffff', '#ffe27a', '#9fc4ff'], gravity: -50, life: 0.9, size: 5, speed: 90, star: true },
  party: { colors: ['#2f6bff', '#ffc531', '#ff5c5c', '#35c46b', '#ffffff'], gravity: 420, life: 1.7, size: 9, speed: 430 },
};

export class Particles {
  constructor() {
    this.pool = Array.from({ length: LIMIT }, () => ({ left: 0 }));
    this.next = 0;
    this.live = 0;
    this.enabled = true;
  }

  burst(kind, x, y, amount, spread = 10) {
    if (!this.enabled) return;
    const type = KINDS[kind];
    for (let index = 0; index < amount; index += 1) {
      const p = this.pool[this.next];
      this.next = (this.next + 1) % LIMIT;
      const angle = -Math.PI / 2 + (Math.random() - 0.5) * (type.soft || type.star ? Math.PI * 2 : 2.2);
      const speed = type.speed * (0.4 + Math.random() * 0.6);
      p.type = type;
      p.color = type.colors[index % type.colors.length];
      p.x = x + (Math.random() - 0.5) * spread * 2;
      p.y = y + (Math.random() - 0.5) * spread;
      p.vx = Math.cos(angle) * speed;
      p.vy = Math.sin(angle) * speed * (type.soft ? 0.5 : 1);
      p.life = type.life * (0.7 + Math.random() * 0.6);
      p.left = p.life;
      p.size = type.size * (0.6 + Math.random() * 0.8);
      p.spin = Math.random() * 6;
    }
  }

  clear() { for (const p of this.pool) p.left = 0; }

  draw(g, seconds) {
    this.live = 0;
    for (const p of this.pool) {
      if (p.left <= 0) continue;
      this.live += 1;
      p.left -= seconds;
      p.vy += p.type.gravity * seconds;
      p.x += p.vx * seconds;
      p.y += p.vy * seconds;
      const t = Math.max(0, p.left / p.life);
      g.fillStyle = p.color;
      if (p.type.soft) {
        g.globalAlpha = t * 0.55;
        g.beginPath();
        g.arc(p.x, p.y, p.size * (1.7 - t), 0, 6.283);
        g.fill();
      } else if (p.type.star) {
        g.globalAlpha = t;
        const r = p.size * (0.4 + t);
        g.beginPath();
        g.moveTo(p.x, p.y - r * 1.6);
        g.lineTo(p.x + r * 0.45, p.y);
        g.lineTo(p.x, p.y + r * 1.6);
        g.lineTo(p.x - r * 0.45, p.y);
        g.fill();
      } else {
        g.globalAlpha = Math.min(1, t * 2.5);
        const w = p.size * Math.abs(Math.cos(p.spin + p.left * 9)) + 1;
        g.fillRect(p.x - w / 2, p.y - p.size / 2, w, p.size);
      }
    }
    g.globalAlpha = 1;
  }
}
