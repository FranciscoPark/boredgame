// Round UI (DOM): timer + live ranking, score popups, bounty banner / edge arrow, results screen.
import { PLAYER_COLORS } from '../../../shared/constants.ts';
import type { GameEvent } from '../../../shared/protocol.ts';
import type { RoundAward, RoundResult, ScoreReason } from '../../../shared/types.ts';
import type { NetClient, RenderState } from '../contracts.ts';
import './round.css';

export type ProjectRaw = (x: number, y: number) => { x: number; y: number; w: number; h: number };

export interface RoundHud {
  onEvent(ev: GameEvent): void;
  update(rs: RenderState, nowMs: number, project: ProjectRaw): void;
  destroy(): void;
}

const REASON: Record<ScoreReason, string> = {
  kill: '처치',
  down: '다운',
  bountyKill: '현상금 사냥!',
  revive: '구조',
  heal: '치료',
  prop: '파괴',
  vehicle: '차량 폭파',
  building: '건물 붕괴',
  robot: '로봇 처치',
  suicide: '자폭',
  bountyHold: '현상금 생존',
  finisher: '마무리!',
  capsule: '보급 캡슐',
  rampageEnd: '폭주 저지',
  vault: '금고 털기',
  coin: '코인',
};

const AWARD_ICON: Partial<Record<RoundAward['key'], string>> = {
  winner: '★',
  wrecker: '✸',
  hunter: '◎',
  bountyHunter: '$',
  stuntman: '☠',
  flyer: '✈',
  selfKill: '✺',
  coinLoser: '¢',
  taunter: '☻',
  survivor: '♨',
};

/** Unit suffix for an award value on the result screen. */
const AWARD_UNIT: Partial<Record<RoundAward['key'], string>> = {
  flyer: 'm',
  selfKill: '회',
  coinLoser: '코인',
  taunter: '회',
  survivor: '사망',
};

const hex = (n: number) => '#' + n.toString(16).padStart(6, '0');
const colorOf = (c: number) => hex(PLAYER_COLORS[c % PLAYER_COLORS.length]);
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
const mmss = (s: number) => {
  const t = Math.max(0, Math.ceil(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
};

function el(tag: string, cls: string, parent: HTMLElement, html = ''): HTMLElement {
  const e = document.createElement(tag);
  e.className = cls;
  if (html) e.innerHTML = html;
  parent.appendChild(e);
  return e;
}

export function createRoundHud(root: HTMLElement, net: NetClient): RoundHud {
  const wrap = el('div', 'rhud', root);
  const panel = el('div', 'rh-panel', wrap);
  panel.innerHTML = `<div class="rh-clock"><span class="rh-no"></span><span class="rh-time"></span></div><div class="rh-rank"></div>`;
  panel.title = '라운드 동안 점수 1등이 우승. 쓰러뜨리고 떨어진 코인을 주워라 · 연속 처치는 점수 배수 · 마지막 1분은 2배. 1등은 현상금 표적.';
  const rhNo = panel.querySelector('.rh-no') as HTMLElement;
  const rhTime = panel.querySelector('.rh-time') as HTMLElement;
  const rhRank = panel.querySelector('.rh-rank') as HTMLElement;
  const zoneOut = el('div', 'rh-zoneout', wrap);
  let lastZoneOut = '';
  const standing = el('div', 'rh-standing', wrap);
  let lastStanding = '';
  const banner = el('div', 'rh-banner', wrap);
  const arrow = el('div', 'rh-arrow', wrap);
  const pops = el('div', 'rh-pops', wrap);
  const results = el('div', 'rh-results', wrap);
  let lastRank = '';
  let lastBanner = '';
  let lastEnd: { no: number; results: RoundResult[]; awards: RoundAward[] } | null = null;
  let resultsShown = false;
  let lastClock = '';
  /** Kill-streak score multiplier per player (from 'streak' events; reset when the streak ends). */
  const mults = new Map<string, number>();

  const pop = (pts: number, reason: ScoreReason, big: boolean) => {
    const p = el('div', `rh-pop${pts < 0 ? ' neg' : ''}${big ? ' big' : ''}`, pops, `${pts > 0 ? '+' : ''}${pts} <small>${REASON[reason]}</small>`);
    setTimeout(() => p.remove(), 1500);
    while (pops.childElementCount > 6) pops.firstElementChild?.remove();
  };

  const toast = (html: string, cls = '') => {
    const t = el('div', `rh-toast ${cls}`, wrap, html);
    setTimeout(() => t.remove(), 2600);
  };

  const renderResults = () => {
    if (!lastEnd) return;
    const nameOf = (id: string) => lastEnd!.results.find((r) => r.id === id);
    const rows = lastEnd.results
      .map(
        (r, i) => `<tr class="${r.id === net.myId ? 'me' : ''}"><td class="rk">${i + 1}</td><td><span class="nm" style="--c:${colorOf(r.color)}">${esc(r.name)}</span></td>
        <td class="sc">${r.score}</td><td>${r.kills}</td><td>${r.deaths}</td><td>${r.destruction}</td></tr>`,
      )
      .join('');
    const awards = lastEnd.awards
      .filter((a) => a.key !== 'angel')
      .map((a) => {
        const r = nameOf(a.id);
        return `<div class="aw aw-${a.key}"><span class="aw-i">${AWARD_ICON[a.key] ?? '★'}</span><span class="aw-t">${esc(a.title)}</span><span class="nm" style="--c:${r ? colorOf(r.color) : '#fff'}">${esc(r?.name ?? a.id)}</span><span class="aw-v">${a.value}<small>${AWARD_UNIT[a.key] ?? ''}</small></span></div>`;
      })
      .join('');
    const win = lastEnd.results[0];
    results.innerHTML = `<div class="rr-card">
      <div class="rr-head"><span class="rr-tag">ROUND ${lastEnd.no} RESULT</span></div>
      <div class="rr-win">${win && win.score > 0 ? `<span class="nm" style="--c:${colorOf(win.color)}">${esc(win.name)}</span> 우승!` : '무승부'}</div>
      <div class="rr-awards">${awards}</div>
      <table class="rr-table"><thead><tr><th></th><th>이름</th><th>점수</th><th>처치</th><th>사망</th><th>파괴</th></tr></thead><tbody>${rows}</tbody></table>
      <div class="rr-next">새 도시에서 다음 라운드 <b class="rr-count"></b>초</div></div>`;
  };

  const onEvent = (ev: GameEvent) => {
    switch (ev.t) {
      case 'score':
        if (ev.id === net.myId) pop(ev.pts, ev.reason, ev.reason === 'bountyKill' || ev.pts >= 60);
        break;
      case 'bounty': {
        if (!ev.id) break;
        const rs = (window.__cw?.state() ?? null) as RenderState | null;
        const p = rs?.players.find((q) => q.id === ev.id);
        if (ev.id === net.myId) toast('왕관은 너의 것! 1등 · 현상금 표적 · 모두가 너를 노린다', 'warn');
        else toast(`👑 1등 <span class="nm" style="--c:${p ? colorOf(p.color) : '#fff'}">${esc(p?.name ?? ev.id)}</span> · 잡으면 +150`, '');
        break;
      }
      case 'leadChange': {
        const rs = (window.__cw?.state() ?? null) as RenderState | null;
        const p = rs?.players.find((q) => q.id === ev.id);
        const nm = `<span class="nm" style="--c:${p ? colorOf(p.color) : '#fff'}">${esc(p?.name ?? ev.id)}</span>`;
        if (ev.id === net.myId) toast(`역전! <b>네가</b> 1등`, 'lead me');
        else if (ev.prev === net.myId) toast(`역전당했다! ${nm} 1등`, 'lead lost');
        else toast(`역전! ${nm} 1등`, 'lead');
        break;
      }
      case 'roundEnd':
        lastEnd = { no: ev.no, results: ev.results, awards: ev.awards };
        renderResults();
        break;
      case 'streak':
        mults.set(ev.id, ev.mult);
        if (ev.id === net.myId && ev.mult > 1) toast(`연속 처치 ×${ev.n}! 점수 ×${ev.mult}`, 'start');
        break;
      case 'lastMinute':
        toast('마지막 1분! 점수 2배', 'warn');
        break;
      case 'zone':
        if (ev.phase === 'warn') toast(`${ev.in}초 후 안전 구역이 줄어든다! 원 안으로 모여라`, 'zone');
        else toast('안전 구역 축소 시작! 원 밖은 점점 더 아프다', 'zone');
        break;
      case 'rampage': {
        const rs = (window.__cw?.state() ?? null) as RenderState | null;
        const nm = (id: string) => {
          const p = rs?.players.find((q) => q.id === id);
          return `<span class="nm" style="--c:${p ? colorOf(p.color) : '#fff'}">${esc(p?.name ?? id)}</span>`;
        };
        if (ev.phase === 'start') {
          if (ev.id === net.myId) toast(`<b>폭주!</b> 3연속 처치 · ${Math.round(ev.left)}초 동안 이동 +15% 피해 +25% · 대신 모두에게 위치가 보인다`, 'rampage');
          else toast(`${nm(ev.id)} 폭주 중! 끝내면 +100`, 'rampage');
        } else if (ev.phase === 'end' && ev.by) {
          toast(`${nm(ev.id)}의 폭주를 ${nm(ev.by)}가 끝냈다 +100`, 'rampage');
        } else if (ev.phase === 'end' && ev.id === net.myId) toast('폭주 끝', '');
        break;
      }
      case 'roundStart':
        mults.clear();
        toast(`ROUND ${ev.no} 시작! ${Math.round(ev.seconds / 60)}분 동안 점수 1등을 노려라`, 'start');
        break;
    }
  };

  const streakBadge = (id: string, streak: number): string => {
    if (!streak) {
      mults.delete(id);
      return '';
    }
    const m = mults.get(id) ?? 1;
    return m > 1 ? `<span class="rh-streak">×${m}</span>` : '';
  };

  const update = (rs: RenderState, nowMs: number, project: ProjectRaw) => {
    void nowMs;
    const info = net.roundInfo;
    if (!info) return;
    const clock = `${info.phase === 'results' ? '결과' : mmss(info.left)}|${info.no}`;
    if (clock !== lastClock) {
      lastClock = clock;
      rhNo.textContent = `ROUND ${info.no}`;
      rhTime.textContent = info.phase === 'results' ? '결과 발표' : mmss(info.left);
      panel.classList.toggle('hurry', info.phase === 'play' && info.left <= 30);
      panel.classList.toggle('double', info.phase === 'play' && !!info.double);
    }
    // ranking
    const sorted = [...rs.players].sort((a, b) => b.score - a.score);
    const rank = sorted
      .map(
        (p, i) =>
          `<span class="rh-chip${p.id === net.myId ? ' me' : ''}${p.id === info.leader ? ' bounty' : ''}" style="--c:${colorOf(p.color)}"><i>${i + 1}</i><b>${esc(p.name)}</b><em>${p.score}</em>${streakBadge(p.id, p.streak)}${p.id === info.leader ? '<span class="rh-b">현상금</span>' : ''}</span>`,
      )
      .join('');
    if (rank !== lastRank) {
      lastRank = rank;
      rhRank.innerHTML = rank;
    }
    // outside the shrinking zone: red edge glow + a line pointing to the centre
    let zo = '';
    const z = info.phase === 'play' ? info.zone : null;
    if (z && rs.me && rs.me.life !== 'dead' && z.phase !== 'warn') {
      const d = Math.hypot(rs.me.x - z.x, rs.me.y - z.y);
      if (d > z.r) {
        const a = Math.atan2(z.y - rs.me.y, z.x - rs.me.x);
        zo = `<i style="transform:rotate(${a.toFixed(2)}rad)"></i>구역 밖! 안전 구역까지 <b>${Math.ceil((d - z.r) / 16)}m</b>`;
      }
    }
    if (zo !== lastZoneOut) {
      lastZoneOut = zo;
      zoneOut.innerHTML = zo;
      zoneOut.classList.toggle('on', !!zo);
      document.body.classList.toggle('cw-zoneout', !!zo);
    }
    // my standing in plain words: gap to first, or my lead over second
    let st = '';
    const myIdx = sorted.findIndex((p) => p.id === net.myId);
    if (info.phase === 'play' && myIdx >= 0 && sorted.length > 1) {
      const mine = sorted[myIdx].score;
      if (myIdx === 0) {
        const gap = mine - sorted[1].score;
        st = gap > 0 ? `<b>1등</b> · 2등보다 <b>${gap}</b>점 앞섬` : `<b>공동 1등</b> · 한 점이라도 더!`;
      } else {
        st = `<b>${myIdx + 1}등</b> · 1등까지 <b>${sorted[0].score - mine + 1}</b>점`;
      }
    }
    if (st !== lastStanding) {
      lastStanding = st;
      standing.innerHTML = st;
      standing.classList.toggle('on', !!st);
    }
    // bounty banner (me) / edge arrow (someone else, off screen)
    const me = rs.me;
    const leader = info.leader && info.phase === 'play' ? rs.players.find((p) => p.id === info.leader) : undefined;
    let b = '';
    if (leader && me && leader.id === me.id) b = `<b>현상금 표적!</b> 모두가 너를 노린다 · 살아남으면 10초마다 +5`;
    if (info.phase === 'play' && info.double) b = `<b>마지막 1분 · 점수 2배</b>${b ? ' · ' + b : ''}`;
    if (b !== lastBanner) {
      lastBanner = b;
      banner.innerHTML = b;
      banner.classList.toggle('on', !!b);
    }
    if (leader && me && leader.id !== me.id && leader.life !== 'dead') {
      const s = project(leader.x, leader.y);
      const off = s.x < 0 || s.y < 0 || s.x > s.w || s.y > s.h;
      if (off) {
        // keep the arrow inside the play area, clear of the HUD corners and panels
        const L = 190;
        const R = s.w - 210;
        const T = 80;
        const B = s.h - 120;
        const cx = (L + R) / 2;
        const cy = (T + B) / 2;
        const a = Math.atan2(s.y - cy, s.x - cx);
        const k = Math.min((R - L) / 2 / Math.abs(Math.cos(a) || 1e-6), (B - T) / 2 / Math.abs(Math.sin(a) || 1e-6));
        const ax = cx + Math.cos(a) * k;
        const ay = cy + Math.sin(a) * k;
        const dist = Math.round(Math.hypot(leader.x - me.x, leader.y - me.y) / 16);
        arrow.innerHTML = `<i style="transform:rotate(${a}rad)"></i><span>현상금 ${esc(leader.name)} ${dist}m</span>`;
        arrow.style.transform = `translate(${Math.round(ax)}px, ${Math.round(ay)}px) translate(-50%, -50%)`;
        arrow.classList.remove('on'); // shown by PlayerArrows now (bounty emphasised)
      } else arrow.classList.remove('on');
    } else arrow.classList.remove('on');
    // results screen
    const showRes = info.phase === 'results' && !!lastEnd;
    if (showRes !== resultsShown) {
      resultsShown = showRes;
      results.classList.toggle('on', showRes);
    }
    if (showRes) {
      const c = results.querySelector('.rr-count');
      const t = String(Math.max(0, Math.ceil(info.left)));
      if (c && c.textContent !== t) c.textContent = t;
    }
  };

  return {
    onEvent,
    update,
    destroy() {
      wrap.remove();
    },
  };
}
