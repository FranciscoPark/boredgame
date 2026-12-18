// Kill card (DOM): when the local player dies, a short card "KILLER ▸ 나 · weapon · distance" plus a
// camera focus (pan + zoom toward the killer) and slow motion that GameScene applies. Purely cosmetic:
// it ends after DURATION_MS or on my 'respawn', whichever is first, and never touches input.
import { PLAYER_COLORS } from '../../../shared/constants.ts';
import type { DamageCause, GameEvent } from '../../../shared/protocol.ts';
import type { EventCtx } from '../contracts.ts';
import './killcard.css';

export const KILLCARD_MS = 2500;
const UNITS_PER_M = 16;

const CAUSE: Record<DamageCause, string> = {
  blaster: '블래스터',
  blade: '블레이드',
  grenade: '수류탄',
  explosion: '폭발',
  vehicle: '차량',
  rocket: 'RPG',
  shotgun: '산탄총',
  smg: '기관단총',
  npc: '로봇',
  bleed: '출혈',
  debug: '디버그',
  zone: '구역 밖',
  drop: '헬기 낙하',
  lightning: '번개',
  slip: '미끄러짐',
};

export interface KillCard {
  onEvent(ev: GameEvent, ctx: EventCtx): void;
  /** Camera focus while the card is up (killer position), else null. */
  focus(nowMs: number): { x: number; y: number } | null;
  /** True while the slow-motion / zoom should be applied. */
  active(nowMs: number): boolean;
  destroy(): void;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
const hex = (n: number) => '#' + n.toString(16).padStart(6, '0');

/** Distance text in metres from the killer to where I died, or '—' for self/world/unknown. */
export function killDistance(by: string | number, me: string, killer: { x: number; y: number } | null, x: number, y: number): string {
  if (by === '' || by === me || !killer) return '—';
  return `${Math.round(Math.hypot(killer.x - x, killer.y - y) / UNITS_PER_M)}m`;
}

export function createKillCard(root: HTMLElement): KillCard {
  const card = document.createElement('div');
  card.className = 'kcard';
  root.appendChild(card);
  let until = 0;
  let target: { x: number; y: number } | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const hide = () => {
    until = 0;
    target = null;
    card.classList.remove('on');
    if (timer) clearTimeout(timer);
    timer = null;
  };

  const nameHtml = (actor: string | number, ctx: EventCtx) => {
    const p = typeof actor === 'string' && actor ? ctx.rs.players.find((q) => q.id === actor) : undefined;
    const c = p ? hex(PLAYER_COLORS[p.color % PLAYER_COLORS.length]) : '#ff3b4e';
    return `<span class="kc-nm" style="--c:${c}">${esc(actor === ctx.myId ? '나' : ctx.nameOf(actor))}</span>`;
  };

  return {
    onEvent(ev, ctx) {
      if (ev.t === 'respawn' && ev.id === ctx.myId) return hide();
      if (ev.t === 'mapReset' || ev.t === 'roundStart') return hide();
      if (ev.t !== 'kill' || ev.victim !== ctx.myId) return;
      const self = ev.by === ctx.myId;
      const killerPos = self || ev.by === '' ? null : ctx.posOf(ev.by);
      const cause = CAUSE[ev.cause] ?? ev.cause;
      const how = self ? `자폭 · ${cause}` : ev.finisher ? `${cause} · 마무리` : cause;
      const who = self ? `${nameHtml(ev.by, ctx)} <span class="kc-ar">▸</span> 나` : `${nameHtml(ev.by, ctx)} <span class="kc-ar">▸</span> <span class="kc-me">나</span>`;
      card.innerHTML = `<div class="kc-tag">처치됨</div><div class="kc-who">${who}</div>
        <div class="kc-row"><span class="kc-k">무기</span><b>${esc(how)}</b><span class="kc-k">거리</span><b>${killDistance(ev.by, ctx.myId, killerPos, ev.x, ev.y)}</b></div>`;
      card.classList.remove('on');
      void card.offsetWidth; // restart the entry animation
      card.classList.add('on');
      until = performance.now() + KILLCARD_MS;
      target = killerPos ? { x: killerPos.x, y: killerPos.y } : { x: ev.x, y: ev.y };
      if (timer) clearTimeout(timer);
      timer = setTimeout(hide, KILLCARD_MS);
    },
    focus(now) {
      return now < until ? target : null;
    },
    active(now) {
      return now < until;
    },
    destroy() {
      hide();
      card.remove();
    },
  };
}
