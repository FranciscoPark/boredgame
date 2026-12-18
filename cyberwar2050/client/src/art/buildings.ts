// Pseudo-3D buildings: each building is drawn into its own canvas as roof (offset north by its
// height) + the visible south facade, per damage stage, plus a "bloom" canvas holding only the lit
// pixels (blurred, drawn additively). Rubble piles and neon signs live here too.
import type { Building } from '../../../shared/map.ts';
import { BUILDING_STYLES, WINDOW_LIGHTS } from './palettes.ts';
import { hash2, hex, makeCanvas, mix, rngFrom, shade } from './pixel.ts';

export const FLOOR_H = 10;
export const RUBBLE_RISE = 14;

export function buildingHeight(b: Building): number {
  return b.floors * FLOOR_H + 7;
}

export interface BuildingArt {
  canvas: HTMLCanvasElement;
  bloom: HTMLCanvasElement | null;
  /** canvas-space points where animated flames should sit (stage 2) */
  fires: [number, number][];
}

type Ctx = CanvasRenderingContext2D;

function rect(ctx: Ctx, x: number, y: number, w: number, h: number, c: number, a = 1) {
  ctx.fillStyle = hex(c, a);
  ctx.fillRect(x, y, w, h);
}

/**
 * Opaque per-pixel painting into one ImageData, written back with a single putImageData. Painting a
 * canvas pixel by pixel with fillRect (and a colour string per pixel) made a building collapse cost
 * ~15-25 ms on the main thread: the whole screen hitched (owner report). Same pixels, ~20x cheaper.
 */
function pixelBuf(ctx: Ctx, x0: number, y0: number, w: number, h: number) {
  const img = ctx.createImageData(w, h);
  const d = img.data;
  return {
    set(x: number, y: number, c: number) {
      const xx = x - x0;
      const yy = y - y0;
      if (xx < 0 || yy < 0 || xx >= w || yy >= h) return;
      const i = (yy * w + xx) * 4;
      d[i] = (c >> 16) & 255;
      d[i + 1] = (c >> 8) & 255;
      d[i + 2] = c & 255;
      d[i + 3] = 255;
    },
    flush() {
      ctx.putImageData(img, x0, y0);
    },
  };
}

function blurInto(src: HTMLCanvasElement, px: number): HTMLCanvasElement {
  const pad = px * 3;
  const [c, ctx] = makeCanvas(src.width + pad * 2, src.height + pad * 2);
  ctx.filter = `blur(${px}px)`;
  ctx.drawImage(src, pad, pad);
  ctx.filter = 'none';
  // keep the crisp lit pixels on top for a hot core
  ctx.globalAlpha = 0.5;
  ctx.drawImage(src, pad, pad);
  (c as HTMLCanvasElement & { pad?: number }).pad = pad;
  return c;
}

export function bloomPad(c: HTMLCanvasElement): number {
  return (c as HTMLCanvasElement & { pad?: number }).pad ?? 0;
}

export function drawBuilding(b: Building, stage: number, seed: number): BuildingArt {
  const st = BUILDING_STYLES[b.style % BUILDING_STYLES.length];
  const H = buildingHeight(b);
  const w = b.w;
  const h = b.h;
  const [canvas, ctx] = makeCanvas(w, h + H);
  const [lights, lctx] = makeCanvas(w, h + H);
  const rng = rngFrom((seed * 31 + b.id * 7919) >>> 0);
  const fy = h; // facade top row in the canvas
  const fires: [number, number][] = [];

  const lit = (x: number, y: number, ww: number, hh: number, c: number) => {
    rect(ctx, x, y, ww, hh, c);
    rect(lctx, x, y, ww, hh, c);
  };

  // ---------------- facade
  rect(ctx, 0, fy, w, H, st.wall);
  for (let y = fy; y < fy + H; y++)
    for (let x = 0; x < w; x++) {
      const n = hash2(x + b.x, y + b.y, 3);
      if (n < 0.07) rect(ctx, x, y, 1, 1, st.wallLo);
      else if (n > 0.97) rect(ctx, x, y, 1, 1, st.wallHi);
    }
  // vertical light falloff: top of the wall catches the city glow, the base is dark
  for (let k = 0; k < H; k++) {
    const t = k / H;
    if (t < 0.25) rect(ctx, 0, fy + k, w, 1, 0xffffff, 0.05 * (1 - t / 0.25));
    else rect(ctx, 0, fy + k, w, 1, 0x000000, 0.28 * ((t - 0.25) / 0.75));
  }
  if (b.kind === 'factory') {
    for (let x = 1; x < w; x += 3) rect(ctx, x, fy + 3, 1, H - 3, st.wallLo, 0.8);
  }
  // corner pillars, cornice band, plinth
  rect(ctx, 0, fy, 2, H, st.wallHi);
  rect(ctx, w - 3, fy, 3, H, shade(st.wallLo, 0.85));
  rect(ctx, 0, fy, w, 3, st.trim);
  rect(ctx, 0, fy, w, 1, shade(st.trim, 1.3));
  rect(ctx, 0, fy + 3, w, 1, 0x000000, 0.5);
  rect(ctx, 0, fy + H - 3, w, 3, shade(st.wallLo, 0.7));
  // drainpipes
  for (let x = 12 + Math.floor(rng() * 20); x < w - 6; x += 40 + Math.floor(rng() * 30)) {
    rect(ctx, x, fy + 4, 1, H - 7, shade(st.trim, 0.9));
    rect(ctx, x + 1, fy + 4, 1, H - 7, 0x000000, 0.35);
  }

  const windowCell = (x: number, y: number, ww: number, hh: number) => {
    rect(ctx, x - 1, y - 1, ww + 2, hh + 2, shade(st.wallLo, 0.8)); // recess frame
    rect(ctx, x - 1, y + hh, ww + 2, 1, shade(st.trim, 1.15)); // sill
    if (rng() < 0.55) {
      const c = WINDOW_LIGHTS[Math.floor(rng() * WINDOW_LIGHTS.length)];
      lit(x, y, ww, hh, c);
      rect(ctx, x, y, ww, 1, shade(c, 1.25));
      rect(ctx, x, y + hh - 1, ww, 1, shade(c, 0.6));
      if (rng() < 0.3) for (let yy = y + 1; yy < y + hh - 1; yy += 2) rect(ctx, x, yy, ww, 1, shade(c, 0.7)); // blinds
      if (rng() < 0.25) rect(ctx, x + Math.floor(rng() * (ww - 1)), y + 2, 2, hh - 2, 0x14101c, 0.85); // someone inside
    } else {
      rect(ctx, x, y, ww, hh, 0x0b0e1a);
      rect(ctx, x, y, 1, 1, 0x2e3858);
      rect(ctx, x + 1, y + 1, 1, 1, 0x1c2238);
    }
  };

  const floors = b.floors;
  const floorY = (i: number) => fy + 5 + i * FLOOR_H; // i = 0 top floor
  if (b.kind === 'tower') {
    for (let i = 0; i < floors; i++) {
      const y = floorY(i) + 1;
      rect(ctx, 3, y, w - 6, 6, 0x0c1426);
      rect(ctx, 3, y + 6, w - 6, 1, shade(st.trim, 1.2));
      let x = 4;
      while (x < w - 5) {
        const run = 2 + Math.floor(rng() * 5);
        const on = rng() < 0.5;
        const c = WINDOW_LIGHTS[Math.floor(rng() * WINDOW_LIGHTS.length)];
        for (let k = 0; k < run && x < w - 5; k++, x += 5) {
          if (on) {
            lit(x, y, 4, 6, shade(c, 0.8));
            rect(ctx, x, y, 4, 1, shade(c, 1.2));
          } else {
            rect(ctx, x, y, 4, 1, 0x26365a);
            rect(ctx, x, y + 1, 1, 2, 0x1a2644);
          }
        }
      }
      for (let mx = 3; mx < w - 4; mx += 5) rect(ctx, mx, y, 1, 6, st.trim);
    }
    lit(2, fy + 3, 1, H - 6, st.accent);
    lit(w - 4, fy + 3, 1, H - 6, st.accent);
    // lobby
    const ly = fy + H - 9;
    const lw = Math.min(30, w - 16);
    const lx = Math.floor(w / 2 - lw / 2);
    rect(ctx, lx - 1, ly - 1, lw + 2, 8, 0x0a0912);
    lit(lx, ly, lw, 6, 0x9fd8ff);
    for (let k = lx + 3; k < lx + lw; k += 6) rect(ctx, k, ly, 1, 6, 0x5a7aa0);
    rect(ctx, lx, ly + 5, lw, 1, 0x3a5a80);
  } else if (b.kind === 'factory') {
    for (let x = 4; x < w - 6; x += 7) windowCell(x, floorY(0) + 1, 4, 2);
    const doors = Math.max(1, Math.floor(w / 48));
    for (let k = 0; k < doors; k++) {
      const dw = 18;
      const dx = Math.floor(((k + 0.5) * w) / doors - dw / 2);
      const dh = Math.min(13, H - 9);
      const dy = fy + H - 2 - dh;
      rect(ctx, dx - 2, dy - 2, dw + 4, dh + 2, 0x0a0912);
      rect(ctx, dx, dy, dw, dh, 0x3a3f52);
      for (let yy = dy + 1; yy < dy + dh; yy += 2) rect(ctx, dx, yy, dw, 1, 0x2a2e3e);
      for (let xx = 0; xx < dw; xx++) if (((xx >> 1) & 1) === 0) rect(ctx, dx + xx, dy + dh - 2, 1, 2, 0xffc21f);
      lit(dx - 1, dy - 3, dw + 2, 1, 0xffd27a);
    }
  } else {
    for (let i = 0; i < floors; i++) {
      const y = floorY(i);
      const ground = i === floors - 1;
      if (ground && (b.kind === 'shop' || rng() < 0.45)) {
        // storefront: striped awning + wide glass + door
        const aw = [st.accent, 0xff3cac, 0x22e6ff, 0xffb000][Math.floor(rng() * 4)];
        for (let x = 2; x < w - 3; x++) {
          rect(ctx, x, y - 1, 1, 3, ((x >> 2) & 1) === 0 ? aw : shade(aw, 0.4));
          rect(ctx, x, y + 2, 1, 1, 0x000000, 0.5);
        }
        let x = 4;
        while (x < w - 10) {
          const ww = Math.min(14 + Math.floor(rng() * 10), w - 7 - x);
          if (rng() < 0.22) {
            rect(ctx, x, y + 3, ww, 6, 0x4a4f63); // shutter (graffiti)
            for (let yy = y + 3; yy < y + 9; yy += 2) rect(ctx, x, yy, ww, 1, 0x343848);
            const gc = [0xff3cac, 0x22e6ff, 0x7dff6a][Math.floor(rng() * 3)];
            for (let k = 0; k < ww - 2; k++) if (hash2(k, b.id, 4) < 0.45) rect(ctx, x + 1 + k, y + 5 + Math.round(Math.sin(k * 0.9) * 1.2), 1, 1, gc);
          } else {
            const c = [0xffd27a, 0x9fe8ff, 0xffa8e0, 0xc8ffb0][Math.floor(rng() * 4)];
            lit(x, y + 3, ww, 6, shade(c, 0.85));
            rect(ctx, x, y + 3, ww, 1, shade(c, 1.3));
            for (let k = 1; k < ww - 1; k += 3 + Math.floor(rng() * 4)) rect(ctx, x + k, y + 5, 1 + Math.floor(rng() * 2), 4, shade(c, 0.4));
          }
          x += ww + 2;
          if (x < w - 8) {
            rect(ctx, x, y + 2, 4, 8, 0x0a0912);
            rect(ctx, x + 1, y + 3, 2, 6, 0x1a1626);
            lit(x + 1, y + 2, 2, 1, 0x7dff6a);
            x += 6;
          }
        }
      } else {
        const step = 8;
        const off = 4 + ((w - 8) % step >> 1);
        for (let x = off; x <= w - 8; x += step) {
          windowCell(x, y + 2, 4, 5);
          if (b.kind === 'hab' && rng() < 0.15) {
            rect(ctx, x, y + 8, 4, 2, 0x6a7090);
            rect(ctx, x + 1, y + 8, 2, 1, 0x30344a);
          }
        }
        if (b.kind === 'hab' && i % 2 === 1) {
          rect(ctx, 2, y + 8, w - 5, 1, shade(st.trim, 1.25)); // balcony rail
          for (let x = 3; x < w - 3; x += 2) rect(ctx, x, y + 9, 1, 1, shade(st.trim, 0.9));
        }
      }
    }
  }

  // ---------------- roof
  // membrane: blocky low-frequency tone patches + seams every 16
  const roofPx = pixelBuf(ctx, 0, 0, w, h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const cell = hash2((x + b.x) >> 3, (y + b.y) >> 3, 17);
      let c = cell < 0.3 ? mix(st.roof, st.roofLo, 0.45) : cell > 0.85 ? mix(st.roof, st.roofHi, 0.2) : st.roof;
      const n = hash2(x + b.x, y + b.y, 11);
      if (n < 0.06) c = shade(c, 0.8);
      else if (n > 0.975) c = shade(c, 1.12);
      if ((x + b.x) % 16 === 0 || (y + b.y) % 16 === 0) c = shade(c, 0.86);
      roofPx.set(x, y, c);
    }
  roofPx.flush();
  // light falloff: north-west brighter
  for (let y = 0; y < h; y++) rect(ctx, 0, y, w, 1, 0x000000, 0.18 * (y / h));
  // rain puddles on the roof
  for (let k = 0; k < Math.floor((w * h) / 2500) + 1; k++) {
    const px = 6 + Math.floor(rng() * (w - 16));
    const py = 6 + Math.floor(rng() * (h - 12));
    const pw = 4 + Math.floor(rng() * 8);
    rect(ctx, px, py, pw, 2, shade(st.roofLo, 0.6));
    rect(ctx, px + 1, py + 2, pw - 2, 1, shade(st.roofLo, 0.6));
    rect(ctx, px + 1, py, 2, 1, mix(st.accent, 0xffffff, 0.3), 0.6);
  }
  // parapet: outline, lit top face, inner shadow
  rect(ctx, 0, 0, w, 3, st.roofHi);
  rect(ctx, 0, 0, 3, h, st.roofHi);
  rect(ctx, w - 3, 0, 3, h, shade(st.roofHi, 0.8));
  rect(ctx, 0, h - 3, w, 3, shade(st.roofHi, 0.88));
  rect(ctx, 0, 1, w, 1, shade(st.roofHi, 1.15));
  rect(ctx, 3, 3, w - 6, 2, 0x000000, 0.35);
  rect(ctx, 3, 3, 2, h - 6, 0x000000, 0.3);
  rect(ctx, 3, h - 4, w - 6, 1, shade(st.roofHi, 1.05), 0.5);
  rect(ctx, 0, 0, w, 1, 0x0a0912);
  rect(ctx, 0, 0, 1, h + H, 0x0a0912);
  rect(ctx, w - 1, 0, 1, h + H, 0x0a0912);
  if (rng() < 0.6) lit(1, h - 1, w - 2, 1, st.accent); // neon roof edge

  const used: [number, number, number, number][] = [];
  const place = (ww: number, hh: number): [number, number] | null => {
    for (let tries = 0; tries < 14; tries++) {
      const x = 6 + Math.floor(rng() * Math.max(1, w - 12 - ww));
      const y = 7 + Math.floor(rng() * Math.max(1, h - 12 - hh));
      if (x + ww > w - 5 || y + hh > h - 4) continue;
      if (used.some(([fx, fy2, fw, fh]) => x < fx + fw + 2 && x + ww + 2 > fx && y < fy2 + fh + 2 && y + hh + 2 > fy2)) continue;
      used.push([x, y, ww, hh]);
      return [x, y];
    }
    return null;
  };
  /** small 3D box on the roof: top face + south face + cast shadow */
  const box = (x: number, y: number, ww: number, dd: number, ht: number, top: number, front: number) => {
    rect(ctx, x + 1, y + 1, ww + 1, dd + ht + 1, 0x000000, 0.4);
    rect(ctx, x, y + dd, ww, ht, front);
    rect(ctx, x, y + dd + ht - 1, ww, 1, shade(front, 0.7));
    rect(ctx, x, y, ww, dd, top);
    rect(ctx, x, y, ww, 1, shade(top, 1.2));
    rect(ctx, x, y, 1, dd + ht, 0x0a0912, 0.5);
    rect(ctx, x + ww - 1, y, 1, dd + ht, 0x0a0912, 0.6);
  };

  if (b.kind === 'tower' && w >= 80 && h >= 64) {
    const r = Math.floor(Math.min(w, h) / 2) - 10;
    const cx = Math.floor(w / 2);
    const cy = Math.floor(h / 2);
    used.push([cx - r - 2, cy - r - 2, 2 * r + 4, 2 * r + 4]);
    for (let y = -r; y <= r; y++)
      for (let x = -r; x <= r; x++) {
        const d = Math.sqrt(x * x + y * y);
        if (d > r) continue;
        rect(ctx, cx + x, cy + y, 1, 1, d > r - 2 ? 0xd8c24a : d > r - 3 ? 0x1a1c28 : hash2(x, y, 2) < 0.1 ? 0x34384a : 0x2a2d3c);
      }
    const hs = Math.max(3, Math.floor(r / 3));
    rect(ctx, cx - hs, cy - hs, 2, hs * 2, 0xe8e8f0);
    rect(ctx, cx + hs - 1, cy - hs, 2, hs * 2, 0xe8e8f0);
    rect(ctx, cx - hs, cy - 1, hs * 2, 2, 0xe8e8f0);
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      lit(Math.round(cx + Math.cos(a) * (r + 2)), Math.round(cy + Math.sin(a) * (r + 2)), 1, 1, 0x7dff6a);
    }
  }

  // roof access hut with a lit door: a strong height cue
  if (w >= 40 && h >= 40 && rng() < 0.8) {
    const p = place(14, 12);
    if (p) {
      const [x, y] = p;
      box(x, y, 14, 7, 6, shade(st.roofHi, 1.05), st.wall);
      rect(ctx, x + 5, y + 8, 4, 5, 0x0a0912);
      lit(x + 6, y + 8, 2, 1, 0xffd27a);
    }
  }

  const area = w * h;
  const nDetails = Math.floor(area / 900) + 2;
  for (let k = 0; k < nDetails; k++) {
    const kind = rng();
    if (kind < 0.34) {
      const p = place(8, 8);
      if (!p) continue;
      const [x, y] = p;
      box(x, y, 8, 5, 3, 0x5a6078, 0x3c4156);
      rect(ctx, x + 2, y + 1, 4, 3, 0x1c1e2a);
      rect(ctx, x + 3, y + 1, 2, 3, 0x6a7090);
      rect(ctx, x + 2, y + 2, 4, 1, 0x6a7090);
    } else if (kind < 0.52) {
      const p = place(4, 5);
      if (!p) continue;
      const [x, y] = p;
      box(x, y, 4, 3, 2, st.roofHi, shade(st.roofHi, 0.6));
      rect(ctx, x + 1, y + 1, 2, 1, 0x0a0912);
    } else if (kind < 0.64 && (b.kind === 'hab' || b.kind === 'shop')) {
      const p = place(13, 9);
      if (!p) continue;
      const [x, y] = p;
      rect(ctx, x + 1, y + 1, 13, 9, 0x000000, 0.35);
      for (let yy = 0; yy < 9; yy++)
        for (let xx = 0; xx < 13; xx++) rect(ctx, x + xx, y + yy, 1, 1, xx % 4 === 0 || yy % 4 === 0 ? 0x5a6080 : (xx + yy) % 5 === 0 ? 0x4a6ab0 : 0x1e2c58);
    } else if (kind < 0.72 && b.kind === 'hab') {
      const p = place(9, 11);
      if (!p) continue;
      const [x, y] = p;
      rect(ctx, x + 1, y + 2, 9, 9, 0x000000, 0.4);
      for (let yy = 0; yy < 9; yy++)
        for (let xx = 0; xx < 9; xx++) {
          const d = Math.hypot(xx - 4, yy - 4);
          if (d <= 4.4) rect(ctx, x + xx, y + yy, 1, 1, d > 3.4 ? 0x2a2420 : xx < 4 && yy < 4 ? 0x9a7a52 : 0x7a5c3e);
        }
      rect(ctx, x + 1, y + 7, 7, 3, 0x5a4430);
      rect(ctx, x + 1, y + 9, 7, 1, 0x2a2018);
    } else if (kind < 0.84) {
      // antenna mast with a red tip
      const p = place(3, 3);
      if (!p) continue;
      const [x, y] = p;
      const tall = Math.min(y - 1, 10 + Math.floor(rng() * 16));
      rect(ctx, x, y, 3, 3, 0x3a3d50);
      rect(ctx, x + 1, y - tall, 1, tall, 0x8a90aa);
      rect(ctx, x + 2, y - tall, 1, tall, 0x000000, 0.4);
      rect(ctx, x, y - Math.floor(tall / 2), 3, 1, 0x6a7090);
      lit(x + 1, y - tall - 1, 1, 1, 0xff2a3a);
    } else if (kind < 0.92) {
      // satellite dish
      const p = place(7, 7);
      if (!p) continue;
      const [x, y] = p;
      for (let yy = 0; yy < 7; yy++)
        for (let xx = 0; xx < 7; xx++) {
          const d = Math.hypot(xx - 3, yy - 3);
          if (d <= 3.3) rect(ctx, x + xx, y + yy, 1, 1, d > 2.4 ? 0x9aa0b8 : 0xc8cee0);
        }
      rect(ctx, x + 3, y + 3, 1, 1, 0x3a3d50);
      rect(ctx, x + 2, y + 7, 3, 1, 0x000000, 0.4);
    } else if (b.kind === 'factory') {
      const p = place(18, 5);
      if (!p) continue;
      const [x, y] = p;
      rect(ctx, x, y, 18, 5, 0x1a2a40);
      for (let xx = 0; xx < 18; xx += 4) rect(ctx, x + xx, y, 1, 5, 0x5a6078);
      lit(x + 1, y + 1, 2, 3, 0x2a4a6a);
    } else {
      const y = 6 + Math.floor(rng() * (h - 12));
      const len = Math.floor(w * (0.3 + rng() * 0.4));
      rect(ctx, 4, y + 1, len, 2, 0x000000, 0.35);
      rect(ctx, 4, y, len, 2, 0x4a4e62);
      rect(ctx, 4, y, len, 1, 0x6a7090);
    }
  }
  if (b.kind === 'factory') {
    for (let s = 0; s < 1 + (w > 96 ? 1 : 0); s++) {
      const p = place(9, 9);
      if (!p) continue;
      const [x, y] = p;
      rect(ctx, x + 2, y + 2, 9, 9, 0x000000, 0.4);
      for (let yy = 0; yy < 9; yy++)
        for (let xx = 0; xx < 9; xx++) {
          const d = Math.hypot(xx - 4, yy - 4);
          if (d <= 4.4) rect(ctx, x + xx, y + yy, 1, 1, d > 3.2 ? (xx < 4 ? 0x8a7a66 : 0x5a4c3e) : 0x080606);
        }
    }
  }

  // ---------------- damage overlays (separate rng so the base looks identical across stages)
  if (stage >= 1) {
    const drng = rngFrom(b.id * 977 + 13);
    const cracks = 2 + Math.floor(area / 2500);
    for (let k = 0; k < cracks; k++) {
      let x = Math.floor(drng() * w);
      let y = Math.floor(drng() * (h + H));
      const len = 10 + Math.floor(drng() * 24);
      for (let s = 0; s < len; s++) {
        rect(ctx, x, y, 1, 1, 0x07060a);
        if (drng() < 0.3) rect(ctx, x + 1, y, 1, 1, shade(st.wallHi, 1.1), 0.6);
        x += drng() < 0.5 ? (drng() < 0.5 ? -1 : 1) : 0;
        y += 1;
      }
    }
    // broken windows go dark
    const img = lctx.getImageData(0, 0, w, h + H);
    for (let k = 0; k < 18 + area / 300; k++) {
      const x = Math.floor(drng() * w);
      const y = fy + Math.floor(drng() * H);
      const i = (y * w + x) * 4;
      if (img.data[i + 3] > 0) {
        rect(ctx, x - 1, y - 1, 4, 4, 0x07060a);
        rect(lctx, x - 1, y - 1, 4, 4, 0x000000);
        lctx.clearRect(x - 1, y - 1, 4, 4);
        rect(ctx, x, y, 1, 1, 0xc8d0e0);
      }
    }
  }
  if (stage >= 2) {
    const drng = rngFrom(b.id * 433 + 71);
    // soot plumes rising from the facade over the roof
    const plumes = 2 + Math.floor(w / 40);
    for (let k = 0; k < plumes; k++) {
      const px = Math.floor(drng() * w);
      const py = fy + Math.floor(H * (0.3 + drng() * 0.6));
      const ph = 10 + Math.floor(drng() * 22);
      for (let yy = 0; yy < ph; yy++) {
        const half = 2 + Math.floor((yy / ph) * 5);
        for (let xx = -half; xx <= half; xx++) {
          if (hash2(px + xx, py - yy, 5) < 0.75) rect(ctx, px + xx, py - yy, 1, 1, 0x0a0808, 0.55 + 0.4 * (1 - yy / ph));
        }
      }
      fires.push([px, py + 3]);
      // fire window at the plume source
      const fc = [0xff7a1a, 0xffb030, 0xff3a1a][k % 3];
      lit(px - 2, py, 5, 4, fc);
      rect(ctx, px - 1, py + 1, 3, 2, 0xfff0a0);
      rect(lctx, px - 1, py + 1, 3, 2, 0xfff0a0);
    }
    // roof burn holes: ragged black craters with glowing edges
    for (let k = 0; k < 2 + Math.floor(area / 3000); k++) {
      const cx = 8 + Math.floor(drng() * (w - 16));
      const cy = 8 + Math.floor(drng() * (h - 16));
      const r = 3 + drng() * 5;
      fires.push([cx, cy + 2]);
      for (let yy = -r - 2; yy <= r + 2; yy++)
        for (let xx = -r - 2; xx <= r + 2; xx++) {
          const ang = Math.atan2(yy, xx);
          const rr = r * (0.7 + 0.45 * hash2(Math.floor((ang + 4) * 2.5), k, b.id));
          const d = Math.hypot(xx, yy * 1.2);
          if (d > rr + 2) continue;
          if (d > rr) {
            if (hash2(xx, yy, b.id + k) < 0.5) rect(ctx, cx + xx, cy + yy, 1, 1, 0x100a08, 0.8);
          } else if (d > rr - 1.2) {
            const ember = hash2(xx, yy, k) < 0.6;
            const col = ember ? 0xff6a1a : 0x2a1408;
            rect(ctx, cx + xx, cy + yy, 1, 1, col);
            if (ember) rect(lctx, cx + xx, cy + yy, 1, 1, col);
          } else rect(ctx, cx + xx, cy + yy, 1, 1, hash2(xx, yy, 3) < 0.1 ? 0x3a1a0a : 0x060404);
        }
    }
    // general scorch darkening
    ctx.globalCompositeOperation = 'source-atop';
    rect(ctx, 0, 0, w, h + H, 0x100808, 0.28);
    ctx.globalCompositeOperation = 'source-over';
  }

  // bloom from lit pixels
  const bloom = blurInto(lights, 2);
  return { canvas, bloom, fires };
}

/** Collapsed building: debris pile over the footprint, rising RUBBLE_RISE above its north edge. */
export function drawRubble(b: Building): HTMLCanvasElement {
  const st = BUILDING_STYLES[b.style % BUILDING_STYLES.length];
  const w = b.w;
  const R = RUBBLE_RISE;
  const h = b.h + R;
  const [c, ctx] = makeCanvas(w, h);
  const rng = rngFrom(b.id * 101 + 7);
  // scorched foundation slab
  const px = pixelBuf(ctx, 0, 0, w, h);
  for (let y = R; y < h; y++)
    for (let x = 0; x < w; x++) {
      const n = hash2(x, y, b.id);
      const v = n < 0.5 ? 0x15131a : n < 0.8 ? 0x1c1a22 : 0x24212b;
      px.set(x, y, v);
    }
  // heaps: shaded mounds of broken slabs; bigger toward the middle
  const heaps = 3 + Math.floor((w * b.h) / 1400);
  const mounds: [number, number, number, number][] = [];
  for (let k = 0; k < heaps; k++) {
    const rx = 10 + rng() * Math.min(34, w / 3);
    const ry = rx * (0.55 + rng() * 0.2);
    const cx = rx * 0.7 + rng() * (w - rx * 1.4);
    const cy = R + ry * 0.6 + rng() * Math.max(1, b.h - ry * 1.2);
    mounds.push([cx, cy, rx, ry]);
  }
  mounds.sort((a, b2) => a[1] - b2[1]);
  for (const [cx, cy, rx, ry] of mounds) {
    const hgt = Math.min(R, ry * 0.9);
    for (let y = Math.floor(cy - ry - hgt); y <= cy + ry; y++)
      for (let x = Math.floor(cx - rx); x <= cx + rx; x++) {
        if (x < 0 || x >= w || y < 0 || y >= h) continue;
        const dx = (x - cx) / rx;
        const lift = (1 - Math.min(1, dx * dx)) * hgt; // dome profile
        const dy = (y - cy + lift * (1 - Math.abs(dx))) / ry;
        if (dx * dx + dy * dy > 1) continue;
        const n = hash2(x >> 1, y >> 1, b.id + 5);
        // light from the north-west: upper-left faces brighter
        const lightf = 0.55 + 0.45 * (-dx * 0.5 - dy * 0.7 + 0.6);
        let base = n < 0.4 ? st.wall : n < 0.65 ? st.roof : n < 0.8 ? 0x4a4854 : st.wallHi;
        base = shade(base, Math.max(0.35, Math.min(1.25, lightf)));
        if (hash2(x, y, b.id + 9) < 0.08) base = 0x0a0808; // gaps between chunks
        px.set(x, y, base);
      }
  }
  px.flush();
  // loose slabs with a lit edge
  for (let k = 0; k < (w * b.h) / 60; k++) {
    const x = Math.floor(rng() * (w - 4));
    const y = R - 4 + Math.floor(rng() * (b.h + 2));
    const cw = 2 + Math.floor(rng() * 5);
    const ch = 2 + Math.floor(rng() * 3);
    const col = rng() < 0.45 ? st.wall : rng() < 0.5 ? st.roofHi : 0x5a5866;
    rect(ctx, x + 1, y + 1, cw, ch, 0x000000, 0.5);
    rect(ctx, x, y, cw, ch, col);
    rect(ctx, x, y, cw, 1, shade(col, 1.3));
  }
  // surviving wall stubs along the street side
  for (let x = 0; x < w; x++) {
    const stub = Math.max(0, Math.round(4 + Math.sin(x * 0.4 + b.id) * 3 + Math.sin(x * 0.13) * 2 - (hash2(x, 1, b.id) < 0.2 ? 4 : 0)));
    for (let k = 0; k < stub; k++) rect(ctx, x, h - 1 - k, 1, 1, k === stub - 1 ? st.trim : shade(st.wall, 0.75 - k * 0.03));
  }
  // rebar, glass glints, embers
  for (let k = 0; k < w / 5; k++) {
    const x = Math.floor(rng() * (w - 6));
    const y = R + Math.floor(rng() * (b.h - 4));
    const len = 3 + Math.floor(rng() * 7);
    const dir = rng() < 0.5 ? 1 : -1;
    for (let s = 0; s < len; s++) rect(ctx, x + s, y - Math.floor(s * 0.6) * dir, 1, 1, s === len - 1 ? 0xb07a52 : 0x7a4a30);
  }
  for (let k = 0; k < w / 2.5; k++) {
    const x = Math.floor(rng() * w);
    const y = R - 6 + Math.floor(rng() * (b.h + 6));
    const r = rng();
    rect(ctx, x, y, 1, 1, r < 0.4 ? 0x9fd8ff : r < 0.75 ? 0xff7a2a : 0xffd27a);
  }
  return c;
}

// ---------------------------------------------------------------- neon signs

export interface SignArt {
  board: HTMLCanvasElement;
  glow: HTMLCanvasElement;
  glowPad: number;
  /** world position of the board's top-left */
  x: number;
  y: number;
  /** where the sign's light spills onto the ground */
  spillX: number;
  spillY: number;
}

export const SIGN_FONT = '10px Galmuri9';

export function drawSign(b: Building): SignArt | null {
  const s = b.sign;
  if (!s) return null;
  const chars = [...s.text];
  // long names do not fit a hanging blade sign: they go on the facade instead
  const side = (s.side === 'e' || s.side === 'w') && chars.length > 5 ? 's' : s.side;
  const vertical = side === 'e' || side === 'w';
  const [mc, mctx] = makeCanvas(8, 8);
  void mc;
  mctx.font = SIGN_FONT;
  const lineH = 11;
  let bw: number;
  let bh: number;
  if (vertical) {
    const cw = Math.max(...chars.map((ch) => Math.ceil(mctx.measureText(ch).width)));
    bw = cw + 6;
    bh = chars.length * lineH + 5;
  } else {
    bw = Math.ceil(mctx.measureText(s.text).width) + 8;
    bh = 15;
  }
  bw = Math.min(bw, vertical ? 24 : Math.max(24, b.w + 10));
  const [board, ctx] = makeCanvas(bw, bh);
  const [lit, lctx] = makeCanvas(bw, bh);
  const col = s.color;
  rect(ctx, 0, 0, bw, bh, 0x0a0812);
  rect(ctx, 1, 1, bw - 2, bh - 2, 0x14101e);
  // neon frame
  for (const c2 of [ctx, lctx]) {
    c2.fillStyle = hex(shade(col, 0.9));
    c2.fillRect(1, 1, bw - 2, 1);
    c2.fillRect(1, bh - 2, bw - 2, 1);
    c2.fillRect(1, 1, 1, bh - 2);
    c2.fillRect(bw - 2, 1, 1, bh - 2);
  }
  // text: render, then threshold alpha for crisp pixels
  const [tc, tctx] = makeCanvas(bw, bh);
  tctx.font = SIGN_FONT;
  tctx.textBaseline = 'top';
  tctx.fillStyle = hex(mix(col, 0xffffff, 0.55));
  if (vertical) {
    chars.forEach((ch, i) => {
      const cw = tctx.measureText(ch).width;
      tctx.fillText(ch, Math.round((bw - cw) / 2), 3 + i * lineH);
    });
  } else {
    tctx.fillText(s.text, 4, 2);
  }
  const ti = tctx.getImageData(0, 0, bw, bh);
  for (let i = 3; i < ti.data.length; i += 4) ti.data[i] = ti.data[i] > 110 ? 255 : 0;
  tctx.putImageData(ti, 0, 0);
  ctx.drawImage(tc, 0, 0);
  lctx.drawImage(tc, 0, 0);
  // colour the glow source with the sign colour
  lctx.globalCompositeOperation = 'source-atop';
  rect(lctx, 0, 0, bw, bh, col, 0.65);
  const glow = blurInto(lit, 3);

  const H = buildingHeight(b);
  const facadeTop = b.y + b.h - H;
  let x: number;
  let y: number;
  let spillX = b.x + b.w / 2;
  let spillY = b.y + b.h + 14;
  if (side === 's') {
    x = Math.round(b.x + b.w / 2 - bw / 2);
    y = b.kind === 'shop' ? b.y + b.h - FLOOR_H - bh + 1 : Math.round(facadeTop + 6 + Math.min(H - bh - 12, FLOOR_H));
  } else if (side === 'n') {
    x = Math.round(b.x + b.w / 2 - bw / 2);
    y = b.y - H - bh + 4;
    spillY = b.y + b.h + 8;
  } else if (side === 'e') {
    x = b.x + b.w - Math.floor(bw / 2);
    y = Math.round(facadeTop + 2);
    spillX = b.x + b.w + 10;
    spillY = Math.min(b.y + b.h + 6, y + bh + 20);
  } else {
    x = b.x - Math.ceil(bw / 2);
    y = Math.round(facadeTop + 2);
    spillX = b.x - 10;
    spillY = Math.min(b.y + b.h + 6, y + bh + 20);
  }
  return { board, glow, glowPad: bloomPad(glow), x, y, spillX, spillY };
}
