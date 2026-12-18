// Arrows at the screen edge pointing at every other player who is off screen: their colour, name and
// distance. Bigger and brighter for the bounty target, whoever killed you last and anyone on a rampage; fainter when
// very far so the edges do not clutter. Hidden during a blackout (players are meant to be hidden).
import { PLAYER_COLORS } from '../../../shared/constants.ts';
import type { GameEvent } from '../../../shared/protocol.ts';
import type { NetClient, RenderState } from '../contracts.ts';
import './arrows.css';
import { fogHidden } from '../weatherState.ts';

export type ProjectRaw = (x: number, y: number) => { x: number; y: number; w: number; h: number };

const hex = (n: number) => '#' + n.toString(16).padStart(6, '0');
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);

export interface PlayerArrows {
  onEvent(ev: GameEvent): void;
  update(rs: RenderState, project: ProjectRaw): void;
  /** Ids currently shown (tests). */
  shown(): { id: string; dist: number; x: number; y: number; ox: number; oy: number }[];
  destroy(): void;
}

export function createPlayerArrows(root: HTMLElement, net: NetClient): PlayerArrows {
  const wrap = document.createElement('div');
  wrap.className = 'parrows';
  root.appendChild(wrap);
  const els = new Map<string, HTMLElement>();
  let lastKiller = '';
  let current: { id: string; dist: number; x: number; y: number; ox: number; oy: number }[] = [];

  return {
    onEvent(ev) {
      if (ev.t === 'kill' && ev.victim === net.myId && typeof ev.by === 'string' && ev.by !== net.myId) lastKiller = ev.by;
      if (ev.t === 'mapReset') lastKiller = '';
    },
    update(rs, project) {
      const me = rs.me;
      const info = net.roundInfo;
      const blackout = info?.disaster?.kind === 'blackout' && info.disaster.phase === 'active';
      const seen = new Set<string>();
      current = [];
      if (me && !blackout) {
        for (const p of rs.players) {
          if (p.id === me.id || p.life === 'dead' || fogHidden(p.x, p.y)) continue;
          const s = project(p.x, p.y);
          const margin = 20;
          if (s.x > margin && s.y > margin && s.x < s.w - margin && s.y < s.h - margin) continue; // on screen
          // keep clear of the HUD corners
          const L = 190;
          const R = s.w - 210;
          const T = 80;
          const B = s.h - 120;
          // the ray starts at me on screen (the camera leads, so I am not always in the middle) and is
          // cut where it leaves the inner rectangle: the arrow lies exactly on the line me -> them
          const o = project(me.x, me.y);
          const cx = Math.max(L + 1, Math.min(R - 1, o.x));
          const cy = Math.max(T + 1, Math.min(B - 1, o.y));
          const a = Math.atan2(s.y - o.y, s.x - o.x);
          const c = Math.cos(a);
          const sn = Math.sin(a);
          const kx = c > 0 ? (R - cx) / c : c < 0 ? (L - cx) / c : Infinity;
          const ky = sn > 0 ? (B - cy) / sn : sn < 0 ? (T - cy) / sn : Infinity;
          const k = Math.min(kx, ky);
          const ax = cx + c * k;
          const ay = cy + sn * k;
          const dist = Math.hypot(p.x - me.x, p.y - me.y) / 16;
          const ramp = (p.rampage ?? 0) > 0;
          const special = p.id === info?.leader ? 'bounty' : p.id === lastKiller ? 'killer' : ramp ? 'rampage' : '';
          let el = els.get(p.id);
          if (!el) {
            el = document.createElement('div');
            el.className = 'parrow';
            el.innerHTML = '<i></i><span></span>';
            wrap.appendChild(el);
            els.set(p.id, el);
          }
          const col = hex(PLAYER_COLORS[p.color % PLAYER_COLORS.length]);
          el.style.setProperty('--c', col);
          el.className = `parrow ${special}${ramp && special !== 'rampage' ? ' rampage' : ''}${p.life === 'downed' ? ' downed' : ''}`;
          (el.firstChild as HTMLElement).style.transform = `rotate(${a}rad)`;
          const tag = (special === 'bounty' ? '👑 ' : special === 'killer' ? '복수 ' : '') + (ramp ? '폭주 ' : '');
          const txt = `${tag}${esc(p.name)} ${Math.round(dist)}m`;
          const span = el.lastChild as HTMLElement;
          if (span.innerHTML !== txt) span.innerHTML = txt;
          el.style.opacity = String(special ? 1 : dist > 90 ? 0.55 : 0.9);
          el.style.transform = `translate(${Math.round(ax)}px, ${Math.round(ay)}px) translate(-50%, -50%)`;
          seen.add(p.id);
          current.push({ id: p.id, dist: Math.round(dist), x: Math.round(ax), y: Math.round(ay), ox: Math.round(cx), oy: Math.round(cy) });
        }
      }
      for (const [id, el] of els)
        if (!seen.has(id)) {
          el.remove();
          els.delete(id);
        }
    },
    shown: () => current,
    destroy() {
      wrap.remove();
    },
  };
}
