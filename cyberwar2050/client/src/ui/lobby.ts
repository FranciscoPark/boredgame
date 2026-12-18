// Title screen: animated neon logo over a procedural skyline, nickname + create / join.
import type { CreateLobby, JoinRequest, Lobby } from '../contracts.ts';
import { NAME_MAX } from '../../../shared/constants.ts';
import { h } from './dom.ts';
import { Skyline } from './skyline.ts';
import { uiSound } from '../audio/engine.ts';

const NAME_KEY = 'cw2050.name';

const TICKER = [
  '속보 — 네오서울 7구역 연료 저장소 또 폭발, 시 당국 "원래 그런 곳"',
  'ENFORCER 경비 로봇 리콜 거부',
  '오늘의 날씨: 산성비 90%, 네온 100%',
  '시민봇 노조 "우리를 치지 말아 달라"',
  '건물 붕괴 보험료 2050% 인상',
  'GRID TAXI 무인 차량 도난 신고 급증',
];

export const createLobby: CreateLobby = (root) => {
  const el = h('div', 'cw-lobby', root);
  const bg = h('canvas', 'lb-bg', el);
  h('div', 'lb-scan', el);
  h('div', 'lb-vig', el);
  h('div', 'lb-ticker', el, `<span>${TICKER.join('　　◆　　')}</span>`);
  const sky = new Skyline(bg);

  const main = h('div', 'lb-main', el);
  h('div', 'lb-kicker', main, 'NEO-SEOUL // 5 PLAYER SANDBOX');
  h('div', 'lb-logo', main, 'CYBER WAR<span class="yr">2050</span>').dataset.text = 'CYBER WAR';
  h('div', 'lb-tag', main, '다섯 명. 하나의 도시. 전부 부숴도 된다.');

  const card = h('form', 'lb-card panel', main);
  card.autocomplete = 'off';
  const nameField = h('div', 'lb-field', card, `<label><span>닉네임</span><span class="en">CALLSIGN</span></label>`);
  const nameIn = h('input', 'lb-input', nameField);
  nameIn.maxLength = NAME_MAX;
  nameIn.placeholder = `최대 ${NAME_MAX}자`;
  nameIn.spellcheck = false;
  const createBtn = h('button', 'lb-btn', card, '방 만들기 <span class="en">NEW ROOM</span>');
  createBtn.type = 'button';
  h('div', 'lb-or', card, 'OR JOIN');
  const joinRow = h('div', 'lb-join', card);
  const codeIn = h('input', 'lb-input lb-code', joinRow);
  codeIn.maxLength = 4;
  codeIn.placeholder = 'CODE';
  codeIn.spellcheck = false;
  const joinBtn = h('button', 'lb-btn cyan', joinRow, '참가');
  joinBtn.type = 'button';
  h('div', 'lb-keys', card, `<span class="kcap">Enter</span> 방 만들기 · 코드를 넣고 <span class="kcap">Enter</span> 참가 · <span class="kcap">Tab</span> 다음 칸`);
  const err = h('div', 'lb-err', card);
  h('div', 'lb-busy', card, 'CONNECTING');

  h(
    'div',
    'lb-controls',
    main,
    [
      ['← ↑ ↓ →', '이동'],
      ['Z', '공격 (자동 조준)'],
      ['X', '수류탄'],
      ['C', '근접'],
      ['Q', '무기'],
      ['Shift', '달리기'],
      ['Space', '구르기'],
      ['E', '탑승 · 구조'],
      ['/', '전체 조작법'],
      ['마우스', '없어도 된다'],
    ]
      .map(([k, d]) => `<span><span class="kcap">${k}</span>${d}</span>`)
      .join(''),
  );
  h(
    'div',
    'lb-foot',
    el,
    `<span>CYBER WAR 2050 — 모든 그래픽과 사운드는 코드로 생성 · 폰트: Galmuri, Silkscreen, VT323 (SIL OFL)</span><span class="en">BUILD 2050.1 // PHASE 1</span>`,
  );

  // ------------------------------------------------------------ state
  try {
    nameIn.value = localStorage.getItem(NAME_KEY) ?? '';
  } catch {
    /* ignore */
  }
  const params = new URLSearchParams(location.search);
  const preCode = (params.get('room') ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
  if (preCode) {
    codeIn.value = preCode;
    joinBtn.innerHTML = '참가 ▶';
    joinBtn.classList.add('primary');
  }

  let resolver: ((r: JoinRequest) => void) | null = null;
  let busy = false;

  const showError = (message: string) => {
    err.textContent = message;
    err.classList.remove('shake');
    void err.offsetWidth;
    err.classList.add('shake');
    uiSound('error');
  };

  const submit = (action: 'create' | 'join') => {
    if (busy) return;
    const name = nameIn.value.trim();
    if (!name) {
      showError('닉네임을 입력하자');
      nameIn.focus();
      return;
    }
    if (name.length > NAME_MAX) {
      showError(`닉네임은 ${NAME_MAX}자까지`);
      return;
    }
    const code = codeIn.value.trim().toUpperCase();
    if (action === 'join' && !/^[A-Z0-9]{4}$/.test(code)) {
      showError('방 코드는 4글자');
      codeIn.focus();
      return;
    }
    try {
      localStorage.setItem(NAME_KEY, name);
    } catch {
      /* ignore */
    }
    err.textContent = '';
    uiSound('confirm');
    const req: JoinRequest = action === 'join' ? { name, action, code } : { name, action };
    const r = resolver;
    resolver = null;
    r?.(req);
  };

  createBtn.addEventListener('click', () => submit('create'));
  joinBtn.addEventListener('click', () => submit('join'));
  card.addEventListener('submit', (e) => e.preventDefault());
  codeIn.addEventListener('input', () => {
    const v = codeIn.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
    if (v !== codeIn.value) codeIn.value = v;
  });
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (document.activeElement === codeIn || codeIn.value.trim().length === 4) submit('join');
    else submit('create');
  };
  el.addEventListener('keydown', onKey);
  for (const b of [createBtn, joinBtn]) b.addEventListener('mouseenter', () => !busy && uiSound('hover'));
  // first gesture anywhere on the title unlocks audio (title ambience starts)
  el.addEventListener('pointerdown', () => uiSound('hover'), { once: true });

  setTimeout(() => (preCode && nameIn.value ? joinBtn : nameIn).focus(), 50);

  const lobby: Lobby = {
    waitForSubmit() {
      return new Promise<JoinRequest>((res) => {
        resolver = res;
      });
    },
    showError(message: string) {
      lobby.setBusy(false);
      showError(message);
    },
    setBusy(b: boolean) {
      busy = b;
      el.classList.toggle('busy', b);
      createBtn.disabled = b;
      joinBtn.disabled = b;
      nameIn.disabled = b;
      codeIn.disabled = b;
    },
    hide() {
      el.classList.add('hide');
      el.removeEventListener('keydown', onKey);
      setTimeout(() => {
        sky.stop();
        el.remove();
      }, 650);
    },
  };
  return lobby;
};
