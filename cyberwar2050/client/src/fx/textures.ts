// Procedural particle atlas. Everything is drawn in code into one canvas texture ('fx_atlas')
// so every particle shares a texture and batches into few draw calls.
import type Phaser from 'phaser';

export const FX_ATLAS = 'fx_atlas';

export type FxFrame =
  | 'soft'
  | 'smoke'
  | 'px'
  | 'px4'
  | 'spark'
  | 'ring'
  | 'chip'
  | 'shard'
  | 'plus'
  | 'scorch'
  | 'slash'
  | 'beam'
  | 'flame'
  | 'splat'
  | 'leaf'
  | 'hex';

interface Slot {
  name: FxFrame;
  x: number;
  y: number;
  w: number;
  h: number;
  draw(g: CanvasRenderingContext2D, w: number, h: number, rnd: () => number): void;
}

function radial(g: CanvasRenderingContext2D, cx: number, cy: number, r: number, stops: [number, string][]) {
  const grd = g.createRadialGradient(cx, cy, 0, cx, cy, r);
  for (const [o, c] of stops) grd.addColorStop(o, c);
  g.fillStyle = grd;
  g.fillRect(cx - r, cy - r, r * 2, r * 2);
}

const SLOTS: Slot[] = [
  {
    name: 'soft', x: 0, y: 0, w: 32, h: 32,
    draw: (g) => radial(g, 16, 16, 16, [[0, 'rgba(255,255,255,1)'], [0.35, 'rgba(255,255,255,0.6)'], [1, 'rgba(255,255,255,0)']]),
  },
  {
    name: 'smoke', x: 32, y: 0, w: 32, h: 32,
    draw: (g, _w, _h, rnd) => {
      // lumpy blob from several soft puffs, then quantised alpha for a pixel-art feel
      for (let i = 0; i < 7; i++) {
        const a = rnd() * Math.PI * 2;
        const d = rnd() * 6;
        radial(g, 48 + Math.cos(a) * d, 16 + Math.sin(a) * d, 6 + rnd() * 4, [[0, 'rgba(255,255,255,0.55)'], [1, 'rgba(255,255,255,0)']]);
      }
      const img = g.getImageData(32, 0, 32, 32);
      for (let i = 3; i < img.data.length; i += 4) img.data[i] = Math.round(img.data[i] / 48) * 48;
      g.putImageData(img, 32, 0);
    },
  },
  { name: 'px', x: 64, y: 0, w: 2, h: 2, draw: (g) => { g.fillStyle = '#fff'; g.fillRect(64, 0, 2, 2); } },
  { name: 'px4', x: 68, y: 0, w: 4, h: 4, draw: (g) => { g.fillStyle = '#fff'; g.fillRect(68, 0, 4, 4); } },
  {
    name: 'spark', x: 64, y: 8, w: 8, h: 2,
    draw: (g) => {
      g.fillStyle = 'rgba(255,255,255,0.5)';
      g.fillRect(64, 8, 3, 2);
      g.fillStyle = '#fff';
      g.fillRect(67, 8, 5, 2);
    },
  },
  {
    name: 'ring', x: 96, y: 0, w: 64, h: 64,
    draw: (g) => {
      const grd = g.createRadialGradient(128, 32, 20, 128, 32, 31);
      grd.addColorStop(0, 'rgba(255,255,255,0)');
      grd.addColorStop(0.7, 'rgba(255,255,255,0.35)');
      grd.addColorStop(0.88, 'rgba(255,255,255,1)');
      grd.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grd;
      g.fillRect(96, 0, 64, 64);
    },
  },
  {
    name: 'chip', x: 76, y: 0, w: 3, h: 3,
    draw: (g) => {
      g.fillStyle = '#fff';
      g.fillRect(76, 0, 3, 2);
      g.fillRect(77, 2, 1, 1);
    },
  },
  {
    name: 'shard', x: 80, y: 0, w: 4, h: 4,
    draw: (g) => {
      g.fillStyle = '#fff';
      g.beginPath();
      g.moveTo(80, 0);
      g.lineTo(84, 1);
      g.lineTo(81, 4);
      g.closePath();
      g.fill();
    },
  },
  {
    name: 'plus', x: 64, y: 16, w: 7, h: 7,
    draw: (g) => {
      g.fillStyle = '#fff';
      g.fillRect(66, 16, 3, 7);
      g.fillRect(64, 18, 7, 3);
    },
  },
  {
    name: 'scorch', x: 160, y: 0, w: 64, h: 64,
    draw: (g, _w, _h, rnd) => {
      radial(g, 192, 32, 30, [[0, 'rgba(255,255,255,0.95)'], [0.55, 'rgba(255,255,255,0.6)'], [1, 'rgba(255,255,255,0)']]);
      // splatter rays
      g.fillStyle = 'rgba(255,255,255,0.5)';
      for (let i = 0; i < 22; i++) {
        const a = rnd() * Math.PI * 2;
        const d = 14 + rnd() * 16;
        const s = 1 + Math.floor(rnd() * 3);
        g.fillRect(Math.round(192 + Math.cos(a) * d), Math.round(32 + Math.sin(a) * d), s, s);
      }
      const img = g.getImageData(160, 0, 64, 64);
      for (let i = 3; i < img.data.length; i += 4) img.data[i] = Math.round(img.data[i] / 40) * 40;
      g.putImageData(img, 160, 0);
    },
  },
  {
    name: 'slash', x: 0, y: 32, w: 48, h: 48,
    draw: (g) => {
      // crescent: big arc minus offset arc, facing +x
      g.save();
      g.beginPath();
      g.rect(0, 32, 48, 48);
      g.clip();
      g.fillStyle = '#fff';
      g.beginPath();
      g.arc(14, 56, 30, -1.15, 1.15);
      g.arc(6, 56, 26, 1.0, -1.0, true);
      g.closePath();
      g.fill();
      g.restore();
    },
  },
  {
    name: 'beam', x: 48, y: 32, w: 16, h: 64,
    draw: (g) => {
      const grd = g.createLinearGradient(48, 0, 64, 0);
      grd.addColorStop(0, 'rgba(255,255,255,0)');
      grd.addColorStop(0.5, 'rgba(255,255,255,1)');
      grd.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grd;
      g.fillRect(48, 32, 16, 64);
      const fade = g.createLinearGradient(0, 32, 0, 96);
      fade.addColorStop(0, 'rgba(0,0,0,1)');
      fade.addColorStop(1, 'rgba(0,0,0,0)');
      g.globalCompositeOperation = 'destination-out';
      g.fillStyle = fade;
      g.fillRect(48, 32, 16, 64);
      g.globalCompositeOperation = 'source-over';
    },
  },
  {
    name: 'flame', x: 64, y: 32, w: 16, h: 16,
    draw: (g) => {
      radial(g, 72, 41, 8, [[0, 'rgba(255,255,255,1)'], [0.5, 'rgba(255,255,255,0.75)'], [1, 'rgba(255,255,255,0)']]);
      radial(g, 72, 37, 5, [[0, 'rgba(255,255,255,0.6)'], [1, 'rgba(255,255,255,0)']]);
    },
  },
  {
    name: 'splat', x: 0, y: 80, w: 32, h: 32,
    draw: (g, _w, _h, rnd) => {
      g.fillStyle = '#fff';
      for (let i = 0; i < 9; i++) {
        const a = rnd() * Math.PI * 2;
        const d = rnd() * 7;
        g.beginPath();
        g.arc(16 + Math.cos(a) * d, 96 + Math.sin(a) * d, 2 + rnd() * 4, 0, Math.PI * 2);
        g.fill();
      }
      for (let i = 0; i < 14; i++) {
        const a = rnd() * Math.PI * 2;
        const d = 9 + rnd() * 6;
        g.fillRect(Math.round(16 + Math.cos(a) * d), Math.round(96 + Math.sin(a) * d), 1 + Math.floor(rnd() * 2), 1 + Math.floor(rnd() * 2));
      }
    },
  },
  {
    name: 'leaf', x: 72, y: 16, w: 4, h: 3,
    draw: (g) => {
      g.fillStyle = '#fff';
      g.fillRect(73, 16, 2, 1);
      g.fillRect(72, 17, 4, 1);
      g.fillRect(73, 18, 2, 1);
    },
  },
  {
    name: 'hex', x: 112, y: 64, w: 32, h: 32,
    draw: (g) => {
      g.strokeStyle = '#fff';
      g.lineWidth = 2;
      g.beginPath();
      for (let i = 0; i <= 6; i++) {
        const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
        const px = 128 + Math.cos(a) * 14;
        const py = 80 + Math.sin(a) * 14;
        if (i === 0) g.moveTo(px, py);
        else g.lineTo(px, py);
      }
      g.stroke();
    },
  },
];

export function ensureFxAtlas(scene: Phaser.Scene): void {
  if (scene.textures.exists(FX_ATLAS)) return;
  const tex = scene.textures.createCanvas(FX_ATLAS, 256, 128);
  if (!tex) return;
  const g = tex.getContext();
  let seed = 1234567;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  for (const s of SLOTS) {
    g.save();
    g.beginPath();
    g.rect(s.x, s.y, s.w, s.h);
    g.clip();
    s.draw(g, s.w, s.h, rnd);
    g.restore();
    tex.add(s.name, 0, s.x, s.y, s.w, s.h);
  }
  tex.refresh();
}
