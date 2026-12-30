export interface FloatingText {
  gx: number;
  gy: number;
  text: string;
  color: string;
  age: number;
  maxAge: number;
}

export interface Spark {
  gx: number;
  gy: number;
  vx: number;
  vy: number;
  color: string;
  size: number;
  age: number;
  maxAge: number;
}

export class ParticleSystem {
  texts: FloatingText[] = [];
  sparks: Spark[] = [];

  spawnText(gx: number, gy: number, text: string, color = '#ffe066'): void {
    this.texts.push({ gx, gy, text, color, age: 0, maxAge: 1.4 });
  }

  spawnBurst(gx: number, gy: number, color = '#fbbf24', count = 10): void {
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + Math.random() * 0.4;
      const speed = 0.6 + Math.random() * 1.4;
      this.sparks.push({
        gx,
        gy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        color,
        size: 2.5 + Math.random() * 2.5,
        age: 0,
        maxAge: 0.55 + Math.random() * 0.35,
      });
    }
  }

  update(dt: number): void {
    for (let i = this.texts.length - 1; i >= 0; i--) {
      this.texts[i].age += dt;
      if (this.texts[i].age >= this.texts[i].maxAge) this.texts.splice(i, 1);
    }
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const s = this.sparks[i];
      s.age += dt;
      s.gx += s.vx * dt;
      s.gy += s.vy * dt;
      if (s.age >= s.maxAge) this.sparks.splice(i, 1);
    }
  }
}
