// In-game DOM overlay: status, incident log, toasts, minimap, overlays, menus.
// update() runs every frame; DOM writes go through cached setters and slower parts are throttled.
import type { CreateHud, EventCtx, Hud, RenderState } from '../contracts.ts';
import type { GameEvent } from '../../../shared/protocol.ts';
import type { CityMap } from '../../../shared/map.ts';
import {
  DOWNED_BLEED_TIME,
  DOWNED_HP,
  GRENADE,
  PLAYER_COLORS,
  PLAYER_MAX_HP,
  POWERUP,
  SPAWN_PROTECTION,
  SPECIALS,
  STAMINA_MAX,
  VEHICLES,
  WEAPONS,
} from '../../../shared/constants.ts';
import { esc, h, hex, setHtml, setStyle, setText, toggle } from './dom.ts';
import { CAUSE_ICON, CAUSE_KO, icon } from './icons.ts';
import type { IconName } from './icons.ts';
import { Minimap } from './minimap.ts';
import { uiSound } from '../audio/engine.ts';
import { DISASTERS } from '../../../shared/constants.ts';
import { AIM_LABEL, GORE_LABEL, cycleAimSetting, getAimSetting, getGore, setGore } from '../settings.ts';

const FEED_MAX = 7;
const FEED_LIFE = 6000;
const HELP_KEY = 'cw2050.helpSeen';
const VEHICLE_KO = { coupe: '쿠페', truck: '트럭', bike: '바이크' } as const;

const CONTROLS: [string, string][] = [
  ['← ↑ ↓ →', '이동 (보는 방향 = 이동 방향) · W A S D도 됨'],
  ['Z', '공격 / 사용 — 자동 조준 (꾹 누르기) · J도 됨'],
  ['X', '수류탄 · K도 됨'],
  ['C', '빠른 근접 베기 · L도 됨'],
  ['Q · 1 2 3', '무기: 블래스터 · 블레이드 · 주운 무기 (4도 됨)'],
  ['Shift', '질주 (스태미나 약 6초, 빨리 회복)'],
  ['Space', '회피 구르기 · 차에서는 드리프트'],
  ['차 운전', '방향키(또는 WASD)를 누른 쪽으로 차가 돌아서 달린다 · 떼면 멈춘다'],
  ['E', '차량 탑승 / 하차'],
  ['줍기', '무기 · 강화 · 회복 키트 · 코인은 걸어가면 자동으로 줍는다'],
  ['R', '재장전'],
  ['H', '경적'],
  ['V · B', '감정 표현: V 도발 (내가 잡은 상대 시체 옆이면 도발 깃발) · B 손 흔들기 → 춤 → 근육 자랑 · 공격하거나 맞으면 끊긴다'],
  ['Tab', '점수판 (누르고 있기)'],
  ['M', '전체 지도'],
  ['N', '소리 켜기/끄기'],
  ['T', '해볼 것 목록 접기/펴기'],
  ['/ · F1', '조작법'],
  ['도시 재난', '라운드마다 1~2번, 5초 전 경고: 정전(화면 어둡고 지도 꺼짐 25초) · 궤도 폭격(1등 주변 반경 110, 10초 뒤 전부 파괴) · 로봇 폭주(적대 로봇이 20초간 1등 사냥)'],
  ['헬기', '헬기 착륙장(노란 H)에 서 있는 집게 헬기에 E로 탑승 · 방향키로 건물 위를 날고 E로 집게를 내려 그림자 아래의 차·드럼통·로봇·상자·사람을 집는다 · 다시 E로 떨어뜨리면 착지 피해(공은 조종사) · Space 뛰어내리기 · 무기는 없고 체력 90이라 총과 로켓에 잘 떨어진다 · 잡힌 사람은 Space 연타로 탈출'],
  ['같이 타기', '친구가 운전 중인 쿠페(2인)·트럭(3인)에 E로 동승 → 동승자는 Z로 모든 방향 자동 조준 사격, X 수류탄'],
  ['금고 건물', '금빛 VAULT 간판 건물 5곳(큰 지도 금색 표시)은 문으로 들어갈 수 있다 · 안쪽 방의 금고 옆에서 E를 4초 길게(움직이거나 공격하거나 맞으면 취소) → RPG 8발·방어구 최대·공격력·속도, +30점 · 120초 뒤 다시 채워짐'],
  ['건물 전리품', '건물을 무너뜨리면 잔해에서 아이템이 튀어나온다 · 큰 건물일수록 많고 좋다'],
  ['보급 캡슐', '1분마다 하늘에서 떨어진다(6초 전 경고, 지도에 빨간 표시) · 먼저 열면 RPG 8발 + 방어구 + 공격력, +25점'],
  ['Esc', '메뉴 (↑↓ 이동 · Enter 선택) — 조준 설정, 초대 링크, 맵 초기화'],
  ['Enter', '튜토리얼 건너뛰기'],
  ['마우스 (선택)', '좌클릭 = Z · 우클릭 = X · 조준은 Esc 메뉴에서 마우스로 바꿀 수 있다'],
];

export const createHud: CreateHud = ({ net, root, sfx }) => {
  const hud = h('div', 'cw-hud', root);
  document.body.classList.add('cw-ingame');

  // ------------------------------------------------------------ layout
  const tl = h('div', 'hud-tl', hud);
  const roomChip = h('button', 'room-chip clickable', tl);
  roomChip.title = '클릭하면 초대 링크가 복사된다';
  roomChip.innerHTML = `<span class="rc-label">ROOM</span><span class="rc-code"></span><span class="rc-copy">초대 링크</span><span class="rc-ping"></span>`;
  const rcCode = roomChip.querySelector('.rc-code') as HTMLElement;
  const rcPing = roomChip.querySelector('.rc-ping') as HTMLElement;
  const plist = h('div', 'plist', tl);

  const tr = h('div', 'hud-tr', hud);
  const btns = h('div', 'hud-btns', tr);
  const muteBtn = h('button', 'icon-btn clickable', btns);
  muteBtn.title = '소리 (N)';
  const helpBtn = h('button', 'icon-btn clickable', btns, '?');
  helpBtn.title = '조작법 (F1)';
  const menuBtn = h('button', 'icon-btn clickable', btns, '≡');
  menuBtn.title = '메뉴 (Esc)';
  const feed = h('div', 'feed', tr);

  const bl = h('div', 'hud-bl', hud);
  const protect = h('div', 'protect', bl, `${icon('shield')}<span class="pt-label">보호막</span><span class="pt-num"></span>`);
  const protectNum = protect.querySelector('.pt-num') as HTMLElement;
  const vpanel = h('div', 'vpanel', bl);
  vpanel.innerHTML = `<div class="vp-head">${icon('car')}<span class="vp-kind"></span><span class="vp-seat"></span></div>
    <div class="vp-speed"><span class="vp-num">0</span><span class="vp-unit">KM/H</span></div>
    <div class="vp-hp"><div class="vp-fill"></div></div><div class="vp-warn">화재! 곧 폭발한다 — E로 탈출</div>`;
  const vpKind = vpanel.querySelector('.vp-kind') as HTMLElement;
  const vpSeat = vpanel.querySelector('.vp-seat') as HTMLElement;
  const vpNum = vpanel.querySelector('.vp-num') as HTMLElement;
  const vpFill = vpanel.querySelector('.vp-fill') as HTMLElement;

  const status = h('div', 'status', bl);
  const hpRow = h('div', 'hp-row', status);
  h('span', 'hp-label', hpRow, 'HP');
  const hpNum = h('span', 'hp-num', hpRow, '100');
  const segWrap = h('div', 'hp-segs', status);
  const segs: HTMLElement[] = [];
  for (let i = 0; i < 10; i++) segs.push(h('i', 'seg', segWrap));
  const stam = h('div', 'stam', status);
  const stamFill = h('div', 'stam-fill', stam);

  const loadout = h('div', 'loadout', bl);
  const slotDefs: { id: 'blaster' | 'blade' | 'special'; ic: IconName; name: string }[] = [
    { id: 'blaster', ic: 'blaster', name: '블래스터' },
    { id: 'blade', ic: 'blade', name: '블레이드' },
    { id: 'special', ic: 'blaster', name: '빈 슬롯' },
  ];
  const slots = slotDefs.map((d, i) => {
    const el = h('div', 'wslot', loadout, `<span class="ws-key">${i + 1}</span>${icon(d.ic)}<span class="ws-name">${d.name}</span>`);
    return el;
  });
  const specName = slots[2].querySelector('.ws-name') as HTMLElement;
  // power-up stacks and armour picked up this life
  const loot = h('div', 'loot', bl);
  const ammo = h('div', 'ammo', loadout);
  const ammoMain = h('div', 'ammo-main', ammo);
  const ammoSub = h('div', 'ammo-sub', ammo);
  const reload = h('div', 'reload', ammo);
  const reloadFill = h('div', 'reload-fill', reload);
  const gren = h('div', 'gren', loadout);
  h('div', 'gren-label', gren, 'GRENADE');
  const pipWrap = h('div', 'gren-pips', gren);
  const pips: HTMLElement[] = [];
  for (let i = 0; i < GRENADE.maxCharges; i++) pips.push(h('div', 'pip', pipWrap, icon('grenade')));

  const br = h('div', 'hud-br', hud);
  const miniWrap = h('div', 'mini-wrap', br);
  const mini = h('canvas', 'mini', miniWrap);
  mini.width = 176;
  mini.height = 176;
  h('div', 'mini-label', miniWrap, '<b>M</b> 전체 지도');

  const prompt = h('div', 'prompt', hud);
  const toastLayer = h('div', 'toasts', hud);
  const killBanner = h('div', 'kill-banner', hud);
  const dmgLayer = h('div', 'dmg-layer', hud);
  const vignette = h('div', 'vignette', hud);
  const hurtFlash = h('div', 'hurt-flash', hud);

  const downed = h('div', 'overlay downed', hud);
  downed.innerHTML = `<div class="ov-title">다운!</div>
    <div class="ov-sub">회복 키트로 기어가면 일어난다 · 5초 뒤 사망</div>
    <div class="bar-label"><span>출혈</span><span class="dn-t"></span></div><div class="bar bleed"><div class="fill"></div></div>
    <div class="bar-label"><span>버티기</span><span class="dn-hp"></span></div><div class="bar dhp"><div class="fill"></div></div>`;
  const dnT = downed.querySelector('.dn-t') as HTMLElement;
  const dnHp = downed.querySelector('.dn-hp') as HTMLElement;
  const dnBleed = downed.querySelector('.bleed .fill') as HTMLElement;
  const dnDhp = downed.querySelector('.dhp .fill') as HTMLElement;

  const dead = h('div', 'overlay dead', hud);
  dead.innerHTML = `<div class="ov-title">사망</div><div class="dd-killer"></div>
    <div class="dd-count"><span class="dd-label">재접속까지</span><span class="dd-num"></span></div>`;
  const ddKiller = dead.querySelector('.dd-killer') as HTMLElement;
  const ddNum = dead.querySelector('.dd-num') as HTMLElement;

  const cross = h('div', 'crosshair', hud, `<i class="ch-l"></i><i class="ch-r"></i><i class="ch-t"></i><i class="ch-b"></i><i class="ch-dot"></i><div class="hitmark"><i></i><i></i><i></i><i></i></div><svg class="ch-ring" viewBox="0 0 36 36"><circle cx="18" cy="18" r="15"/></svg>`);
  const hitmark = cross.querySelector('.hitmark') as HTMLElement;
  const chRing = cross.querySelector('.ch-ring circle') as SVGCircleElement;

  const board = h('div', 'scoreboard panel', hud);
  const bigmap = h('div', 'bigmap', hud);
  const bigCanvas = h('canvas', 'bigmap-cv', bigmap);
  bigCanvas.width = 640;
  bigCanvas.height = 640;
  h('div', 'bigmap-legend', bigmap, `<span><i class="lg me"></i>나</span><span><i class="lg pl"></i>플레이어</span><span><i class="lg rb"></i>적대 로봇</span><span><i class="lg vh"></i>차량</span><span><i class="lg bd"></i>무너진 건물</span><span class="lg-close"><b>M</b> 닫기</span>`);

  const menu = h('div', 'modal-back', hud);
  const help = h('div', 'modal-back', hud);
  const disc = h('div', 'modal-back disc', hud);

  // ------------------------------------------------------------ state
  const minimap = new Minimap();
  minimap.setMap(net.map);
  (window as unknown as { __cwMap?: Minimap }).__cwMap = minimap;
  let myId = net.myId;
  let lastRs: RenderState | null = null;
  let feedItems: { el: HTMLElement; t: number }[] = [];
  let booms: number[] = [];
  let chainToast: { el: HTMLElement; t: number } | null = null;
  let lastDeath: { by: string; cause: string; name: string; color: string } | null = null;
  let lastHp = -1;
  let lastSlow = 0;
  let lastMini = 0;
  let mouseX = innerWidth / 2;
  let mouseY = innerHeight / 2;
  let boardOpen = false;
  let bigOpen = false;
  let menuOpen = false;
  let helpOpen = false;
  let confirmReset = false;
  let disconnected = false;
  let destroyed = false;

  // ------------------------------------------------------------ helpers
  const colorOf = (id: string | number): string => {
    if (typeof id === 'string' && id) {
      const p = lastRs?.players.find((q) => q.id === id);
      if (p) return hex(PLAYER_COLORS[p.color % PLAYER_COLORS.length]);
      return '#e8e6ff';
    }
    if (id === '') return '#8a86a8';
    return '#ff4d5e'; // robots / vehicles
  };

  const actor = (ctx: EventCtx, id: string | number): string => {
    const name = id === '' ? '도시' : ctx.nameOf(id);
    const meCls = id === myId ? ' me' : '';
    return `<span class="nm${meCls}" style="--c:${colorOf(id)}">${esc(name)}</span>`;
  };

  const tauntFeedAt = new Map<string, number>(); // throttle V spam in the feed
  const pushFeed = (html: string, cls = '') => {
    const el = h('div', 'feed-line ' + cls, null, html);
    feed.prepend(el);
    feedItems.unshift({ el, t: performance.now() });
    while (feedItems.length > FEED_MAX) feedItems.pop()!.el.remove();
  };

  const toast = (html: string, cls = '', ms = 2200): HTMLElement => {
    const el = h('div', 'toast ' + cls, toastLayer, html);
    setTimeout(() => el.classList.add('out'), ms);
    setTimeout(() => el.remove(), ms + 500);
    return el;
  };

  const flashHit = (kill: boolean) => {
    hitmark.classList.remove('on', 'kill');
    void hitmark.offsetWidth;
    hitmark.classList.add('on');
    if (kill) hitmark.classList.add('kill');
  };

  const damageFrom = (ang: number) => {
    const el = h('div', 'dmg-dir', dmgLayer, '<i></i>');
    el.style.transform = `rotate(${(ang * 180) / Math.PI + 90}deg)`;
    setTimeout(() => el.remove(), 900);
    while (dmgLayer.childElementCount > 5) dmgLayer.firstElementChild?.remove();
  };

  const copyInvite = async () => {
    const url = `${location.origin}/?room=${net.roomCode}`;
    let ok = false;
    try {
      await navigator.clipboard.writeText(url);
      ok = true;
    } catch {
      const ta = h('textarea', '', document.body);
      ta.value = url;
      ta.select();
      try {
        ok = document.execCommand('copy');
      } catch {
        ok = false;
      }
      ta.remove();
    }
    uiSound(ok ? 'confirm' : 'error');
    toast(ok ? `초대 링크 복사됨 <small>${esc(url)}</small>` : `복사 실패 — ${esc(url)}`, 'small', 2600);
  };

  const renderMute = () => {
    setHtml(muteBtn, sfx.muted ? icon('mute') : icon('speaker'));
    toggle(muteBtn, 'off', sfx.muted);
  };

  const toggleMute = () => {
    sfx.setMuted(!sfx.muted);
    renderMute();
    if (!sfx.muted) uiSound('click');
    toast(sfx.muted ? '소리 꺼짐' : '소리 켜짐', 'small', 1000);
  };

  // ------------------------------------------------------------ modals
  const renderHelp = () => {
    help.innerHTML = `<div class="panel modal help">
      <div class="modal-title"><span class="en">CONTROLS</span> 조작법</div>
      <div class="help-grid">${CONTROLS.map(([k, d]) => `<div class="kc">${k.split(' · ').map((x) => `<span class="kcap">${esc(x)}</span>`).join('')}</div><div class="kd">${esc(d)}</div>`).join('')}</div>
      <div class="help-tip">목표: 매치는 5분 라운드 3번, 점수 합계 1등이 우승(시상대와 다음 매치 동안 도시 전광판에 이름). 쓰러뜨리고 떨어진 코인을 주워라 · 연속 처치는 점수 배수 · 마지막 1분은 2배. 1등(100점 이상)은 왕관을 쓰고 현상금 표적이 된다. 역전되면 모두에게 알림, 화면 위에 1등까지 남은 점수가 보인다. 마지막 1분에는 안전 구역이 줄어든다: 원 밖은 점점 더 아프다. 3연속 처치는 <b>폭주</b>: 20초 동안 이동 +15%, 피해 +25%(처치마다 +8초, 최대 30초)지만 모두에게 위치가 보이고, 폭주를 끝낸 사람은 +100. 꼴찌는 다음 매치 1라운드를 닭 옷을 입고 시작한다(능력 차이 없음). 방장은 Esc 메뉴에서 새 매치를 시작할 수 있다. 날씨(시계 옆 아이콘): 비는 총 25% 불발, 눈은 미끄러운 땅, 안개는 가까이만 보임, 뇌우는 번개(금고 건물 안은 안전).</div>
      <button class="btn clickable" data-act="close">알겠다 <span class="kcap">Enter</span> <span class="kcap">Esc</span> <span class="kcap">/</span></button></div>`;
  };

  const setHelp = (open: boolean) => {
    helpOpen = open;
    if (open) renderHelp();
    toggle(help, 'open', open);
    document.body.classList.toggle('cw-modal', open || menuOpen);
    if (open) (help.querySelector('button') as HTMLButtonElement | null)?.focus();
    else if (!menuOpen) (document.activeElement as HTMLElement | null)?.blur?.();
    uiSound(open ? 'open' : 'close');
  };

  const renderMenu = () => {
    const me = lastRs?.me;
    const host = !!me?.host;
    menu.dataset.host = String(host);
    const focusedAct = (document.activeElement as HTMLElement | null)?.dataset?.act;
    const resetBlock = confirmReset
      ? `<div class="confirm"><div>정말 맵을 초기화할까? 모두 리스폰되고 점수가 초기화된다.</div>
          <div class="row"><button class="btn danger clickable" data-act="reset-yes">초기화</button><button class="btn ghost clickable" data-act="reset-no">취소</button></div></div>`
      : `<button class="btn clickable ${host ? 'warn' : 'disabled'}" data-act="reset" ${host ? '' : 'disabled'}>맵 초기화 (새 라운드)</button>
         <button class="btn clickable ${host ? 'warn' : 'disabled'}" data-act="newmatch" ${host ? '' : 'disabled'}>새 매치 시작 (3라운드 합계 초기화)</button>
         ${host ? '' : '<div class="note">방장만 맵을 초기화하거나 새 매치를 시작할 수 있다</div>'}`;
    menu.innerHTML = `<div class="panel modal menu">
      <div class="modal-title"><span class="en">PAUSE</span> 메뉴 <small>↑↓ 이동 · Enter 선택 · Esc 닫기 (게임은 계속 진행 중)</small></div>
      <button class="btn clickable" data-act="resume">계속하기</button>
      <button class="btn ghost clickable" data-act="help">조작법</button>
      <button class="btn ghost clickable" data-act="aim">조준: ${esc(AIM_LABEL[getAimSetting()])}</button>
      <button class="btn ghost clickable" data-act="gore">유혈 효과: ${GORE_LABEL[getGore()]}</button>
      <button class="btn ghost clickable" data-act="mute">${sfx.muted ? '소리 켜기' : '소리 끄기'}</button>
      ${resetBlock}
      <button class="btn ghost clickable" data-act="invite">초대 링크 복사 · ${esc(net.roomCode)}</button>
      <button class="btn exit clickable" data-act="leave">나가기</button></div>`;
    // re-rendering replaces the buttons: keep the keyboard focus on the same choice
    if (focusedAct) (menu.querySelector(`[data-act="${focusedAct}"]:not([disabled])`) as HTMLButtonElement | null)?.focus();
  };

  /** Keyboard focus inside the open menu: the first (or a given) enabled button. */
  const focusMenu = (act?: string) => {
    const go = () => {
      const btns = [...menu.querySelectorAll<HTMLButtonElement>('button:not([disabled])')];
      const b = (act && btns.find((x) => x.dataset.act === act)) || btns[0];
      b?.focus();
    };
    go();
    // the menu is re-rendered inside the click that Enter produced; focus again once that event is done
    // only if focus has left the menu meanwhile: a fast ↓ must not be snapped back to the first item
    setTimeout(() => menuOpen && !menu.contains(document.activeElement) && go(), 0);
  };
  const moveMenuFocus = (dir: number) => {
    const root = helpOpen ? help : menu;
    const btns = [...root.querySelectorAll<HTMLButtonElement>('button:not([disabled])')];
    if (!btns.length) return;
    const i = btns.indexOf(document.activeElement as HTMLButtonElement);
    btns[(i + dir + btns.length) % btns.length].focus();
  };
  const setMenu = (open: boolean) => {
    menuOpen = open;
    confirmReset = false;
    if (open) renderMenu();
    toggle(menu, 'open', open);
    document.body.classList.toggle('cw-modal', open || helpOpen);
    if (open) focusMenu();
    else (document.activeElement as HTMLElement | null)?.blur?.();
    uiSound(open ? 'open' : 'close');
  };

  const onModalClick = (e: MouseEvent) => {
    const t = (e.target as HTMLElement).closest('[data-act]') as HTMLElement | null;
    if (!t) {
      if (e.target === menu) setMenu(false);
      if (e.target === help) setHelp(false);
      return;
    }
    const act = t.dataset.act;
    if (act !== 'close' && act !== 'resume') uiSound('click');
    switch (act) {
      case 'close':
        setHelp(false);
        break;
      case 'resume':
        setMenu(false);
        break;
      case 'help':
        setMenu(false);
        setHelp(true);
        break;
      case 'mute':
        toggleMute();
        renderMenu();
        focusMenu('mute');
        break;
      case 'aim':
        cycleAimSetting();
        renderMenu();
        focusMenu('aim');
        break;
      case 'gore':
        setGore(getGore() === 'full' ? 'low' : getGore() === 'low' ? 'off' : 'full');
        renderMenu();
        focusMenu('gore');
        break;
      case 'reset':
        confirmReset = true;
        renderMenu();
        focusMenu('reset-no');
        break;
      case 'reset-no':
        confirmReset = false;
        renderMenu();
        focusMenu('reset');
        break;
      case 'reset-yes':
        net.resetMap();
        setMenu(false);
        break;
      case 'newmatch':
        net.newMatch();
        setMenu(false);
        break;
      case 'invite':
        void copyInvite();
        break;
      case 'leave':
        (window as unknown as { __cwAllowLeave?: () => void }).__cwAllowLeave?.();
        location.href = location.origin + location.pathname;
        break;
      case 'reload':
        (window as unknown as { __cwAllowLeave?: () => void }).__cwAllowLeave?.();
        location.reload();
        break;
    }
  };
  // a mouse click must not leave focus on a HUD button (Space/Enter would press it again)
  const onAnyClick = (e: MouseEvent) => {
    if (e.detail > 0 && (e.target as HTMLElement).closest?.('.cw-hud button')) (document.activeElement as HTMLElement | null)?.blur?.();
  };
  hud.addEventListener('click', onAnyClick, true);
  menu.addEventListener('click', onModalClick);
  help.addEventListener('click', onModalClick);
  disc.addEventListener('click', onModalClick);
  roomChip.addEventListener('click', () => void copyInvite());
  muteBtn.addEventListener('click', toggleMute);
  helpBtn.addEventListener('click', () => setHelp(!helpOpen));
  menuBtn.addEventListener('click', () => setMenu(!menuOpen));

  // ------------------------------------------------------------ input
  const isTyping = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement | null;
    return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA');
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (isTyping(e) || disconnected) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return; // leave Cmd/Ctrl combos to the browser and macOS
    if ((menuOpen || helpOpen) && (e.code === 'ArrowUp' || e.code === 'ArrowDown')) {
      e.preventDefault();
      moveMenuFocus(e.code === 'ArrowUp' ? -1 : 1);
      return;
    }
    switch (e.code) {
      case 'Tab':
        e.preventDefault();
        if (!boardOpen) {
          boardOpen = true;
          renderBoard();
          toggle(board, 'open', true);
        }
        break;
      case 'KeyM':
        if (e.repeat) return;
        bigOpen = !bigOpen;
        toggle(bigmap, 'open', bigOpen);
        uiSound(bigOpen ? 'open' : 'close');
        lastMini = 0;
        break;
      case 'KeyN':
        if (!e.repeat) toggleMute();
        break;
      case 'F1':
      case 'Slash': // '/' or '?': F1 needs fn on a MacBook
        e.preventDefault();
        if (!e.repeat) setHelp(!helpOpen);
        break;
      case 'Escape':
        if (helpOpen) setHelp(false);
        else if (bigOpen) {
          bigOpen = false;
          toggle(bigmap, 'open', false);
        } else setMenu(!menuOpen);
        break;
    }
  };
  const onKeyUp = (e: KeyboardEvent) => {
    if (e.code === 'Tab') {
      e.preventDefault();
      boardOpen = false;
      toggle(board, 'open', false);
    }
  };
  const onBlur = () => {
    boardOpen = false;
    toggle(board, 'open', false);
  };
  const onMouse = (e: MouseEvent) => {
    mouseX = e.clientX;
    mouseY = e.clientY;
    cross.style.transform = `translate(${mouseX}px, ${mouseY}px)`;
  };
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);
  window.addEventListener('mousemove', onMouse, { passive: true });
  cross.style.transform = `translate(${mouseX}px, ${mouseY}px)`;

  // ------------------------------------------------------------ renderers
  const renderBoard = () => {
    const rs = lastRs;
    if (!rs) return;
    const rows = [...rs.players].sort((a, b) => b.kills - a.kills || b.chaos - a.chaos || a.deaths - b.deaths);
    board.innerHTML = `<div class="modal-title"><span class="en">SCOREBOARD</span> 점수판 <small>ROOM ${esc(net.roomCode)} · ${rs.players.length}/5</small></div>
      <table><thead><tr><th></th><th class="l">이름</th><th>처치</th><th>사망</th><th>연속</th><th>파괴</th></tr></thead><tbody>
      ${rows
        .map(
          (p, i) => `<tr class="${p.id === myId ? 'me' : ''}"><td class="rank">${i + 1}</td>
          <td class="l"><span class="sw" style="background:${hex(PLAYER_COLORS[p.color % PLAYER_COLORS.length])}"></span>${esc(p.name)}${p.host ? ` ${icon('crown', 'crown')}` : ''}</td>
          <td>${p.kills}</td><td>${p.deaths}</td><td>${p.streak || ''}</td><td class="chaos">${p.chaos}</td></tr>`,
        )
        .join('')}</tbody></table>`;
  };

  const renderPlayers = (rs: RenderState) => {
    const html = rs.players
      .map((p) => {
        const c = hex(PLAYER_COLORS[p.color % PLAYER_COLORS.length]);
        const hpPct = p.life === 'alive' ? Math.max(0, p.hp / PLAYER_MAX_HP) : p.life === 'downed' ? p.downHp / DOWNED_HP : 0;
        const state = p.life === 'downed' ? `<span class="ps down">다운</span>` : p.life === 'dead' ? `<span class="ps dead">${icon('skull')}</span>` : p.vehicle ? `<span class="ps veh">${icon('car')}</span>` : '';
        return `<div class="pl ${p.id === myId ? 'me' : ''} st-${p.life}" style="--c:${c}"><span class="sw"></span><span class="pn">${esc(p.name)}</span>${p.host ? icon('crown', 'crown') : ''}${state}<span class="mhp"><i style="width:${Math.round(hpPct * 100)}%"></i></span></div>`;
      })
      .join('');
    setHtml(plist, html);
  };

  // ------------------------------------------------------------ events
  const onEvent = (ev: GameEvent, ctx: EventCtx) => {
    myId = ctx.myId;
    lastRs = ctx.rs;
    const now = performance.now();
    switch (ev.t) {
      case 'hit':
        if (ev.by === myId && ev.by !== '' && ev.kind !== 'building' && ev.kind !== 'prop') flashHit(false);
        if (ev.target === myId && ev.kind === 'player') {
          const me = ctx.rs.me;
          const src = ev.by !== '' ? ctx.posOf(ev.by) : null;
          if (me && src && (src.x !== me.x || src.y !== me.y)) damageFrom(Math.atan2(src.y - me.y, src.x - me.x));
          hurtFlash.classList.remove('on');
          void hurtFlash.offsetWidth;
          hurtFlash.classList.add('on');
        }
        return;
      case 'kill': {
        const cause = CAUSE_ICON[ev.cause] ?? 'skull';
        const by = ev.by === ev.victim ? '' : ev.by;
        const mine = ev.by === myId || ev.victim === myId;
        pushFeed(`${by !== '' ? actor(ctx, by) : ''}<span class="cause">${icon(cause)}</span>${actor(ctx, ev.victim)}<span class="tag kill">${icon('skull')}</span>${ev.finisher ? '<span class="tag orange">마무리</span>' : ''}`, mine ? 'mine' : '');
        if (ev.by === myId && ev.victim !== myId) {
          flashHit(true);
          killBanner.innerHTML = `<span class="kb-en">ELIMINATED</span><span class="kb-name">${icon('skull')} ${actor(ctx, ev.victim)}</span>`;
          killBanner.classList.remove('on');
          void killBanner.offsetWidth;
          killBanner.classList.add('on');
        }
        if (ev.victim === myId) {
          lastDeath = { by: by === '' ? '' : String(by), cause: ev.cause, name: by === '' ? '도시' : ctx.nameOf(by), color: colorOf(by) };
        }
        return;
      }
      case 'down': {
        const cause = CAUSE_ICON[ev.cause] ?? 'skull';
        const by = ev.by === ev.victim ? '' : ev.by;
        pushFeed(`${by !== '' ? actor(ctx, by) : ''}<span class="cause">${icon(cause)}</span>${actor(ctx, ev.victim)}<span class="tag down">다운</span>`, ev.victim === myId || ev.by === myId ? 'mine' : '');
        if (ev.victim === myId) lastDeath = { by: String(by), cause: ev.cause, name: by === '' ? '도시' : ctx.nameOf(by), color: colorOf(by) };
        return;
      }
      case 'streak':
        if (ev.n >= 2) pushFeed(`${actor(ctx, ev.id)}<span class="tag orange">×${ev.n} 연속 처치!</span>`, ev.id === myId ? 'mine' : '');
        return;
      case 'disaster': {
        const name = DISASTERS[ev.kind].name;
        const what =
          ev.kind === 'blackout' ? '도시 전체 정전! 지도도 꺼진다' : ev.kind === 'strike' ? '1등 주변이 폭격 구역 · 빨간 원 밖으로 피하라' : '모든 적대 로봇이 1등을 사냥한다';
        if (ev.phase === 'warn') {
          pushFeed(`<span class="cause orange">!</span><span class="tag orange">${name} ${Math.round(ev.left)}초 전</span>`, 'sys');
          toast(`<span class="en">CITY ALERT</span>${name} ${Math.round(ev.left)}초 전 · ${what}`, 'big orange', 3200);
        } else if (ev.phase === 'start') {
          pushFeed(`<span class="cause orange">!</span><span class="tag orange">${name} 시작</span>`, 'sys');
          if (ev.kind === 'strike') toast(`<span class="en">ORBITAL STRIKE</span>폭격까지 ${Math.round(ev.left)}초! 빨간 원 밖으로`, 'big orange', 2600);
        } else {
          pushFeed(`<span class="cause">!</span><span class="tag">${name} 끝</span>`, 'sys');
        }
        return;
      }
      case 'buildingLoot':
        pushFeed(`<span class="cause yellow">✦</span><span class="tag">무너진 건물에서 아이템 ${ev.items.length}개</span>`, 'sys');
        return;
      case 'vaultStart':
        pushFeed(`${actor(ctx, ev.by)}<span class="cause yellow">▣</span><span class="tag orange">금고 여는 중!</span>`, ev.by === myId ? 'mine' : '');
        return;
      case 'heli': {
        const KO: Record<string, string> = { player: '사람', vehicle: '차', npc: '로봇', prop: '물건' };
        if (ev.phase === 'board') pushFeed(`${actor(ctx, ev.by)}<span class="cause yellow">✈</span><span class="tag">헬기 이륙</span>`, ev.by === myId ? 'mine' : '');
        else if (ev.phase === 'grab' && ev.kind === 'player' && ev.target) {
          pushFeed(`${actor(ctx, ev.by)}<span class="cause yellow">✈</span><span class="tag orange">집게로 ${actor(ctx, ev.target)} 납치!</span>`, ev.by === myId || ev.target === myId ? 'mine' : '');
          if (ev.target === myId) toast(`<span class="en">GRABBED</span>헬기 집게에 잡혔다! Space 연타로 탈출`, 'big orange', 2200);
        } else if (ev.phase === 'grab' && ev.by === myId) toast(`${KO[ev.kind ?? ''] ?? '물건'}을(를) 집었다 · E로 떨어뜨리기`, '', 1400);
        else if (ev.phase === 'breakFree' && ev.target) pushFeed(`${actor(ctx, ev.target)}<span class="cause yellow">✈</span><span class="tag">집게에서 탈출</span>`, ev.target === myId ? 'mine' : '');
        else if (ev.phase === 'crash') {
          pushFeed(`${ev.by ? actor(ctx, ev.by) : ''}<span class="cause red">✈</span><span class="tag red">헬기 격추!</span>`, ev.by === myId ? 'mine' : 'sys');
          toast(`<span class="en">MAYDAY</span>헬기가 추락한다!`, 'big orange', 1800);
        } else if (ev.phase === 'spawn') pushFeed(`<span class="cause yellow">✈</span><span class="tag">헬기 착륙장에 새 헬기</span>`, 'sys');
        return;
      }
      case 'vaultOpen':
        pushFeed(`${actor(ctx, ev.by)}<span class="cause yellow">▣</span><span class="tag orange">금고 털기 성공!</span>`, ev.by === myId ? 'mine' : '');
        if (ev.by === myId) toast(`<span class="en">VAULT</span>RPG-9 로켓 8발 + 방어구 최대 + 공격력·속도`, 'big orange', 2600);
        return;
      case 'capsuleIncoming':
        pushFeed(`<span class="cause yellow">▼</span><span class="tag orange">보급 캡슐 낙하 ${ev.in}초 전</span>`, 'sys');
        toast(`<span class="en">SUPPLY DROP</span>보급 캡슐 낙하! ${ev.in}초 · 지도의 빨간 표시로`, 'big orange', 2600);
        return;
      case 'emote': {
        if (ev.kind !== 'taunt') return;
        const nowMs = performance.now();
        if (nowMs - (tauntFeedAt.get(ev.id) ?? -1e9) < 1500) return;
        tauntFeedAt.set(ev.id, nowMs);
        pushFeed(`${actor(ctx, ev.id)}<span class="tag orange">도발!</span>`, ev.id === myId ? 'mine' : 'dim');
        return;
      }
      case 'tauntMark':
        pushFeed(`${actor(ctx, ev.id)}<span class="cause">▶</span>${actor(ctx, ev.victim)}<span class="tag kill">시체 앞에서 도발</span>`, ev.id === myId || ev.victim === myId ? 'mine' : '');
        return;
      case 'capsuleLanded':
        pushFeed(`<span class="cause yellow">▼</span><span class="tag">보급 캡슐 착지 · 먼저 가서 열어라</span>`, 'sys');
        return;
      case 'lastMinute':
        pushFeed(`<span class="cause yellow">${icon('crown')}</span><span class="tag orange">마지막 1분! 점수 2배</span>`, 'sys');
        toast(`<span class="en">LAST MINUTE</span>마지막 1분! 점수 2배`, 'big orange', 2400);
        return;
      case 'pickup':
        if (ev.kind === 'capsule') pushFeed(`${actor(ctx, ev.by)}<span class="cause yellow">▼</span><span class="tag orange">보급 캡슐 획득!</span>`, ev.by === myId ? 'mine' : '');
        if (ev.kind === 'coin' && (ev.value ?? 0) >= 50) {
          pushFeed(`${actor(ctx, ev.by)}<span class="cause yellow">$</span><span class="tag">코인 +${ev.value}</span>`, ev.by === myId ? 'mine' : '');
        }
        if (ev.by === myId && ev.kind !== 'coin') {
          const label =
            ev.kind === 'med' ? '회복 키트' : ev.kind === 'dmg' ? '공격력 강화' : ev.kind === 'speed' ? '속도 강화' : ev.kind === 'armor' ? '방어구' : ev.kind === 'capsule' ? '보급 캡슐: RPG-9 로켓 8발 + 방어구 + 공격력' : ev.kind === 'capsuleDrop' ? '' : SPECIALS[ev.kind].name;
          toast(`<span class="en">PICKUP</span>${esc(label)}${ev.kind in SPECIALS ? ' · 3번 슬롯' : ''}`, 'small', 1300);
        }
        return;
      case 'npcKill':
        if (typeof ev.by === 'string' && ev.by !== '' && ev.kind !== 'civ') {
          pushFeed(`${actor(ctx, ev.by)}<span class="cause">${icon('blaster')}</span><span class="nm" style="--c:#ff4d5e">${ev.kind === 'drone' ? 'DRONE' : 'ENFORCER'}</span>${icon('robot', 'robot-ic')}`, ev.by === myId ? 'mine' : 'dim');
        }
        if (ev.by === myId) flashHit(true);
        return;
      case 'vehicleDestroyed':
        pushFeed(`${actor(ctx, ev.by)}<span class="cause orange">${icon('car')}</span><span class="tag orange">차량 폭파</span>`, ev.by === myId ? 'mine' : '');
        return;
      case 'buildingDestroyed':
        pushFeed(`${actor(ctx, ev.by)}<span class="cause orange">${icon('building')}</span><span class="tag orange">건물 붕괴</span>`, ev.by === myId ? 'mine' : '');
        toast(`<span class="en">COLLAPSE</span>건물 붕괴!`, 'big orange', 1900);
        minimap.dirty = true;
        return;
      case 'buildingStage':
        minimap.dirty = true;
        return;
      case 'explosion': {
        booms = booms.filter((t) => now - t < 1000);
        booms.push(now);
        if (booms.length >= 3) {
          const html = `<span class="en">CHAIN REACTION</span>연쇄 폭발 ×${booms.length}!`;
          if (chainToast && now - chainToast.t < 1600 && chainToast.el.isConnected) {
            chainToast.el.innerHTML = html;
            chainToast.el.classList.remove('bump');
            void chainToast.el.offsetWidth;
            chainToast.el.classList.add('bump');
          } else {
            chainToast = { el: toast(html, 'big chain', 2000), t: now };
          }
          chainToast.t = now;
        }
        return;
      }
      case 'join':
        pushFeed(`<span class="cause green">${icon('join')}</span><span class="nm" style="--c:${colorOf(ev.id)}">${esc(ev.name)}</span><span class="tag">입장</span>`, 'sys');
        return;
      case 'leave':
        pushFeed(`<span class="cause dimc">${icon('leave')}</span><span class="nm" style="--c:#8a86a8">${esc(ev.name)}</span><span class="tag">퇴장</span>`, 'sys');
        return;
      case 'host':
        pushFeed(`<span class="cause yellow">${icon('crown')}</span>${actor(ctx, ev.id)}<span class="tag">방장</span>`, 'sys');
        return;
      case 'mapReset':
        pushFeed(`<span class="cause cyan">${icon('reset')}</span>${actor(ctx, ev.by)}<span class="tag">새 라운드</span>`, 'sys');
        toast(`<span class="en">NEW ROUND</span>맵 초기화 — 새 도시!`, 'big cyan', 2600);
        lastDeath = null;
        return;
      case 'respawn':
        if (ev.id === myId) lastDeath = null;
        return;
      default:
        return;
    }
  };

  // ------------------------------------------------------------ per frame
  const update = (rs: RenderState, ctx: EventCtx) => {
    if (destroyed) return;
    lastRs = rs;
    myId = ctx.myId;
    const now = performance.now();
    const me = rs.me;

    // feed ageing
    for (let i = feedItems.length - 1; i >= 0; i--) {
      const it = feedItems[i];
      const age = now - it.t;
      if (age > FEED_LIFE + 600) {
        it.el.remove();
        feedItems.splice(i, 1);
      } else if (age > FEED_LIFE) toggle(it.el, 'fade', true);
    }

    // slow refresh (5 Hz)
    if (now - lastSlow > 200) {
      lastSlow = now;
      setText(rcCode, net.roomCode);
      const ping = Math.round(net.pingMs);
      setText(rcPing, `${ping}ms`);
      toggle(rcPing, 'bad', ping > 150);
      renderPlayers(rs);
      if (boardOpen) renderBoard();
      if (menuOpen && !confirmReset) {
        const hostNow = !!me?.host;
        if (menu.dataset.host !== String(hostNow)) {
          menu.dataset.host = String(hostNow);
          renderMenu();
        }
      }
    }

    // minimap (~15 Hz)
    if (now - lastMini > 66) {
      lastMini = now;
      if (minimap.dirty) minimap.rebuild(net.destr);
      const bounty = net.roundInfo?.phase === 'play' ? net.roundInfo.leader : '';
      const dis = net.roundInfo?.disaster ?? null;
      minimap.disaster = dis;
      minimap.zone = net.roundInfo?.phase === 'play' ? net.roundInfo.zone ?? null : null;
      minimap.draw(mini, rs, myId, now, false, bounty);
      if (bigOpen) minimap.draw(bigCanvas, rs, myId, now, true, bounty);
    }

    if (!me) return;
    const alive = me.life === 'alive';

    // hp
    const hp = alive ? Math.max(0, Math.round(me.hp)) : 0;
    if (hp !== lastHp) {
      setText(hpNum, String(hp));
      const per = PLAYER_MAX_HP / segs.length;
      const tier = hp > 60 ? 'hi' : hp > 30 ? 'mid' : 'lo';
      for (let i = 0; i < segs.length; i++) {
        const f = Math.max(0, Math.min(1, (hp - i * per) / per));
        setStyle(segs[i], '--f', f.toFixed(2));
        toggle(segs[i], 'mid', tier === 'mid');
        toggle(segs[i], 'lo', tier === 'lo');
      }
      toggle(status, 'lowhp', alive && hp <= 30);
      lastHp = hp;
    }
    setStyle(stamFill, 'width', `${Math.round((me.stamina / STAMINA_MAX) * 100)}%`);
    toggle(stam, 'low', me.stamina < 30);
    toggle(stam, 'sprint', me.sprinting);

    // vignette for low hp / downed
    const lowF = me.life === 'downed' ? 1 : alive ? Math.max(0, Math.min(1, (40 - me.hp) / 30)) : 0;
    setStyle(vignette, 'opacity', lowF.toFixed(2));

    // spawn protection
    toggle(protect, 'on', alive && me.protectT > 0);
    if (me.protectT > 0) {
      setText(protectNum, me.protectT.toFixed(1));
      setStyle(protect, '--p', String(Math.min(1, me.protectT / SPAWN_PROTECTION)));
    }

    // weapons: slot 3 is the found weapon (or an empty slot)
    const special = me.weapon === 'shotgun' || me.weapon === 'smg' || me.weapon === 'rocket';
    toggle(slots[0], 'active', me.weapon === 'blaster');
    toggle(slots[1], 'active', me.weapon === 'blade');
    toggle(slots[2], 'active', special);
    toggle(slots[2], 'empty', !me.special);
    setHtml(specName, me.special ? `${SPECIALS[me.special].name} <b>${me.specialAmmo}</b>` : '빈 슬롯');
    // loot strip: power-up stacks and armour
    const lootBits: string[] = [];
    if (me.dmgUp > 0) lootBits.push(`<span class="lt dmg">공격력 ×${me.dmgUp}</span>`);
    if (me.speedUp > 0) lootBits.push(`<span class="lt spd">속도 ×${me.speedUp}</span>`);
    if (me.armor > 0) lootBits.push(`<span class="lt arm">방어구 ${Math.round(me.armor)}<i style="width:${Math.round((me.armor / POWERUP.armorMax) * 100)}%"></i></span>`);
    setHtml(loot, lootBits.join(''));
    toggle(loot, 'on', lootBits.length > 0);
    if (special && me.special) {
      toggle(reload, 'on', false);
      toggle(ammo, 'empty', me.specialAmmo <= 2);
      setHtml(ammoMain, `${me.specialAmmo}<small>/${SPECIALS[me.special].ammo}</small>`);
      setText(ammoSub, SPECIALS[me.special].name);
    } else if (me.weapon === 'blaster') {
      const reloading = me.reloadT > 0;
      setHtml(ammoMain, reloading ? '<span class="rl">재장전</span>' : `${me.ammo}<small>/${WEAPONS.blaster.mag}</small>`);
      setText(ammoSub, reloading ? 'RELOADING' : me.ammo === 0 ? 'R 재장전' : 'BLASTER');
      toggle(ammo, 'empty', !reloading && me.ammo <= 3);
      toggle(reload, 'on', reloading);
      if (reloading) setStyle(reloadFill, 'width', `${Math.round((1 - me.reloadT / WEAPONS.blaster.reload) * 100)}%`);
    } else {
      toggle(reload, 'on', false);
      toggle(ammo, 'empty', false);
      setHtml(ammoMain, '<span class="inf">∞</span>');
      setText(ammoSub, 'ENERGY BLADE');
    }
    for (let i = 0; i < pips.length; i++) {
      const full = i < me.grenades;
      const charging = i === me.grenades && me.grenades < GRENADE.maxCharges;
      toggle(pips[i], 'full', full);
      toggle(pips[i], 'charging', charging);
      if (charging) setStyle(pips[i], '--p', `${Math.round((1 - me.grenadeT / GRENADE.rechargeTime) * 360)}deg`);
    }

    // vehicle
    const v = me.vehicle ? rs.vehicles.find((q) => q.id === me.vehicle) : undefined;
    toggle(vpanel, 'on', !!v);
    if (v) {
      const spec = VEHICLES[v.kind];
      setText(vpKind, VEHICLE_KO[v.kind]);
      setText(vpSeat, me.seat === 0 ? '운전석' : '동승석');
      setText(vpNum, String(Math.round(Math.hypot(v.vx, v.vy) * 0.9)));
      const f = Math.max(0, v.hp / spec.maxHp);
      setStyle(vpFill, 'width', `${Math.round(f * 100)}%`);
      toggle(vpanel, 'crit', f < 0.3);
      toggle(vpanel, 'burning', v.cond === 'burning');
    }

    // context prompt (unused since the friend revive was removed; kept for future prompts)
    setHtml(prompt, '');
    toggle(prompt, 'on', false);
    setStyle(chRing, 'stroke-dashoffset', '94.2');
    toggle(cross, 'reviving', false);
    toggle(cross, 'blade', me.weapon === 'blade');
    toggle(cross, 'reload', me.weapon === 'blaster' && me.reloadT > 0);

    // downed / dead overlays
    toggle(downed, 'on', me.life === 'downed');
    if (me.life === 'downed') {
      setText(dnT, `${Math.max(0, me.downT).toFixed(1)}초`);
      setText(dnHp, String(Math.max(0, Math.round(me.downHp))));
      setStyle(dnBleed, 'width', `${Math.max(0, (me.downT / DOWNED_BLEED_TIME) * 100).toFixed(1)}%`);
      setStyle(dnDhp, 'width', `${Math.max(0, (me.downHp / DOWNED_HP) * 100).toFixed(1)}%`);
    }
    toggle(dead, 'on', me.life === 'dead');
    toggle(hud, 'is-dead', me.life === 'dead');
    toggle(hud, 'is-downed', me.life === 'downed');
    if (me.life === 'dead') {
      const d = lastDeath;
      const killer = d
        ? d.by === '' || d.by === myId
          ? `<span class="cause">${icon((CAUSE_ICON[d.cause] ?? 'skull') as IconName)}</span> ${esc(CAUSE_KO[d.cause] ?? '사고')}`
          : `<span class="dd-by">처치</span><span class="nm" style="--c:${d.color}">${esc(d.name)}</span><span class="cause">${icon((CAUSE_ICON[d.cause] ?? 'skull') as IconName)}</span><span class="dd-cause">${esc(CAUSE_KO[d.cause] ?? '')}</span>`
        : '';
      setHtml(ddKiller, killer);
      setText(ddNum, Math.max(0, me.respawnT).toFixed(1));
    }
  };

  // ------------------------------------------------------------ public
  renderMute();
  try {
    // The in-game walkthrough (Coach) teaches first-timers; the full key list stays on F1 / '?'.
    localStorage.setItem(HELP_KEY, '1');
  } catch {
    /* ignore */
  }

  const api: Hud = {
    onEvent,
    update,
    setMapReset(map: CityMap) {
      minimap.setMap(map);
      lastMini = 0;
    },
    showDisconnected(reason: string) {
      disconnected = true;
      disc.innerHTML = `<div class="panel modal discon"><div class="modal-title"><span class="en">SIGNAL LOST</span> 연결 끊김</div>
        <div class="disc-reason">${esc(reason || '서버와의 연결이 끊어졌다')}</div>
        <div class="row"><button class="btn clickable" data-act="reload">다시 연결</button><button class="btn ghost clickable" data-act="leave">타이틀로</button></div></div>`;
      toggle(disc, 'open', true);
      (disc.querySelector('button') as HTMLButtonElement | null)?.focus();
      uiSound('error');
    },
    destroy() {
      destroyed = true;
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('mousemove', onMouse);
      document.body.classList.remove('cw-ingame');
      hud.remove();
    },
  };
  return api;
};

