// Minimap: cached base layer (ground + buildings by damage stage) + live entities drawn on top.
import type { CityMap } from '../../../shared/map.ts';
import { Ground, buildingStage, heliPad } from '../../../shared/map.ts';
import type { RenderState } from '../contracts.ts';
import type { DisasterInfo, PlayerState, ZoneInfo } from '../../../shared/types.ts';
import { PLAYER_COLORS } from '../../../shared/constants.ts';
import { hex } from './dom.ts';
import { fogHidden } from '../weatherState.ts';

const PX = 2; // base layer pixels per tile
const MINI_VIEW = 720; // world units shown across the small minimap (centred on me)
const initial = (name: string) => Array.from(name.trim())[0]?.toUpperCase() ?? '?';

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
  /** City disaster in progress (blackout hides the map; strike zone is drawn). */
  disaster: DisasterInfo | null = null;
  /** Last-minute safe zone (boundary + final circle). */
  zone: ZoneInfo | null = null;
  /** Player ids drawn on the last draw (marker or edge arrow), per canvas kind; read by tests. */
  drawn: { small: string[]; big: string[] } = { small: [], big: [] };

  /** Helipad of the current map. */
  private pad: { x: number; y: number } | null = null;

  setMap(map: CityMap): void {
    this.pad = heliPad(map);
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

  /**
   * Draw into `cv`. Small minimap: a zoomed window centred on me (players stay readable), with edge
   * arrows for players outside it. Big map (M): the whole city with every player's nickname.
   * Players are drawn last, over a dimmed base, so they stand out from the buildings.
   */
  draw(cv: HTMLCanvasElement, rs: RenderState, myId: string, t: number, big: boolean, bounty = ''): void {
    const map = this.map;
    const g = cv.getContext('2d');
    if (!map || !g) return;
    const W = cv.width;
    const H = cv.height;
    g.imageSmoothingEnabled = false;
    g.clearRect(0, 0, W, H);
    const me = rs.players.find((p) => p.id === myId) ?? null;
    const vehOf = (vid: number) => rs.vehicles.find((v) => v.id === vid);
    const posOf = (p: PlayerState) => {
      const v = p.vehicle ? vehOf(p.vehicle) : undefined;
      return v ? { x: v.x, y: v.y } : { x: p.x, y: p.y };
    };
    // view window in world units
    let vw = map.width;
    let vh = map.height;
    let vx = 0;
    let vy = 0;
    if (!big && me) {
      vw = vh = MINI_VIEW;
      const c = posOf(me);
      vx = Math.max(0, Math.min(map.width - vw, c.x - vw / 2));
      vy = Math.max(0, Math.min(map.height - vh, c.y - vh / 2));
    }
    const sx = W / vw;
    const sy = H / vh;
    const X = (x: number) => (x - vx) * sx;
    const Y = (y: number) => (y - vy) * sy;
    const bs = this.base.width / map.width; // base px per world unit
    if (this.disaster?.kind === 'blackout' && this.disaster.phase === 'active') {
      // blackout: the minimap goes dark too
      g.fillStyle = '#05040a';
      g.fillRect(0, 0, W, H);
      g.fillStyle = t % 1000 < 500 ? '#ff3b4e' : '#7a1c28';
      g.font = `bold ${big ? 22 : 12}px Galmuri11, Galmuri9, monospace`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText('정전 · NO SIGNAL', W / 2, H / 2);
      this.drawn[big ? 'big' : 'small'] = rs.players.map((p) => p.id); // (players are hidden on purpose)
      return;
    }
    g.globalAlpha = 0.6; // dim the city so players pop
    g.drawImage(this.base, vx * bs, vy * bs, vw * bs, vh * bs, 0, 0, W, H);
    g.globalAlpha = 1;

    // vehicles
    for (const v of rs.vehicles) {
      if (v.x < vx || v.y < vy || v.x > vx + vw || v.y > vy + vh) continue;
      g.save();
      g.translate(X(v.x), Y(v.y));
      g.rotate(v.angle);
      g.fillStyle = v.cond === 'wreck' ? '#3a3a40' : v.cond === 'burning' ? (t % 300 < 150 ? '#ff7a1a' : '#ffd23f') : '#9a98b8';
      const L = big ? 6 : 7;
      g.fillRect(-L / 2, -1.5, L, 3);
      g.restore();
    }
    // hostile robots
    for (const n of rs.npcs) {
      if (n.mode === 'dead' || n.kind === 'civ') continue;
      if (fogHidden(n.x, n.y)) continue; // lost in the fog
      if (n.x < vx || n.y < vy || n.x > vx + vw || n.y > vy + vh) continue;
      g.fillStyle = '#ff2a3a';
      g.fillRect(X(n.x) - 1.5, Y(n.y) - 1.5, 3, 3);
    }
    // vault buildings: a gold box with a V (dim while refilling)
    for (const vs of rs.vaults ?? []) {
      if (vs.x < vx || vs.y < vy || vs.x > vx + vw || vs.y > vy + vh) continue;
      const px = X(vs.x);
      const py = Y(vs.y);
      const s = big ? 7 : 5;
      g.fillStyle = vs.ready ? '#ffd23f' : '#6a5a2a';
      g.fillRect(px - s, py - s, s * 2, s * 2);
      g.strokeStyle = '#000';
      g.lineWidth = 1.5;
      g.strokeRect(px - s, py - s, s * 2, s * 2);
      if (big) this.label(g, '금고', px, py - s - 8, '#ffd23f', 'bold 12px Galmuri11, Galmuri9, monospace');
      else this.label(g, 'V', px, py + 0.5, '#000', 'bold 8px Galmuri9, monospace', false);
    }
    // orbital strike zone
    const dz = this.disaster;
    if (dz && dz.kind === 'strike' && dz.r > 0) {
      const pulse = (t % 500) / 500;
      g.fillStyle = `rgba(255,59,78,${0.18 + pulse * 0.12})`;
      g.strokeStyle = '#ff3b4e';
      g.lineWidth = 2;
      g.beginPath();
      g.arc(X(dz.x), Y(dz.y), dz.r * sx, 0, Math.PI * 2);
      g.fill();
      g.stroke();
    }
    // last-minute safe zone
    const zz = this.zone;
    if (zz) {
      g.strokeStyle = zz.phase === 'warn' ? '#22e6ff' : '#ff3b4e';
      g.lineWidth = big ? 3 : 2;
      g.beginPath();
      g.arc(X(zz.x), Y(zz.y), zz.r * sx, 0, Math.PI * 2);
      g.stroke();
      g.setLineDash([3, 3]);
      g.strokeStyle = 'rgba(255,255,255,0.7)';
      g.lineWidth = 1;
      g.beginPath();
      g.arc(X(zz.x), Y(zz.y), zz.final * sx, 0, Math.PI * 2);
      g.stroke();
      g.setLineDash([]);
    }
    // pickups (under players): med = green cross, coin = yellow dot, weapon = orange square, power-up = cyan diamond
    const k = big ? 1.25 : 1;
    for (const pk of rs.pickups ?? []) {
      if (pk.x < vx || pk.y < vy || pk.x > vx + vw || pk.y > vy + vh) continue;
      const px = X(pk.x);
      const py = Y(pk.y);
      switch (pk.kind) {
        case 'capsule':
        case 'capsuleDrop': {
          // supply capsule: a big pulsing ring everyone can see
          const pulse = (t % 800) / 800;
          g.strokeStyle = pk.kind === 'capsuleDrop' ? `rgba(255,59,78,${1 - pulse * 0.5})` : `rgba(255,225,74,${1 - pulse * 0.5})`;
          g.lineWidth = 2;
          g.beginPath();
          g.arc(px, py, (5 + pulse * 6) * k, 0, Math.PI * 2);
          g.stroke();
          g.fillStyle = pk.kind === 'capsuleDrop' ? '#ff3b4e' : '#ffe14a';
          g.fillRect(px - 2.5 * k, py - 2.5 * k, 5 * k, 5 * k);
          break;
        }
        case 'med':
          g.fillStyle = '#3dff8a';
          g.fillRect(px - 3 * k, py - 1 * k, 6 * k, 2 * k);
          g.fillRect(px - 1 * k, py - 3 * k, 2 * k, 6 * k);
          break;
        case 'coin': {
          const r = (pk.value ?? 0) >= 50 ? 3.2 : (pk.value ?? 0) >= 20 ? 2.4 : 1.6;
          g.fillStyle = '#ffd23f';
          g.beginPath();
          g.arc(px, py, r * k, 0, Math.PI * 2);
          g.fill();
          break;
        }
        case 'shotgun':
        case 'smg':
        case 'rocket':
          g.fillStyle = '#ff8a1a';
          g.fillRect(px - 2.5 * k, py - 2.5 * k, 5 * k, 5 * k);
          break;
        default:
          g.fillStyle = '#3ae8ff';
          g.beginPath();
          g.moveTo(px, py - 3.5 * k);
          g.lineTo(px + 3 * k, py);
          g.lineTo(px, py + 3.5 * k);
          g.lineTo(px - 3 * k, py);
          g.closePath();
          g.fill();
      }
    }

    // claw helicopter: pad marking + the helicopter (everyone sees it)
    {
      const pad = this.pad;
      if (pad && pad.x >= vx && pad.y >= vy && pad.x <= vx + vw && pad.y <= vy + vh) {
        g.strokeStyle = 'rgba(255,210,63,0.7)';
        g.lineWidth = 1;
        g.beginPath();
        g.arc(X(pad.x), Y(pad.y), big ? 7 : 4, 0, Math.PI * 2);
        g.stroke();
        if (big) this.label(g, 'H', X(pad.x), Y(pad.y) + 0.5, '#ffd23f', 'bold 9px Galmuri9, monospace', false);
      }
      for (const h of rs.helis ?? []) {
        if (h.x < vx || h.y < vy || h.x > vx + vw || h.y > vy + vh) continue;
        const hx = X(h.x);
        const hy = Y(h.y);
        const s = big ? 9 : 6;
        const spin = t / 60;
        g.strokeStyle = h.crash > 0 ? '#ff3b4e' : '#ffd23f';
        g.lineWidth = 2;
        g.beginPath();
        g.moveTo(hx + Math.cos(spin) * s, hy + Math.sin(spin) * s);
        g.lineTo(hx - Math.cos(spin) * s, hy - Math.sin(spin) * s);
        g.moveTo(hx + Math.cos(spin + 1.57) * s, hy + Math.sin(spin + 1.57) * s);
        g.lineTo(hx - Math.cos(spin + 1.57) * s, hy - Math.sin(spin + 1.57) * s);
        g.stroke();
        g.fillStyle = '#ffd23f';
        g.fillRect(hx - 2, hy - 2, 4, 4);
        if (big) this.label(g, h.pilot ? '헬기 (비행 중)' : '헬기', hx, hy - s - 8, '#ffd23f', 'bold 12px Galmuri11, Galmuri9, monospace');
      }
    }
    // players: others first, me, then the bounty ring on top
    const font = big ? 'bold 17px Galmuri11, Galmuri9, monospace' : 'bold 10px Galmuri9, Galmuri11, monospace';
    const order = [...rs.players].sort((a, b) => (a.id === myId ? 1 : 0) - (b.id === myId ? 1 : 0));
    let bountyAt: { x: number; y: number } | null = null;
    const rampAt: { x: number; y: number }[] = []; // players on a rampage: a fiery ring everyone sees
    const drawnIds: string[] = [];
    this.drawn[big ? 'big' : 'small'] = drawnIds;
    const labelBoxes: { x: number; y: number; w: number; h: number }[] = [];
    for (const p of order) {
      const col = hex(PLAYER_COLORS[p.color % PLAYER_COLORS.length]);
      const isMe = p.id === myId;
      if (!isMe && fogHidden(p.x, p.y)) continue; // lost in the fog: no marker, no edge arrow
      const w = posOf(p);
      let x = X(w.x);
      let y = Y(w.y);
      const R = big ? 15 : 7;
      const off = x < 0 || y < 0 || x > W || y > H;
      drawnIds.push(p.id);
      if (off) {
        // edge arrow in the player's colour with their initial
        const cx = W / 2;
        const cy = H / 2;
        const a = Math.atan2(y - cy, x - cx);
        const k = Math.min((cx - 9) / Math.abs(Math.cos(a) || 1e-6), (cy - 9) / Math.abs(Math.sin(a) || 1e-6));
        x = cx + Math.cos(a) * k;
        y = cy + Math.sin(a) * k;
        g.save();
        g.translate(x, y);
        g.rotate(a);
        g.beginPath();
        g.moveTo(8, 0);
        g.lineTo(-5, 6);
        g.lineTo(-5, -6);
        g.closePath();
        g.fillStyle = p.life === 'dead' ? '#777' : col;
        g.fill();
        g.strokeStyle = '#000';
        g.lineWidth = 1.5;
        g.stroke();
        g.restore();
        this.label(g, initial(p.name), x - Math.cos(a) * 10, y - Math.sin(a) * 10, col, '8px Galmuri9, monospace');
        if (p.id === bounty) bountyAt = { x, y };
        if ((p.rampage ?? 0) > 0 && p.life !== 'dead') rampAt.push({ x, y });
        continue;
      }
      if (isMe) {
        // me: big white-outlined arrow along my facing + pulsing ring
        const pulse = (t % 1200) / 1200;
        g.strokeStyle = `rgba(255,255,255,${0.8 * (1 - pulse)})`;
        g.lineWidth = 1.5;
        g.beginPath();
        g.arc(x, y, R + 2 + pulse * 10, 0, Math.PI * 2);
        g.stroke();
        g.save();
        g.translate(x, y);
        g.rotate(p.aim);
        const S = R + 3;
        g.beginPath();
        g.moveTo(S, 0);
        g.lineTo(-S * 0.75, S * 0.7);
        g.lineTo(-S * 0.35, 0);
        g.lineTo(-S * 0.75, -S * 0.7);
        g.closePath();
        g.fillStyle = p.life === 'dead' ? '#777' : col;
        g.fill();
        g.strokeStyle = '#fff';
        g.lineWidth = 2;
        g.stroke();
        g.restore();
      } else if (p.life === 'dead') {
        // dead: grey X
        g.strokeStyle = '#000';
        g.lineWidth = 4;
        g.beginPath();
        g.moveTo(x - 4, y - 4); g.lineTo(x + 4, y + 4); g.moveTo(x + 4, y - 4); g.lineTo(x - 4, y + 4);
        g.stroke();
        g.strokeStyle = '#9a9aa8';
        g.lineWidth = 2;
        g.stroke();
      } else if (p.vehicle) {
        // in a vehicle: rounded square
        g.fillStyle = col;
        g.strokeStyle = '#000';
        g.lineWidth = 1.5;
        g.beginPath();
        g.roundRect(x - R, y - R * 0.75, R * 2, R * 1.5, 2);
        g.fill();
        g.stroke();
        this.label(g, initial(p.name), x, y + 0.5, '#000', font, false);
      } else {
        // on foot: coloured disc with the initial; downed blinks red
        const downed = p.life === 'downed';
        g.beginPath();
        g.arc(x, y, R, 0, Math.PI * 2);
        g.fillStyle = downed && t % 600 < 300 ? '#ff3b4e' : col;
        g.fill();
        g.strokeStyle = downed ? '#fff' : '#000';
        g.lineWidth = 1.5;
        g.stroke();
        this.label(g, downed ? '+' : initial(p.name), x, y + 0.5, '#000', font, false);
      }
      if (big) {
        // names: above the marker, else below / right / left / further up, whichever does not overlap a placed name
        const text = p.name + (p.life === 'downed' ? ' (다운)' : p.life === 'dead' ? ' (사망)' : p.vehicle ? ' (차량)' : '');
        const lf = 'bold 15px Galmuri11, Galmuri9, monospace';
        g.font = lf;
        const tw = g.measureText(text).width + 6;
        const th = 18;
        const spots = [[0, -R - 12], [0, R + 12], [R + 6 + tw / 2, 0], [-R - 6 - tw / 2, 0], [0, -R - 30], [0, R + 30]];
        let pick = spots[0];
        for (const sp of spots) {
          const bx = x + sp[0] - tw / 2;
          const by = y + sp[1] - th / 2;
          if (!labelBoxes.some((b) => bx < b.x + b.w && bx + tw > b.x && by < b.y + b.h && by + th > b.y)) { pick = sp; break; }
        }
        labelBoxes.push({ x: x + pick[0] - tw / 2, y: y + pick[1] - th / 2, w: tw, h: th });
        this.label(g, text, x + pick[0], y + pick[1], isMe ? '#fff' : col, lf);
      }
      if (p.id === bounty && p.life !== 'dead') bountyAt = { x, y };
      if ((p.rampage ?? 0) > 0 && p.life !== 'dead') rampAt.push({ x, y });
    }
    for (const r of rampAt) {
      const pulse = (t % 600) / 600;
      g.strokeStyle = `rgba(255,106,26,${1 - pulse * 0.7})`;
      g.lineWidth = big ? 3 : 2;
      g.beginPath();
      g.arc(r.x, r.y, (big ? 19 : 10) + pulse * (big ? 8 : 5), 0, Math.PI * 2);
      g.stroke();
    }
    if (bountyAt) {
      const pulse = (t % 900) / 900;
      g.strokeStyle = `rgba(255,59,78,${1 - pulse * 0.6})`;
      g.lineWidth = 2;
      g.beginPath();
      g.arc(bountyAt.x, bountyAt.y, (big ? 17 : 9) + pulse * 6, 0, Math.PI * 2);
      g.stroke();
    }
  }

  private label(g: CanvasRenderingContext2D, text: string, x: number, y: number, color: string, font: string, shadow = true): void {
    g.font = font;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    if (shadow) {
      g.lineWidth = 3;
      g.strokeStyle = 'rgba(0,0,0,0.9)';
      g.strokeText(text, x, y);
    }
    g.fillStyle = color;
    g.fillText(text, x, y);
  }
}
