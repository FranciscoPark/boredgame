// Static-world collision shared by server simulation and client prediction.
// Static = buildings and solid props, each only while its hp > 0, plus the map bounds.
// Owner: orchestrator.
import { BUILDING_ID_MIN, PROP_ID_MIN, PROP_SPECS, type CityMap } from './map.ts';

const CELL = 64;

export interface Hit {
  nx: number; // collision normal (pointing out of the obstacle), last contact this move
  ny: number;
  id: number; // destructible id hit, or -1 for the map edge
}

export interface MoveResult {
  x: number;
  y: number;
  hit: Hit | null;
}

export class CityCollider {
  readonly map: CityMap;
  private cols: number;
  private rows: number;
  private cells: number[][]; // destructible ids per cell
  /** hp lookup; anything with hp <= 0 is ignored. Default: everything alive. */
  hpOf: (id: number) => number = () => 1;

  constructor(map: CityMap) {
    this.map = map;
    this.cols = Math.ceil(map.width / CELL);
    this.rows = Math.ceil(map.height / CELL);
    this.cells = Array.from({ length: this.cols * this.rows }, () => []);
    for (const b of map.buildings) this.insert(b.id, b.x, b.y, b.x + b.w, b.y + b.h);
    for (const p of map.props) {
      const s = PROP_SPECS[p.kind];
      if (!s.solid) continue;
      this.insert(p.id, p.x - s.radius, p.y - s.radius, p.x + s.radius, p.y + s.radius);
    }
  }

  private insert(id: number, x0: number, y0: number, x1: number, y1: number) {
    const cx0 = Math.max(0, Math.floor(x0 / CELL));
    const cy0 = Math.max(0, Math.floor(y0 / CELL));
    const cx1 = Math.min(this.cols - 1, Math.floor((x1 - 0.001) / CELL));
    const cy1 = Math.min(this.rows - 1, Math.floor((y1 - 0.001) / CELL));
    for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) this.cells[cy * this.cols + cx].push(id);
  }

  /** Alive destructible ids whose bounds touch the box. */
  query(x0: number, y0: number, x1: number, y1: number, out: number[] = []): number[] {
    out.length = 0;
    const cx0 = Math.max(0, Math.floor(x0 / CELL));
    const cy0 = Math.max(0, Math.floor(y0 / CELL));
    const cx1 = Math.min(this.cols - 1, Math.floor(x1 / CELL));
    const cy1 = Math.min(this.rows - 1, Math.floor(y1 / CELL));
    for (let cy = cy0; cy <= cy1; cy++)
      for (let cx = cx0; cx <= cx1; cx++)
        for (const id of this.cells[cy * this.cols + cx]) if (!out.includes(id) && this.hpOf(id) > 0) out.push(id);
    return out;
  }

  /** Push a circle out of static obstacles. Returns the corrected position and the last contact. */
  resolveCircle(x: number, y: number, r: number): MoveResult {
    let hit: Hit | null = null;
    const ids = this.query(x - r, y - r, x + r, y + r);
    for (let pass = 0; pass < 2; pass++) {
      for (const id of ids) {
        if (id >= PROP_ID_MIN) {
          const p = this.map.props[id - PROP_ID_MIN];
          const pr = PROP_SPECS[p.kind].radius;
          const dx = x - p.x;
          const dy = y - p.y;
          const d2 = dx * dx + dy * dy;
          const min = r + pr;
          if (d2 < min * min) {
            const d = Math.sqrt(d2) || 0.0001;
            const nx = d2 === 0 ? 1 : dx / d;
            const ny = d2 === 0 ? 0 : dy / d;
            x = p.x + nx * min;
            y = p.y + ny * min;
            hit = { nx, ny, id };
          }
        } else {
          const b = this.map.buildings[id - BUILDING_ID_MIN];
          const cx = Math.max(b.x, Math.min(x, b.x + b.w));
          const cy = Math.max(b.y, Math.min(y, b.y + b.h));
          const dx = x - cx;
          const dy = y - cy;
          const d2 = dx * dx + dy * dy;
          if (d2 < r * r) {
            if (d2 > 0) {
              const d = Math.sqrt(d2);
              x = cx + (dx / d) * r;
              y = cy + (dy / d) * r;
              hit = { nx: dx / d, ny: dy / d, id };
            } else {
              // centre inside the rect: push out along the shortest axis
              const left = x - b.x;
              const right = b.x + b.w - x;
              const top = y - b.y;
              const bottom = b.y + b.h - y;
              const m = Math.min(left, right, top, bottom);
              if (m === left) { x = b.x - r; hit = { nx: -1, ny: 0, id }; }
              else if (m === right) { x = b.x + b.w + r; hit = { nx: 1, ny: 0, id }; }
              else if (m === top) { y = b.y - r; hit = { nx: 0, ny: -1, id }; }
              else { y = b.y + b.h + r; hit = { nx: 0, ny: 1, id }; }
            }
          }
        }
      }
    }
    // map bounds
    const W = this.map.width;
    const H = this.map.height;
    if (x < r) { x = r; hit = { nx: 1, ny: 0, id: -1 }; }
    if (x > W - r) { x = W - r; hit = { nx: -1, ny: 0, id: -1 }; }
    if (y < r) { y = r; hit = { nx: 0, ny: 1, id: -1 }; }
    if (y > H - r) { y = H - r; hit = { nx: 0, ny: -1, id: -1 }; }
    return { x, y, hit };
  }

  /** Move a circle by (dx, dy) with sub-steps so fast movers do not tunnel through thin props. */
  moveCircle(x: number, y: number, r: number, dx: number, dy: number): MoveResult {
    const dist = Math.hypot(dx, dy);
    const steps = Math.max(1, Math.ceil(dist / Math.max(2, r * 0.75)));
    let hit: Hit | null = null;
    for (let i = 0; i < steps; i++) {
      const res = this.resolveCircle(x + dx / steps, y + dy / steps, r);
      x = res.x;
      y = res.y;
      if (res.hit) hit = res.hit;
    }
    return { x, y, hit };
  }

  /** True when the point is inside an alive building (used for line of sight / projectile hits). */
  buildingAt(x: number, y: number): number {
    for (const id of this.query(x, y, x, y)) {
      if (id >= PROP_ID_MIN) continue;
      const b = this.map.buildings[id - BUILDING_ID_MIN];
      if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) return id;
    }
    return 0;
  }

  /** First alive solid destructible a segment touches (radius r around the segment), or 0. */
  raycast(x0: number, y0: number, x1: number, y1: number, r = 0): { id: number; x: number; y: number } | null {
    const len = Math.hypot(x1 - x0, y1 - y0);
    const steps = Math.max(1, Math.ceil(len / 3));
    for (let i = 1; i <= steps; i++) {
      const x = x0 + ((x1 - x0) * i) / steps;
      const y = y0 + ((y1 - y0) * i) / steps;
      for (const id of this.query(x - r, y - r, x + r, y + r)) {
        if (id >= PROP_ID_MIN) {
          const p = this.map.props[id - PROP_ID_MIN];
          const pr = PROP_SPECS[p.kind].radius + r;
          if ((x - p.x) ** 2 + (y - p.y) ** 2 <= pr * pr) return { id, x, y };
        } else {
          const b = this.map.buildings[id - BUILDING_ID_MIN];
          if (x >= b.x - r && x <= b.x + b.w + r && y >= b.y - r && y <= b.y + b.h + r) return { id, x, y };
        }
      }
    }
    return null;
  }
}

export function angleDiff(a: number, b: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
