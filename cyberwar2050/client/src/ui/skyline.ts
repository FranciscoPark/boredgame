// Animated title background: procedural neon skyline with parallax, rain, flying cars and fog.
// Rendered at 1/3 resolution and scaled up with nearest-neighbour for chunky pixels.

const SCALE = 3;

interface Layer {
  canvas: HTMLCanvasElement;
  speed: number; // px per second at low res
  y: number;
}

interface Car {
  x: number;
  y: number;
  v: number;
  c: string;
}

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const NEON = ['#ff3cac', '#22e6ff', '#ffd23f', '#7dff6a', '#b18cff', '#ff6b35'];

function makeLayer(w: number, h: number, seed: number, depth: number): HTMLCanvasElement {
  // depth 0 = far, 2 = near
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  const r = rng(seed);
  const base = ['#1a1030', '#140b26', '#0b0716'][depth];
  const winOn = ['rgba(255,170,220,0.35)', 'rgba(255,210,140,0.55)', 'rgba(140,240,255,0.8)'][depth];
  let x = -4;
  while (x < w) {
    const bw = Math.floor((depth === 0 ? 10 : depth === 1 ? 16 : 24) + r() * (depth === 2 ? 30 : 22));
    const bh = Math.floor(h * (depth === 0 ? 0.35 + r() * 0.45 : depth === 1 ? 0.25 + r() * 0.5 : 0.15 + r() * 0.42));
    const top = h - bh;
    g.fillStyle = base;
    g.fillRect(x, top, bw, bh);
    // roof details
    if (r() < 0.5) {
      g.fillRect(x + Math.floor(bw * 0.3), top - 3, Math.max(2, Math.floor(bw * 0.3)), 3);
    }
    if (r() < 0.35) {
      const ax = x + Math.floor(r() * bw);
      g.fillRect(ax, top - 8 - Math.floor(r() * 10), 1, 18);
    }
    // edge highlight from the neon sky
    g.fillStyle = depth === 2 ? 'rgba(255,60,172,0.18)' : 'rgba(255,60,172,0.1)';
    g.fillRect(x, top, 1, bh);
    // windows
    const ww = depth === 2 ? 2 : 1;
    const gap = depth === 2 ? 4 : 3;
    for (let wy = top + 3; wy < h - 2; wy += gap) {
      for (let wx = x + 2; wx < x + bw - 2; wx += gap) {
        const p = r();
        if (p < (depth === 0 ? 0.18 : 0.26)) {
          g.fillStyle = r() < 0.15 ? NEON[Math.floor(r() * NEON.length)] : winOn;
          g.fillRect(wx, wy, ww, 1);
        }
      }
    }
    // neon signs on near/mid layers
    if (depth >= 1 && r() < 0.45) {
      const col = NEON[Math.floor(r() * NEON.length)];
      const vertical = r() < 0.6;
      g.fillStyle = col;
      g.shadowColor = col;
      g.shadowBlur = 6;
      if (vertical) {
        const sx = x + (r() < 0.5 ? 1 : bw - 4);
        const sy = top + 4 + Math.floor(r() * bh * 0.3);
        const sl = 10 + Math.floor(r() * 18);
        g.fillRect(sx, sy, 3, sl);
        g.fillStyle = '#0b0716';
        g.shadowBlur = 0;
        for (let k = sy + 2; k < sy + sl - 1; k += 3) g.fillRect(sx + 1, k, 1, 1);
      } else {
        const sw = Math.min(bw - 4, 8 + Math.floor(r() * 14));
        g.fillRect(x + 2, top + 3 + Math.floor(r() * 8), sw, 3);
      }
      g.shadowBlur = 0;
    }
    x += bw + (r() < 0.3 ? Math.floor(r() * 4) : 0);
  }
  return c;
}

export class Skyline {
  private cv: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  private w = 0;
  private h = 0;
  private layers: Layer[] = [];
  private stars: [number, number, number][] = [];
  private rain: [number, number, number][] = [];
  private cars: Car[] = [];
  private raf = 0;
  private last = 0;
  private t = 0;
  private scroll = 0;
  private onResize = () => this.build();

  constructor(cv: HTMLCanvasElement) {
    this.cv = cv;
    this.g = cv.getContext('2d')!;
    this.build();
    window.addEventListener('resize', this.onResize);
    this.raf = requestAnimationFrame((t) => this.frame(t));
  }

  stop(): void {
    cancelAnimationFrame(this.raf);
    window.removeEventListener('resize', this.onResize);
  }

  private build(): void {
    this.w = Math.ceil(innerWidth / SCALE);
    this.h = Math.ceil(innerHeight / SCALE);
    this.cv.width = this.w;
    this.cv.height = this.h;
    const W = this.w * 2;
    const hz = Math.floor(this.h * 0.78);
    this.layers = [
      { canvas: makeLayer(W, Math.floor(hz * 0.85), 11, 0), speed: 2, y: hz - Math.floor(hz * 0.85) },
      { canvas: makeLayer(W, Math.floor(hz * 0.72), 23, 1), speed: 5, y: hz - Math.floor(hz * 0.72) + 6 },
      { canvas: makeLayer(W, Math.floor(hz * 0.55), 37, 2), speed: 11, y: hz - Math.floor(hz * 0.55) + 14 },
    ];
    const r = rng(5);
    this.stars = Array.from({ length: 70 }, () => [r() * this.w, r() * this.h * 0.45, r()]);
    this.rain = Array.from({ length: Math.floor((this.w * this.h) / 900) }, () => [r() * this.w, r() * this.h, 0.5 + r()]);
    this.cars = Array.from({ length: 6 }, () => this.newCar(r() * this.w));
  }

  private newCar(x?: number): Car {
    const dir = Math.random() < 0.5 ? 1 : -1;
    return {
      x: x ?? (dir > 0 ? -10 : this.w + 10),
      y: this.h * (0.18 + Math.random() * 0.4),
      v: dir * (14 + Math.random() * 30),
      c: Math.random() < 0.5 ? '#ff3cac' : '#22e6ff',
    };
  }

  private frame(now: number): void {
    this.raf = requestAnimationFrame((t) => this.frame(t));
    const dt = Math.min(0.05, this.last ? (now - this.last) / 1000 : 0.016);
    this.last = now;
    this.t += dt;
    this.scroll += dt;
    const { g, w, h } = this;

    // sky
    const sky = g.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#05030d');
    sky.addColorStop(0.45, '#1a0a33');
    sky.addColorStop(0.72, '#4a0f4e');
    sky.addColorStop(0.8, '#ff3cac');
    sky.addColorStop(0.82, '#2a0a2a');
    sky.addColorStop(1, '#07040c');
    g.fillStyle = sky;
    g.fillRect(0, 0, w, h);

    for (const [sx, sy, p] of this.stars) {
      const tw = 0.4 + 0.6 * Math.abs(Math.sin(this.t * (0.5 + p * 2) + p * 10));
      g.fillStyle = `rgba(255,255,255,${(0.2 + 0.5 * p) * tw})`;
      g.fillRect(Math.floor(sx), Math.floor(sy), 1, 1);
    }

    // striped synthwave sun behind the city
    const cx = Math.floor(w * 0.5);
    const hz = Math.floor(h * 0.78);
    const R = Math.floor(Math.min(w, h) * 0.26);
    const sun = g.createLinearGradient(0, hz - R, 0, hz);
    sun.addColorStop(0, '#ffd23f');
    sun.addColorStop(0.6, '#ff6b35');
    sun.addColorStop(1, '#ff3cac');
    g.save();
    g.beginPath();
    g.arc(cx, hz - Math.floor(R * 0.25), R, Math.PI, 0);
    g.closePath();
    g.clip();
    g.fillStyle = sun;
    g.fillRect(cx - R, hz - R * 1.3, R * 2, R * 1.3);
    g.fillStyle = '#1a0a33';
    for (let i = 0; i < 7; i++) {
      const yy = hz - Math.floor(R * 0.25) - Math.floor(R * 0.55) + i * i * 1.6 + ((this.t * 4) % 6);
      g.fillRect(cx - R, Math.floor(yy), R * 2, 1 + Math.floor(i / 2));
    }
    g.restore();
    g.globalAlpha = 0.25;
    g.fillStyle = '#ff3cac';
    g.beginPath();
    g.arc(cx, hz - Math.floor(R * 0.25), R * 1.25, Math.PI, 0);
    g.fill();
    g.globalAlpha = 1;

    // city layers (parallax, seamless by drawing the 2x-wide strip twice)
    for (const L of this.layers) {
      const lw = L.canvas.width;
      const off = -Math.floor((this.scroll * L.speed) % lw);
      g.drawImage(L.canvas, off, L.y);
      g.drawImage(L.canvas, off + lw, L.y);
    }

    // flying cars with light trails
    for (let i = 0; i < this.cars.length; i++) {
      const c = this.cars[i];
      c.x += c.v * dt;
      if (c.x < -20 || c.x > w + 20) this.cars[i] = this.newCar();
      g.fillStyle = c.c;
      g.globalAlpha = 0.25;
      g.fillRect(Math.floor(c.x - Math.sign(c.v) * 8), Math.floor(c.y), 8, 1);
      g.globalAlpha = 1;
      g.fillRect(Math.floor(c.x), Math.floor(c.y), 2, 1);
      g.fillStyle = '#fff';
      g.fillRect(Math.floor(c.x + (c.v > 0 ? 2 : -1)), Math.floor(c.y), 1, 1);
    }

    // street / ground with neon reflections
    const gy = hz + 14;
    const ground = g.createLinearGradient(0, gy, 0, h);
    ground.addColorStop(0, '#0d0718');
    ground.addColorStop(1, '#030207');
    g.fillStyle = ground;
    g.fillRect(0, gy, w, h - gy);
    g.fillStyle = 'rgba(255,60,172,0.5)';
    g.fillRect(0, gy, w, 1);
    // perspective grid lines on the street
    g.strokeStyle = 'rgba(34,230,255,0.18)';
    g.lineWidth = 1;
    for (let i = -10; i <= 10; i++) {
      g.beginPath();
      g.moveTo(cx + i * 8, gy);
      g.lineTo(cx + i * 60, h);
      g.stroke();
    }
    const phase = (this.t * 0.6) % 1;
    for (let i = 0; i < 6; i++) {
      const p = (i + phase) / 6;
      const yy = gy + Math.floor((h - gy) * p * p);
      g.fillStyle = `rgba(34,230,255,${0.06 + p * 0.2})`;
      g.fillRect(0, yy, w, 1);
    }

    // fog
    const fog = g.createLinearGradient(0, hz - 30, 0, hz + 20);
    fog.addColorStop(0, 'rgba(255,60,172,0)');
    fog.addColorStop(0.7, 'rgba(120,30,120,0.25)');
    fog.addColorStop(1, 'rgba(255,60,172,0)');
    g.fillStyle = fog;
    g.fillRect(0, hz - 30, w, 50);

    // rain
    g.fillStyle = 'rgba(170,200,255,0.35)';
    for (const d of this.rain) {
      d[1] += 160 * d[2] * dt;
      d[0] -= 30 * d[2] * dt;
      if (d[1] > h) {
        d[1] = -4;
        d[0] = Math.random() * (w + 40);
      }
      g.fillRect(Math.floor(d[0]), Math.floor(d[1]), 1, d[2] > 1.1 ? 3 : 2);
    }
    // lightning-ish flicker once in a while
    if (Math.sin(this.t * 0.37) > 0.995) {
      g.fillStyle = 'rgba(200,180,255,0.08)';
      g.fillRect(0, 0, w, h);
    }
  }
}
