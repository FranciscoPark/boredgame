// Teaches the game while it is being played (DOM overlay, Korean):
//  - a short first-join walkthrough that advances as the player does each thing (Enter skips)
//  - prompts anchored in the world: enter a nearby car, med kit when hurt, "that barrel explodes"
//  - an always-visible key hint bar for the current weapon/state, matching keyboard or mouse aiming
//  - a small "해볼 것" list that ticks off as the player does fun things
import { HELI, PLAYER_MAX_HP, SPECIALS, VEHICLES, VEHICLE_ENTER_RANGE } from '../../../shared/constants.ts';
import { PROP_SPECS } from '../../../shared/map.ts';
import type { GameEvent } from '../../../shared/protocol.ts';
import type { PlayerState } from '../../../shared/types.ts';
import type { InputIntent, NetClient, RenderState } from '../contracts.ts';
import './coach.css';

export type AimMode = 'mouse' | 'keyboard';
export type Project = (x: number, y: number) => { x: number; y: number } | null;

export interface Coach {
  onEvent(ev: GameEvent): void;
  update(rs: RenderState, intent: InputIntent, mode: AimMode, nowMs: number, project?: Project): void;
  destroy(): void;
}

const TUTORIAL_KEY = 'cw2050.tutorialDone';
const TRIES_KEY = 'cw2050.tries';

interface Step {
  id: 'move' | 'attack' | 'weapon' | 'grenade' | 'vehicle';
  text: (m: AimMode) => string;
}

const kc = (k: string) => `<span class="kcap">${k}</span>`;
/** Key label for the active aiming mode. */
const K = {
  // keyboard first; the mouse button is shown only as "also works" while mouse aiming is on
  fire: (m: AimMode) => (m === 'keyboard' ? kc('Z') : `${kc('Z')}/${kc('좌클릭')}`),
  grenade: (m: AimMode) => (m === 'keyboard' ? kc('X') : `${kc('X')}/${kc('우클릭')}`),
  melee: (_m: AimMode) => kc('C'),
};

const STEPS: Step[] = [
  { id: 'move', text: () => `${kc('←')}${kc('↑')}${kc('↓')}${kc('→')} 이동 (WASD도 됨) · ${kc('Shift')} 질주 (먼지가 나며 빨라짐) · ${kc('Space')} 구르기` },
  {
    id: 'attack',
    text: (m) => (m === 'keyboard' ? `${K.fire(m)} 꾹 눌러 공격! 가까운 적을 자동으로 조준한다` : `${K.fire(m)} 사격! 마우스로 조준한다`),
  },
  { id: 'weapon', text: () => `${kc('Q')} 또는 ${kc('1')}${kc('2')}${kc('3')} 무기 교체 · 3번은 길에서 주운 무기` },
  { id: 'grenade', text: (m) => `${K.grenade(m)} 수류탄! 빨간 통과 연료 탱크는 터진다` },
  { id: 'vehicle', text: () => `차 옆에서 ${kc('E')} 탑승 · 방향키를 누른 쪽으로 차가 달린다 · ${kc('Space')} 드리프트` },
];

const TRIES: { id: string; label: string }[] = [
  { id: 'drive', label: '차 몰기' },
  { id: 'boom', label: '뭔가 터뜨리기' },
  { id: 'loot', label: '무기 줍기' },
  { id: 'building', label: '건물 무너뜨리기' },
  { id: 'robot', label: '적대 로봇 처치' },
  { id: 'ride', label: '친구 차에 같이 타서 쏘기' },
];

function load<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
}
function save(key: string, v: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* private mode */
  }
}

function el(tag: string, cls: string, parent: HTMLElement, html = ''): HTMLElement {
  const e = document.createElement(tag);
  e.className = cls;
  if (html) e.innerHTML = html;
  parent.appendChild(e);
  return e;
}

export function createCoach(root: HTMLElement, net: NetClient): Coach {
  const wrap = el('div', 'coach', root);

  // ---------------------------------------------------------------- walkthrough
  let stepIdx = load<boolean>(TUTORIAL_KEY, false) ? -1 : 0;
  let finishT = 0;
  const walk = el('div', 'coach-walk', wrap);
  walk.innerHTML = `<div class="cw-top"><span class="cw-tag">TUTORIAL</span><span class="cw-count"></span>
    <button class="cw-skip clickable" data-act="skip" tabindex="-1">건너뛰기 <span class="kcap">Enter</span></button></div>
    <div class="cw-goal">목표: 3라운드(각 5분) 점수 합계 1등 · 쓰러뜨리고 떨어진 코인을 주워라 · 연속 처치는 점수 배수, 3연속은 폭주 · 마지막 1분은 2배</div>
    <div class="cw-text"></div><div class="cw-dots"></div>`;
  const wCount = walk.querySelector('.cw-count') as HTMLElement;
  const wText = walk.querySelector('.cw-text') as HTMLElement;
  const wDots = walk.querySelector('.cw-dots') as HTMLElement;
  let start: { x: number; y: number } | null = null;
  let startSlot = -1;
  let lastWalkHtml = '';

  const endTutorial = (skipped: boolean) => {
    save(TUTORIAL_KEY, true);
    if (skipped) {
      stepIdx = -1;
      walk.classList.remove('on');
      return;
    }
    stepIdx = STEPS.length; // the "you're free" card
    finishT = performance.now() + 4500;
  };
  const advance = (id: Step['id']) => {
    if (stepIdx < 0 || stepIdx >= STEPS.length) return;
    if (STEPS[stepIdx].id !== id) return;
    stepIdx++;
    walk.classList.remove('bump');
    void walk.offsetWidth;
    walk.classList.add('bump');
    if (stepIdx >= STEPS.length) endTutorial(false);
  };
  walk.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest('[data-act="skip"]')) endTutorial(true);
  });
  const onKey = (e: KeyboardEvent) => {
    if (e.code === 'KeyT' && !e.repeat && !e.metaKey && !e.ctrlKey && !document.body.classList.contains('cw-modal')) {
      const t = document.activeElement?.tagName;
      if (t !== 'INPUT' && t !== 'TEXTAREA') {
        listOpen = !listOpen;
        renderTries();
      }
      return;
    }
    if (e.code === 'Enter' && stepIdx >= 0 && stepIdx < STEPS.length) {
      const t = document.activeElement?.tagName;
      if (t === 'INPUT' || t === 'TEXTAREA' || t === 'BUTTON' || document.body.classList.contains('cw-modal')) return;
      e.preventDefault();
      endTutorial(true);
    }
  };
  window.addEventListener('keydown', onKey);

  // ---------------------------------------------------------------- key hint bar
  const hint = el('div', 'coach-hint', wrap);
  let lastHint = '';

  // ---------------------------------------------------------------- try list
  const tries = new Set<string>(load<string[]>(TRIES_KEY, []));
  const list = el('div', 'coach-tries', wrap);
  let listOpen = true;
  const renderTries = () => {
    const done = TRIES.filter((t) => tries.has(t.id)).length;
    list.classList.toggle('all', done === TRIES.length);
    list.innerHTML = `<button class="ct-head clickable" data-act="tries" tabindex="-1">해볼 것 <span class="kcap">T</span> <span class="ct-n">${done}/${TRIES.length}</span><span class="ct-arrow">${listOpen ? '▾' : '▸'}</span></button>${
      listOpen ? TRIES.map((t) => `<div class="ct-row${tries.has(t.id) ? ' done' : ''}" data-try="${t.id}"><span class="ct-box">${tries.has(t.id) ? '✔' : ''}</span>${t.label}</div>`).join('') : ''
    }`;
  };
  list.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest('[data-act="tries"]')) {
      listOpen = !listOpen;
      renderTries();
    }
  });
  const tick = (id: string) => {
    if (tries.has(id)) return;
    tries.add(id);
    save(TRIES_KEY, [...tries]);
    renderTries();
    const row = list.querySelector(`[data-try="${id}"]`);
    row?.classList.add('flash');
  };
  renderTries();

  // ---------------------------------------------------------------- world prompts
  const prompts: HTMLElement[] = [];
  for (let i = 0; i < 4; i++) prompts.push(el('div', 'coach-prompt', wrap));
  const promptHtml: string[] = ['', '', '', ''];

  // ---------------------------------------------------------------- events
  const onEvent = (ev: GameEvent) => {
    const me = net.myId;
    switch (ev.t) {
      case 'shot':
      case 'swing':
        if (ev.by === me) advance('attack');
        break;
      case 'throw':
        if (ev.by === me) advance('grenade');
        break;
      case 'enter':
        if (ev.pid === me) {
          advance('vehicle');
          if (ev.seat === 0) tick('drive');
          else tick('ride');
        }
        break;
      case 'explosion':
        if (ev.by === me) tick('boom');
        break;
      case 'pickup':
        if (ev.by === me && (ev.kind === 'shotgun' || ev.kind === 'smg' || ev.kind === 'rocket')) tick('loot');
        break;
      case 'buildingDestroyed':
        if (ev.by === me) tick('building');
        break;
      case 'npcKill':
        if (ev.by === me && ev.kind !== 'civ') tick('robot');
        break;
    }
  };

  // ---------------------------------------------------------------- per frame
  const hintFor = (me: PlayerState, rs: RenderState, slot: number, m: AimMode): string => {
    if (me.life === 'dead') return '';
    if (me.life === 'downed') return `<b class="warn">다운!</b> ${kc('←')}${kc('↑')}${kc('↓')}${kc('→')} 회복 키트로 기어가면 일어난다 · 5초 뒤 사망`;
    if (me.carried) {
      const h = (rs.helis ?? []).find((q) => q.id === me.carried);
      const n = Math.round((h?.mash ?? 0) * HELI.breakFree);
      return `<b class="warn">헬기 집게에 잡혔다!</b> ${kc('Space')} 연타로 탈출 (${n}/${HELI.breakFree}) · 잡혀 있는 동안은 다치지 않는다`;
    }
    if (me.heli) {
      const h = (rs.helis ?? []).find((q) => q.id === me.heli);
      const claw = h && h.cargo ? `${kc('E')} 놓기 (떨어뜨리기)` : `${kc('E')} 집게 내리기 (그림자 아래: 차·드럼통·로봇·상자·사람)`;
      return `<b>헬기</b> ${kc('←')}${kc('↑')}${kc('↓')}${kc('→')} 비행 (건물 위로) · ${claw} · ${kc('Space')} 뛰어내리기 · 무기 없음, 총에 약하다`;
    }
    if (me.vehicle) {
      const v = rs.vehicles.find((q) => q.id === me.vehicle);
      const out = v?.cond === 'burning' ? `<b class="warn">불탄다! ${kc('E')} 탈출</b>` : `${kc('E')} 내리기`;
      if (me.seat === 0) return `${kc('←')}${kc('↑')}${kc('↓')}${kc('→')} 가고 싶은 방향으로 달린다 · 떼면 멈춤 · ${kc('Space')} 드리프트 · ${kc('H')} 경적 · ${out}`;
      return `<b>동승 사수</b> ${K.fire(m)} 사격 (모든 방향 자동 조준) · ${K.grenade(m)} 수류탄 · 운전은 친구가 · ${out}`;
    }
    const weapon =
      slot === 2
        ? `${K.fire(m)} 블레이드 베기`
        : slot >= 3
          ? me.special
            ? `${K.fire(m)} ${SPECIALS[me.special].name} 사격 (탄 ${me.specialAmmo})`
            : `3번 슬롯 비어 있음 — 길에 떨어진 무기를 걸어가서 줍자`
          : `${K.fire(m)} 사격${m === 'keyboard' ? '(자동 조준)' : ''} ${kc('R')} 재장전`;
    return `${weapon} · ${K.grenade(m)} 수류탄 · ${K.melee(m)} 근접 · ${kc('Shift')} 질주 · ${kc('Q')} 무기 · ${kc('V')} 도발 ${kc('B')} 이모트`;
  };

  const update = (rs: RenderState, intent: InputIntent, m: AimMode, nowMs: number, project?: Project) => {
    const me = rs.me;
    wrap.classList.toggle('kbd', m === 'keyboard');
    document.body.classList.toggle('aim-kbd', m === 'keyboard');

    // walkthrough progress that comes from state rather than events
    if (me && stepIdx >= 0 && stepIdx < STEPS.length) {
      if (!start && me.life === 'alive') start = { x: me.x, y: me.y };
      if (start && Math.hypot(me.x - start.x, me.y - start.y) > 48) advance('move');
      if (startSlot < 0) startSlot = intent.slot;
      else if (intent.slot !== startSlot) advance('weapon');
    }
    if (stepIdx >= 0) {
      let html: string;
      if (stepIdx < STEPS.length) {
        html = `${STEPS[stepIdx].text(m)}`;
        const dots = STEPS.map((_, i) => `<i class="${i < stepIdx ? 'd' : i === stepIdx ? 'c' : ''}"></i>`).join('');
        if (wDots.innerHTML !== dots) wDots.innerHTML = dots;
        const c = `${stepIdx + 1}/${STEPS.length}`;
        if (wCount.textContent !== c) wCount.textContent = c;
      } else {
        html = `끝! 이제 마음대로 — 쏘고, 줍고, 도시를 부수자.`;
        wDots.innerHTML = '';
        wCount.textContent = '';
        walk.classList.add('final');
        if (nowMs > finishT) {
          stepIdx = -1;
          walk.classList.remove('on');
        }
      }
      if (html !== lastWalkHtml) {
        lastWalkHtml = html;
        wText.innerHTML = html;
      }
      if (stepIdx >= 0) walk.classList.add('on');
    }

    // hint bar
    const h = me ? hintFor(me, rs, intent.slot, m) : '';
    if (h !== lastHint) {
      lastHint = h;
      hint.innerHTML = h ? `<span class="ch-mode">${m === 'keyboard' ? '키보드 조준' : '마우스 조준'}</span>${h} · ${kc('/')} 조작법` : '';
      hint.classList.toggle('on', !!h);
    }

    // world prompts
    const want: { x: number; y: number; html: string; cls: string }[] = [];
    if (me && me.life === 'alive' && project) {
      if (me.vehicle === 0) {
        // med kit nearby while hurt
        if (me.hp < PLAYER_MAX_HP * 0.7) {
          let med: { x: number; y: number; d: number } | null = null;
          for (const pk of rs.pickups ?? []) {
            if (pk.kind !== 'med') continue;
            const d = Math.hypot(pk.x - me.x, pk.y - me.y);
            if (d < 140 && (!med || d < med.d)) med = { x: pk.x, y: pk.y, d };
          }
          if (med) {
            want.push({ x: med.x, y: med.y - 12, html: `회복 키트`, cls: 'good' });
          }
        }
        // standing on a med kit at full health: say why it is not picked up (it stays for later)
        if (me.hp >= PLAYER_MAX_HP) {
          for (const pk of rs.pickups ?? []) {
            if (pk.kind === 'med' && Math.hypot(pk.x - me.x, pk.y - me.y) < 26) {
              want.push({ x: pk.x, y: pk.y - 12, html: `체력이 가득 차서 못 줍는다 · 다치면 와서 줍기`, cls: '' });
              break;
            }
          }
        }
        // vault chest nearby
        for (const vs of rs.vaults ?? []) {
          if (Math.hypot(vs.x - me.x, vs.y - me.y) > 44) continue;
          if (!vs.ready) want.push({ x: vs.x, y: vs.y - 24, html: `금고가 비었다 · ${vs.refillIn}초 뒤 다시 채워짐`, cls: '' });
          else if (!vs.by) want.push({ x: vs.x, y: vs.y - 24, html: `${kc('E')} 4초 길게 · 금고 열기 (움직이거나 공격하거나 맞으면 취소)`, cls: 'good' });
          break;
        }
        // the claw helicopter, parked or hovering low
        for (const h of rs.helis ?? []) {
          if (h.pilot || h.crash > 0) continue;
          if (Math.hypot(h.x - me.x, h.y - me.y) > HELI.enterRange + 14) continue;
          want.push({ x: h.x, y: h.y - 30, html: `${kc('E')} 헬기 탑승 · 집게로 차·드럼통·로봇·사람을 들어 떨어뜨린다`, cls: 'good' });
          break;
        }
        // nearest enterable vehicle
        let best: { x: number; y: number; d: number; driven: boolean } | null = null;
        for (const v of rs.vehicles) {
          if (v.cond !== 'ok' || !v.seats.some((s) => !s)) continue;
          const d = Math.hypot(v.x - me.x, v.y - me.y);
          if (d < VEHICLE_ENTER_RANGE + VEHICLES[v.kind].radius + 10 && (!best || d < best.d)) best = { x: v.x, y: v.y, d, driven: !!v.seats[0] };
        }
        // a friend is driving and a seat is free: ride along as the gunner
        if (best) want.push({ x: best.x, y: best.y - 18, html: best.driven ? `${kc('E')} 같이 타기 · 동승자는 ${K.fire(m)} 사격` : `${kc('E')} 탑승`, cls: best.driven ? 'good' : '' });
      } else {
        const v = rs.vehicles.find((q) => q.id === me.vehicle);
        if (v?.cond === 'burning') want.push({ x: v.x, y: v.y - 20, html: `탈출! ${kc('E')}`, cls: 'warn' });
      }
      // nearest live explosive prop
      let ex: { x: number; y: number; d: number } | null = null;
      for (const p of net.map.props) {
        const spec = PROP_SPECS[p.kind];
        if (!spec.explosive) continue;
        const d = Math.hypot(p.x - me.x, p.y - me.y);
        if (d > 110 || (ex && d >= ex.d)) continue;
        if ((net.destr.get(p.id) ?? 1) <= 0) continue;
        ex = { x: p.x, y: p.y, d };
      }
      if (ex && want.length < 3) want.push({ x: ex.x, y: ex.y - 14, html: `폭발물! 쏘면 터진다`, cls: 'warn' });
    }
    for (let i = 0; i < prompts.length; i++) {
      const el2 = prompts[i];
      const w = want[i];
      const s = w && project ? project(w.x, w.y) : null;
      if (!w || !s) {
        if (promptHtml[i]) {
          promptHtml[i] = '';
          el2.className = 'coach-prompt';
        }
        continue;
      }
      const cls = `coach-prompt on ${w.cls}`;
      if (promptHtml[i] !== w.html) {
        promptHtml[i] = w.html;
        el2.innerHTML = w.html;
      }
      if (el2.className !== cls) el2.className = cls;
      el2.style.transform = `translate(${Math.round(s.x)}px, ${Math.round(s.y)}px) translate(-50%, -100%)`;
    }
  };

  return {
    onEvent,
    update,
    destroy() {
      window.removeEventListener('keydown', onKey);
      wrap.remove();
      document.body.classList.remove('aim-kbd');
    },
  };
}
