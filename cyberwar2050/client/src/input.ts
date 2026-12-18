// Keyboard + mouse -> InputIntent. Edge flags ("pressed this frame") latch until read() consumes them.
// Keys owned by the HUD (Tab, M, N, Esc, F1, Enter for the walkthrough) are deliberately not used here.
// Keyboard-only layout: arrows (or WASD) move, Z attack/use, X grenade, C quick melee (J K L also work), Space dodge, Shift sprint, E interact.
// Emotes on the left hand: V taunt, B cycles wave -> dance -> flex (one per press).
import type Phaser from 'phaser';
import type { InputIntent } from './contracts.ts';
import { getAimSetting, onAimSetting } from './settings.ts';

export type AimMode = 'mouse' | 'keyboard';

export interface InputController {
  read(): InputIntent;
  /** Which aiming the player used last: the mouse (move/click) or the keyboard (J/K/L). */
  readonly aimMode: AimMode;
  /** Angle of the last non-zero movement input (keyboard facing). */
  readonly facing: number;
  /** true while the pointer is over the game canvas (used for aim lookahead) */
  readonly pointerWorld: { x: number; y: number } | null;
  destroy(): void;
}

function typingInDom(): boolean {
  // a menu or help panel is open: arrows/Enter/Space drive the menu, not the character
  if (document.body.classList.contains('cw-modal')) return true;
  const el = document.activeElement as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

const GAME_CODES = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'ShiftLeft', 'ShiftRight', 'Space', 'KeyE', 'KeyF', 'KeyG', 'KeyR', 'KeyH', 'KeyQ', 'Digit1', 'Digit2', 'Digit3', 'Digit4',
  'KeyJ', 'KeyK', 'KeyL', 'KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB',
]);
// Keys that mean "I am aiming with the keyboard": attack, grenade, melee on the right hand.
const KEYBOARD_AIM_CODES = new Set(['KeyZ', 'KeyX', 'KeyC', 'KeyJ', 'KeyK', 'KeyL']);

// Slots sent to the server: 1 blaster, 2 blade, 4 found weapon (keys 3 and 4). The heal beam is gone.
const B_CYCLE = [1, 2, 4]; // wave, dance, flex (EMOTES index + 1)
const SPECIAL_SLOT = 3; // server and net client accept slots 1..3; 3 = the found weapon
/** Cycle 1 -> 2 -> found weapon, skipping the found weapon while the player has none. */
function nextSlot(cur: number, dir: 1 | -1): number {
  const hasSpecial = !!window.__cw?.state().me?.special;
  const order = hasSpecial ? [1, 2, SPECIAL_SLOT] : [1, 2];
  const i = Math.max(0, order.indexOf(cur));
  return order[(i + dir + order.length) % order.length];
}

/**
 * @param anchor world position of the local player (aim origin), or null when not spawned
 */
export function createInput(scene: Phaser.Scene, anchor: () => { x: number; y: number } | null): InputController {
  const held = new Set<string>();
  const edges = { dodge: false, interact: false, melee: false, grenade: false, reload: false, horn: false };
  let fire = false;
  let emote = 0; // edge: InputFrame.emote for this frame
  let nextCycle = 0; // B cycles through B_CYCLE
  let slot = 1;
  let aim = 0;
  let lastWheel = 0;
  let pointerWorld: { x: number; y: number } | null = null;
  // Keyboard-first: the aim setting (Esc menu, remembered) decides whether the pointer may aim at all.
  //   keyboard (default): never mouse aim; clicks still fire, using keyboard aim
  //   auto: a big deliberate mouse movement or a click switches to mouse aim, J/K/L back to keyboard
  //   mouse: always mouse aim; the wheel switches weapons
  let aimMode: AimMode = getAimSetting() === 'mouse' ? 'mouse' : 'keyboard';
  const offSetting = onAimSetting((st) => {
    aimMode = st === 'mouse' ? 'mouse' : 'keyboard';
    mouseTravel = 0;
  });
  let facing = 0;
  let mouseTravel = 0;
  let lastMouse = { x: -1, y: -1 };

  const onKeyDown = (e: KeyboardEvent) => {
    if (typingInDom()) return;
    // macOS sends no keyup for keys released while Cmd is held: drop everything so nothing sticks
    if (e.metaKey || e.code === 'MetaLeft' || e.code === 'MetaRight') {
      held.clear();
      fire = false;
      return;
    }
    if (!GAME_CODES.has(e.code)) return;
    if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
    if (e.repeat) return;
    held.add(e.code);
    if (KEYBOARD_AIM_CODES.has(e.code) && getAimSetting() !== 'mouse') aimMode = 'keyboard';
    switch (e.code) {
      case 'Space':
        edges.dodge = true;
        break;
      case 'KeyE':
        edges.interact = true;
        break;
      case 'KeyF':
        edges.melee = true;
        break;
      case 'KeyC':
      case 'KeyL':
        edges.melee = true;
        break;
      case 'KeyG':
      case 'KeyX':
      case 'KeyK':
        edges.grenade = true;
        break;
      case 'KeyV':
        emote = 3; // taunt
        break;
      case 'KeyB':
        emote = B_CYCLE[nextCycle];
        nextCycle = (nextCycle + 1) % B_CYCLE.length;
        break;
      case 'KeyR':
        edges.reload = true;
        break;
      case 'KeyH':
        edges.horn = true;
        break;
      case 'KeyQ':
        slot = nextSlot(slot, 1);
        break;
      case 'Digit1':
        slot = 1;
        break;
      case 'Digit2':
        slot = 2;
        break;
      case 'Digit3':
      case 'Digit4':
        slot = SPECIAL_SLOT;
        break;
    }
  };
  const onKeyUp = (e: KeyboardEvent) => {
    if (e.code === 'MetaLeft' || e.code === 'MetaRight') held.clear();
    held.delete(e.code);
  };
  const onBlur = () => {
    held.clear();
    fire = false;
  };
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);

  const canvas = scene.game.canvas;
  const onContext = (e: Event) => e.preventDefault();
  canvas.addEventListener('contextmenu', onContext);
  scene.input.mouse?.disableContextMenu();

  const onDown = (p: Phaser.Input.Pointer) => {
    if (getAimSetting() !== 'keyboard') aimMode = 'mouse';
    if (p.rightButtonDown()) edges.grenade = true;
    if (p.leftButtonDown()) fire = true;
  };
  const onUp = (p: Phaser.Input.Pointer) => {
    if (!p.leftButtonDown()) fire = false;
  };
  const onWheel = (_p: unknown, _o: unknown, _dx: number, dy: number) => {
    // two-finger trackpad scrolls arrive as wheel events: weapon switching by wheel is opt-in (mouse setting)
    if (getAimSetting() !== 'mouse') return;
    const now = performance.now();
    if (now - lastWheel < 110 || dy === 0) return;
    lastWheel = now;
    slot = nextSlot(slot, dy > 0 ? 1 : -1);
  };
  // 'auto' only: a deliberate movement (not a resting palm or a brushed trackpad) switches to mouse aiming.
  // Travel decays fast, so only ~150 px within a fraction of a second counts.
  const onMove = (p: Phaser.Input.Pointer) => {
    if (lastMouse.x >= 0) mouseTravel += Math.hypot(p.x - lastMouse.x, p.y - lastMouse.y);
    lastMouse = { x: p.x, y: p.y };
    if (getAimSetting() === 'auto' && mouseTravel > 150) {
      aimMode = 'mouse';
      mouseTravel = 0;
    }
  };
  const decay = window.setInterval(() => (mouseTravel = Math.max(0, mouseTravel * 0.5 - 10)), 150);
  scene.input.on('pointermove', onMove);
  scene.input.on('pointerdown', onDown);
  scene.input.on('pointerup', onUp);
  scene.input.on('pointerupoutside', onUp);
  scene.input.on('wheel', onWheel);

  const axis = (neg: string[], pos: string[]) => (pos.some((k) => held.has(k)) ? 1 : 0) - (neg.some((k) => held.has(k)) ? 1 : 0);

  return {
    get pointerWorld() {
      return pointerWorld;
    },
    get aimMode() {
      return aimMode;
    },
    get facing() {
      return facing;
    },
    read(): InputIntent {
      const cam = scene.cameras.main;
      const ptr = scene.input.activePointer;
      const wp = cam.getWorldPoint(ptr.x, ptr.y);
      pointerWorld = { x: wp.x, y: wp.y };
      const a = anchor();
      if (a) {
        const dx = wp.x - a.x;
        const dy = wp.y - a.y;
        if (dx * dx + dy * dy > 0.5) aim = Math.atan2(dy, dx);
      }
      const typing = typingInDom();
      const mx = typing ? 0 : axis(['KeyA', 'ArrowLeft'], ['KeyD', 'ArrowRight']);
      const my = typing ? 0 : axis(['KeyW', 'ArrowUp'], ['KeyS', 'ArrowDown']);
      if (mx || my) facing = Math.atan2(my, mx);
      const intent: InputIntent = {
        mx,
        my,
        aim,
        fire: (fire || held.has('KeyZ') || held.has('KeyJ')) && !typing,
        sprint: !typing && (held.has('ShiftLeft') || held.has('ShiftRight')),
        dodge: edges.dodge,
        handbrake: !typing && held.has('Space'),
        interact: !typing && held.has('KeyE'),
        interactPressed: edges.interact,
        melee: edges.melee,
        grenade: edges.grenade,
        reload: edges.reload,
        horn: edges.horn,
        slot,
        ...(emote && !typing ? { emote } : {}),
      };
      emote = 0;
      edges.dodge = edges.interact = edges.melee = edges.grenade = edges.reload = edges.horn = false;
      return intent;
    },
    destroy() {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      canvas.removeEventListener('contextmenu', onContext);
      window.clearInterval(decay);
      offSetting();
      scene.input.off('pointermove', onMove);
      scene.input.off('pointerdown', onDown);
      scene.input.off('pointerup', onUp);
      scene.input.off('pointerupoutside', onUp);
      scene.input.off('wheel', onWheel);
    },
  };
}
