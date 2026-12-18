// Pre-renders the whole city floor (2048x2048, 1 texel = 1 world unit) into one canvas:
// asphalt with grit and puddles, lane markings and crosswalks, sidewalk pavers with curbs, plaza
// tiles, park grass, grimy alleys and depot yards with hazard paint.
import { TILE } from '../../../shared/constants.ts';
import { Ground, type CityMap } from '../../../shared/map.ts';
import { hash2, makeCanvas } from './pixel.ts';

function vnoise(x: number, y: number, cell: number, seed: number): number {
  const gx = Math.floor(x / cell);
  const gy = Math.floor(y / cell);
  const fx = x / cell - gx;
  const fy = y / cell - gy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = hash2(gx, gy, seed);
  const b = hash2(gx + 1, gy, seed);
  const c = hash2(gx, gy + 1, seed);
  const d = hash2(gx + 1, gy + 1, seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => v / 16);

export function drawGround(map: CityMap): HTMLCanvasElement {
  const W = map.width;
  const H = map.height;
  const cols = map.cols;
  const rows = map.rows;
  const [canvas, ctx] = makeCanvas(W, H);
  const img = ctx.createImageData(W, H);
  const buf = new Uint32Array(img.data.buffer);
  const seed = map.seed & 0xffff;

  const under = new Uint8Array(cols * rows);
  for (const b of map.buildings)
    for (let ty = b.y / TILE; ty < (b.y + b.h) / TILE; ty++) for (let tx = b.x / TILE; tx < (b.x + b.w) / TILE; tx++) under[ty * cols + tx] = 1;

  const vIdx = new Int16Array(cols).fill(-1);
  map.roadsV.forEach((r, i) => {
    for (let x = r.a; x < r.b; x++) vIdx[x] = i;
  });
  const hIdx = new Int16Array(rows).fill(-1);
  map.roadsH.forEach((r, i) => {
    for (let y = r.a; y < r.b; y++) hIdx[y] = i;
  });
  const g = (tx: number, ty: number) => (tx < 0 || ty < 0 || tx >= cols || ty >= rows ? Ground.ROAD : map.ground[ty * cols + tx]);

  const put = (x: number, y: number, r: number, gg: number, b: number) => {
    buf[y * W + x] = 0xff000000 | (clamp8(b) << 16) | (clamp8(gg) << 8) | clamp8(r);
  };

  for (let ty = 0; ty < rows; ty++) {
    for (let tx = 0; tx < cols; tx++) {
      const t = map.ground[ty * cols + tx];
      const x0 = tx * TILE;
      const y0 = ty * TILE;
      const nN = g(tx, ty - 1);
      const nS = g(tx, ty + 1);
      const nW = g(tx - 1, ty);
      const nE = g(tx + 1, ty);

      if (t === Ground.ROAD) {
        const vi = vIdx[tx];
        const hi = hIdx[ty];
        const inter = vi >= 0 && hi >= 0;
        const vr = vi >= 0 ? map.roadsV[vi] : null;
        const hr = hi >= 0 ? map.roadsH[hi] : null;
        // crosswalk: road tile directly outside an intersection
        const cwV = vr && !hr && (hIdx[ty + 1] >= 0 || hIdx[ty - 1] >= 0) && ty > 0 && ty < rows - 1; // crossing a vertical road
        const cwH = hr && !vr && (vIdx[tx + 1] >= 0 || vIdx[tx - 1] >= 0) && tx > 0 && tx < cols - 1;
        for (let py = 0; py < TILE; py++)
          for (let px = 0; px < TILE; px++) {
            const wx = x0 + px;
            const wy = y0 + py;
            const n = hash2(wx, wy, seed);
            const patch = vnoise(wx, wy, 40, seed + 1);
            let v = 25 + n * 9 + (patch > 0.62 ? 5 : patch < 0.3 ? -3 : 0);
            let r = v * 0.95;
            let gg = v * 0.93;
            let b = v * 1.22;
            if (n > 0.985) {
              r += 22;
              gg += 20;
              b += 24;
            } // grit
            // tyre-worn lanes: slightly darker bands
            let mark = 0; // 1 white, 2 yellow
            if (vr && !inter) {
              const ax = vr.a * TILE;
              const bx = vr.b * TILE;
              const w = vr.b - vr.a;
              const cx = (ax + bx) / 2;
              const lx = wx - ax;
              const rx = bx - 1 - wx;
              if (w >= 6) {
                if (wx === Math.floor(cx) - 2 || wx === Math.floor(cx) + 1) mark = 2;
                if ((wx === Math.floor(ax + (cx - ax) / 2) || wx === Math.floor(cx + (bx - cx) / 2)) && wy % 24 < 10) mark = 1;
              } else if (w >= 4) {
                if ((wx === Math.floor(cx) - 1 || wx === Math.floor(cx)) && wy % 24 < 12) mark = 1;
              }
              if ((lx === 3 && vr.a > 0) || (rx === 3 && vr.b < cols)) mark = mark || 3;
            }
            if (hr && !inter) {
              const ay = hr.a * TILE;
              const by = hr.b * TILE;
              const w = hr.b - hr.a;
              const cy = (ay + by) / 2;
              const ly = wy - ay;
              const ry = by - 1 - wy;
              if (w >= 6) {
                if (wy === Math.floor(cy) - 2 || wy === Math.floor(cy) + 1) mark = 2;
                if ((wy === Math.floor(ay + (cy - ay) / 2) || wy === Math.floor(cy + (by - cy) / 2)) && wx % 24 < 10) mark = 1;
              } else if (w >= 4) {
                if ((wy === Math.floor(cy) - 1 || wy === Math.floor(cy)) && wx % 24 < 12) mark = 1;
              }
              if ((ly === 3 && hr.a > 0) || (ry === 3 && hr.b < rows)) mark = mark || 3;
            }
            if (cwV && vr) {
              const lx = wx - vr.a * TILE;
              const span = (vr.b - vr.a) * TILE;
              if (py >= 3 && py <= 12 && lx >= 2 && lx < span - 2 && lx % 6 < 3) mark = 4;
              else mark = 0;
            }
            if (cwH && hr) {
              const ly = wy - hr.a * TILE;
              const span = (hr.b - hr.a) * TILE;
              if (px >= 3 && px <= 12 && ly >= 2 && ly < span - 2 && ly % 6 < 3) mark = 4;
              else mark = 0;
            }
            if (mark) {
              const worn = hash2(wx, wy, seed + 9) < 0.22 ? 0.55 : 1;
              if (mark === 1) {
                r = gg = b = 150 * worn;
                b += 10;
              } else if (mark === 2) {
                r = 190 * worn;
                gg = 150 * worn;
                b = 40 * worn;
              } else if (mark === 3) {
                r = gg = 70 * worn;
                b = 84 * worn;
              } else {
                r = gg = 165 * worn;
                b = 175 * worn;
              }
            }
            // manhole on intersections
            if (inter) {
              const mx = (vr!.a + vr!.b) * 8 + 9;
              const my = (hr!.a + hr!.b) * 8 - 13;
              const d = Math.hypot(wx - mx, wy - my);
              if (d < 5) {
                const ring = d > 4 ? 0.6 : (wx + wy) % 3 === 0 ? 0.85 : 1.2;
                r = 34 * ring;
                gg = 34 * ring;
                b = 42 * ring;
              }
            }
            // rain puddles reflect the neon sky
            const pud = vnoise(wx, wy, 22, seed + 2) + vnoise(wx, wy, 7, seed + 3) * 0.25;
            if (pud > 0.86 && !mark) {
              r = 16;
              gg = 20;
              b = 36;
              const s = hash2(wx, wy, seed + 4);
              if (s < 0.006) {
                r = 255;
                gg = 80;
                b = 190;
              } else if (s < 0.012) {
                r = 60;
                gg = 220;
                b = 255;
              } else if (pud < 0.88) {
                r = 38;
                gg = 44;
                b = 70;
              }
            }
            put(wx, wy, r, gg, b);
          }
        continue;
      }

      if (t === Ground.SIDEWALK) {
        for (let py = 0; py < TILE; py++)
          for (let px = 0; px < TILE; px++) {
            const wx = x0 + px;
            const wy = y0 + py;
            const pv = hash2(wx >> 3, wy >> 3, seed + 5);
            let v = 44 + pv * 10 + hash2(wx, wy, seed) * 6;
            let r = v * 0.92;
            let gg = v * 0.9;
            let b = v * 1.18;
            if (wx % 8 === 0 || wy % 8 === 0) {
              r *= 0.62;
              gg *= 0.62;
              b *= 0.66;
            }
            if (pv > 0.93) {
              r *= 0.8;
              gg *= 0.8;
              b *= 0.8;
            }
            // curbs toward the road: bright top edge + dark lip
            const curbN = nN === Ground.ROAD && py <= 1;
            const curbS = nS === Ground.ROAD && py >= TILE - 2;
            const curbW = nW === Ground.ROAD && px <= 1;
            const curbE = nE === Ground.ROAD && px >= TILE - 2;
            if (curbN || curbS || curbW || curbE) {
              const outer = (curbN && py === 0) || (curbS && py === TILE - 1) || (curbW && px === 0) || (curbE && px === TILE - 1);
              if (outer) {
                r = 22;
                gg = 20;
                b = 30;
              } else {
                const stripe = ((wx + wy) >> 3) % 2 === 0 && hash2(tx, ty, seed + 6) < 0.15;
                r = stripe ? 180 : 86;
                gg = stripe ? 150 : 84;
                b = stripe ? 40 : 102;
              }
            }
            const pud = vnoise(wx, wy, 18, seed + 7);
            if (pud > 0.88 && !(curbN || curbS || curbW || curbE)) {
              r = r * 0.55;
              gg = gg * 0.6;
              b = b * 0.85 + 8;
            }
            put(wx, wy, r, gg, b);
          }
        continue;
      }

      if (t === Ground.PLAZA) {
        for (let py = 0; py < TILE; py++)
          for (let px = 0; px < TILE; px++) {
            const wx = x0 + px;
            const wy = y0 + py;
            const chk = ((wx >> 4) + (wy >> 4)) & 1;
            let v = (chk ? 46 : 38) + hash2(wx, wy, seed) * 5;
            let r = v * 0.95;
            let gg = v * 0.86;
            let b = v * 1.3;
            if (px === 0 || py === 0) {
              r *= 0.6;
              gg *= 0.6;
              b *= 0.65;
            }
            // inlaid light lines every 64 units
            if ((wx % 64 === 32 || wy % 64 === 32) && (px !== 0 && py !== 0)) {
              r = 40;
              gg = 92;
              b = 120;
            }
            if (wx % 64 === 32 && wy % 64 === 32) {
              r = 140;
              gg = 255;
              b = 255;
            }
            put(wx, wy, r, gg, b);
          }
        continue;
      }

      if (t === Ground.PARK) {
        for (let py = 0; py < TILE; py++)
          for (let px = 0; px < TILE; px++) {
            const wx = x0 + px;
            const wy = y0 + py;
            const n = hash2(wx, wy, seed);
            const lo = vnoise(wx, wy, 12, seed + 8);
            let r = 18 + lo * 8;
            let gg = 40 + lo * 20 + n * 6;
            let b = 30 + lo * 8;
            if (n > 0.93) {
              r += 5;
              gg += 12;
              b += 5;
            } else if (n < 0.08) {
              r -= 6;
              gg -= 12;
              b -= 6;
            }
            if (n > 0.996) {
              const c = hash2(wx, wy, seed + 1) < 0.5;
              r = c ? 255 : 120;
              gg = c ? 110 : 240;
              b = c ? 200 : 255;
            }
            // hedge border next to other ground
            const edge = (nN !== Ground.PARK && py < 2) || (nS !== Ground.PARK && py > 13) || (nW !== Ground.PARK && px < 2) || (nE !== Ground.PARK && px > 13);
            if (edge) {
              r = 14 + n * 6;
              gg = 30 + n * 12;
              b = 24 + n * 4;
            }
            put(wx, wy, r, gg, b);
          }
        continue;
      }

      if (t === Ground.ALLEY) {
        const vertical = nN === Ground.ALLEY || nS === Ground.ALLEY || (nW === Ground.LOT && nE === Ground.LOT);
        for (let py = 0; py < TILE; py++)
          for (let px = 0; px < TILE; px++) {
            const wx = x0 + px;
            const wy = y0 + py;
            const n = hash2(wx, wy, seed);
            const grime = vnoise(wx, wy, 9, seed + 10);
            let v = 22 + n * 7 - grime * 8;
            let r = v * 1.0;
            let gg = v * 0.92;
            let b = v * 1.15;
            const along = vertical ? px : py;
            if (along === 7 || along === 8) {
              r *= 0.6;
              gg *= 0.6;
              b *= 0.7;
              if ((vertical ? wy : wx) % 6 === 0) {
                r = 40;
                gg = 40;
                b = 48;
              }
            }
            if (n > 0.975) {
              const k = hash2(wx, wy, seed + 11);
              r = k < 0.3 ? 90 : 60;
              gg = k < 0.6 ? 70 : 50;
              b = 50 + k * 60;
            }
            const pud = vnoise(wx, wy, 10, seed + 12);
            if (pud > 0.8) {
              r = 14;
              gg = 16;
              b = 30;
              if (n < 0.02) {
                r = 255;
                gg = 60;
                b = 170;
              }
            }
            put(wx, wy, r, gg, b);
          }
        continue;
      }

      // LOT: under a building (foundation) or a depot yard
      const isUnder = under[ty * cols + tx] === 1;
      for (let py = 0; py < TILE; py++)
        for (let px = 0; px < TILE; px++) {
          const wx = x0 + px;
          const wy = y0 + py;
          const n = hash2(wx, wy, seed);
          if (isUnder) {
            const v = 18 + n * 6;
            put(wx, wy, v, v * 0.95, v * 1.15);
            continue;
          }
          const slab = hash2(wx >> 5, wy >> 5, seed + 13);
          let v = 36 + slab * 8 + n * 6;
          let r = v * 0.98;
          let gg = v * 0.95;
          let b = v * 1.08;
          if (wx % 32 === 0 || wy % 32 === 0) {
            r *= 0.6;
            gg *= 0.6;
            b *= 0.6;
          }
          const oil = vnoise(wx, wy, 14, seed + 14);
          if (oil > 0.8) {
            const k = BAYER[(wy & 3) * 4 + (wx & 3)];
            if (oil - 0.8 > k * 0.1) {
              r = 16;
              gg = 15;
              b = 20;
            }
          }
          // hazard band along the yard edge
          const nb = (dx: number, dy: number) => {
            const gt = g(tx + dx, ty + dy);
            return gt !== Ground.LOT || under[(ty + dy) * cols + (tx + dx)] === 1;
          };
          const band = (nb(0, -1) && py < 3) || (nb(0, 1) && py > 12) || (nb(-1, 0) && px < 3) || (nb(1, 0) && px > 12);
          if (band) {
            const st = ((wx + wy) >> 2) & 1;
            r = st ? 200 : 24;
            gg = st ? 160 : 22;
            b = st ? 30 : 26;
            if (n < 0.2) {
              r *= 0.6;
              gg *= 0.6;
              b *= 0.6;
            }
          }
          put(wx, wy, r, gg, b);
        }
    }
  }
  // contact shadows around building bases (ambient occlusion on the street)
  const darken = (x: number, y: number, f: number) => {
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    const i = y * W + x;
    const c = buf[i];
    const r = (c & 255) * f;
    const gg = ((c >> 8) & 255) * f;
    const b = ((c >> 16) & 255) * f;
    buf[i] = 0xff000000 | (clamp8(b) << 16) | (clamp8(gg) << 8) | clamp8(r);
  };
  for (const bd of map.buildings) {
    for (let k = 0; k < 6; k++) {
      const f = 0.45 + k * 0.09;
      for (let x = bd.x - 2; x < bd.x + bd.w + 2 + k; x++) darken(x, bd.y + bd.h + k, f);
      for (let y = bd.y; y < bd.y + bd.h + k; y++) {
        darken(bd.x + bd.w + k, y, f);
        if (k < 3) darken(bd.x - 1 - k, y, 0.6 + k * 0.12);
      }
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

function clamp8(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v | 0;
}
