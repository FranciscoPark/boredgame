// Minimap: cached base layer (ground + buildings by damage stage) + live entities drawn on top.
import type { CityMap } from '../../../shared/map.ts';
import { Ground, buildingStage } from '../../../shared/map.ts';
import type { RenderState } from '../contracts.ts';
import { PLAYER_COLORS } from '../../../shared/constants.ts';
import { hex } from './dom.ts';

const PX = 2; // base layer pixels per tile

const GROUND_COLORS: Record<number, string> = {
  [Ground.ROAD]: '#1a1830',
  [Ground.SIDEWALK]: '#2b2846',
  [Ground.PLAZA]: '#302a4a',
  [Ground.PARK]: '#16382a',
  [Ground.LOT]: '#12101e',
  [Ground.ALLEY]: '#1e1b30',
};

const BUILDING_FILL = ['#3a3566', '#4a3a5e', '#6a3a32', '#0c0a12'];
const BUILDING_EDGE = ['#7d74d8', '#b07ad0', '#ff7a3a', '#2a2430'];

export class Minimap {
  readonly base: HTMLCanvasElement = document.createElement('canvas');
  private map: CityMap | null = null;
  dirty = true;

  setMap(map: CityMap): void {
    this.map = map;
    this.dirty = true;
  }

  rebuild(destr: Map<number, number>): void {
    const map = this.map;
    if (!map) return;
    this.dirty = false;
    const c = this.base;
    c.width = map.cols * PX;
    c.height = map.rows * PX;
    const g = c.getContext('2d')!;
    for (let ty = 0; ty < map.rows; ty++) {
      let run = 0;
      let prev = -1;
      for (let tx = 0; tx <= map.cols; tx++) {
        const v = tx < map.cols ? map.ground[ty * map.cols + tx] : -2;
        if (v !== prev) {
          if (prev >= 0) {
            g.fillStyle = GROUND_COLORS[prev] ?? '#111';
            g.fillRect((tx - run) * PX, ty * PX, run * PX, PX);
          }
          prev = v;
          run = 1;
        } else run++;
      }
    }
    // road centre lines (subtle)
    g.fillStyle = 'rgba(255,210,63,0.12)';
    for (const r of map.roadsV) if (r.b - r.a >= 4) g.fillRect(((r.a + r.b) / 2) * PX - 0.5, 0, 1, c.height);
    for (const r of map.roadsH) if (r.b - r.a >= 4) g.fillRect(0, ((r.a + r.b) / 2) * PX - 0.5, c.width, 1);
    const s = PX / 16;
    for (const b of map.buildings) {
      const hp = destr.get(b.id) ?? b.maxHp;
      const st = buildingStage(hp, b.maxHp);
      g.fillStyle = BUILDING_FILL[st];
      g.fillRect(b.x * s, b.y * s, b.w * s, b.h * s);
      g.strokeStyle = BUILDING_EDGE[st];
      g.lineWidth = 1;
      g.strokeRect(b.x * s + 0.5, b.y * s + 0.5, b.w * s - 1, b.h * s - 1);
      if (st === 3) {
        // rubble speckle
        g.fillStyle = '#3a3440';
        for (let i = 0; i < (b.w * b.h) / 400; i++) g.fillRect(b.x * s + Math.random() * b.w * s, b.y * s + Math.random() * b.h * s, 1, 1);
      } else if (b.sign && st === 0) {
        g.fillStyle = hex(b.sign.color);
        g.fillRect(b.x * s + 1, b.y * s + 1, 2, 1);
      }
    }
  }

  /** Draw the full map scaled into `cv`. */
  draw(cv: HTMLCanvasElement, rs: RenderState, myId: string, t: number, big: boolean, bounty = ''): void {
    const map = this.map;
    const g = cv.getContext('2d');
    if (!map || !g) return;
    const W = cv.width;
    const H = cv.height;
    g.imageSmoothingEnabled = false;
    g.clearRect(0, 0, W, H);
    g.drawImage(this.base, 0, 0, W, H);
    const sx = W / map.width;
    const sy = H / map.height;
    const u = big ? 1.6 : 1; // marker scale

    // vehicles
    for (const v of rs.vehicles) {
      g.save();
      g.translate(v.x * sx, v.y * sy);
      g.rotate(v.angle);
      g.fillStyle = v.cond === 'wreck' ? '#3a3a40' : v.cond === 'burning' ? (t % 300 < 150 ? '#ff7a1a' : '#ffd23f') : '#d8d8f0';
      const L = (v.kind === 'truck' ? 6 : v.kind === 'bike' ? 3.5 : 5) * u;
      g.fillRect(-L / 2, -1.5 * u, L, 3 * u);
      g.restore();
    }
    // hostile robots
    for (const n of rs.npcs) {
      if (n.mode === 'dead') continue;
      if (n.kind === 'civ') {
        if (!big) continue;
        g.fillStyle = 'rgba(200,200,220,0.5)';
        g.fillRect(n.x * sx - 1, n.y * sy - 1, 2, 2);
        continue;
      }
      g.fillStyle = n.kind === 'enforcer' ? '#ff2a3a' : '#ff5a6a';
      const r = (n.kind === 'enforcer' ? 2.4 : 1.8) * u;
      g.beginPath();
      g.arc(n.x * sx, n.y * sy, r, 0, Math.PI * 2);
      g.fill();
    }
    // players as arrows
    for (const p of rs.players) {
      const me = p.id === myId;
      const x = p.x * sx;
      const y = p.y * sy;
      const col = hex(PLAYER_COLORS[p.color % PLAYER_COLORS.length]);
      if (me) {
        const pulse = (t % 1200) / 1200;
        g.strokeStyle = `rgba(255,255,255,${0.7 * (1 - pulse)})`;
        g.lineWidth = 1;
        g.beginPath();
        g.arc(x, y, (4 + pulse * 9) * u, 0, Math.PI * 2);
        g.stroke();
      }
      if (p.id === bounty && p.life !== 'dead') {
        // bounty holder: pulsing red target everyone can find
        const pulse = (t % 900) / 900;
        g.strokeStyle = `rgba(255,59,78,${1 - pulse * 0.6})`;
        g.lineWidth = 1.5;
        g.beginPath();
        g.arc(x, y, (5 + pulse * 5) * u, 0, Math.PI * 2);
        g.stroke();
        g.fillStyle = '#ff3b4e';
        g.fillRect(x - 0.5 * u, y - 9 * u, 1 * u, 3 * u);
      }
      if (p.life === 'dead') {
        g.fillStyle = 'rgba(160,160,170,0.7)';
        g.fillRect(x - 1.5, y - 1.5, 3, 3);
        continue;
      }
      g.save();
      g.translate(x, y);
      g.rotate(p.aim);
      const s = (me ? 4.5 : 3.6) * u;
      g.beginPath();
      g.moveTo(s, 0);
      g.lineTo(-s * 0.8, s * 0.7);
      g.lineTo(-s * 0.4, 0);
      g.lineTo(-s * 0.8, -s * 0.7);
      g.closePath();
      g.fillStyle = p.life === 'downed' && t % 500 < 250 ? '#ff3b4e' : col;
      g.fill();
      g.strokeStyle = me ? '#ffffff' : 'rgba(0,0,0,0.8)';
      g.lineWidth = me ? 1.2 : 1;
      g.stroke();
      g.restore();
    }
  }
}
