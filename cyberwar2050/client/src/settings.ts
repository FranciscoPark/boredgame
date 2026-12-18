// Player settings remembered in the browser. Keyboard-first: a MacBook trackpad player must never
// lose keyboard aim to a resting palm or a brushed trackpad.
export type AimSetting = 'keyboard' | 'auto' | 'mouse';

const AIM_KEY = 'cw2050.aim';
export const AIM_SETTINGS: AimSetting[] = ['keyboard', 'auto', 'mouse'];
export const AIM_LABEL: Record<AimSetting, string> = {
  keyboard: '키보드 전용 (트랙패드 추천)',
  auto: '자동 (마우스를 크게 움직이면 마우스 조준)',
  mouse: '마우스 조준 (휠로 무기 교체)',
};

const subs = new Set<(s: AimSetting) => void>();
let aim: AimSetting = (() => {
  try {
    const v = localStorage.getItem(AIM_KEY);
    return v === 'auto' || v === 'mouse' || v === 'keyboard' ? v : 'keyboard';
  } catch {
    return 'keyboard';
  }
})();

export function getAimSetting(): AimSetting {
  return aim;
}

export function setAimSetting(s: AimSetting): void {
  aim = s;
  try {
    localStorage.setItem(AIM_KEY, s);
  } catch {
    /* private mode */
  }
  for (const f of subs) f(s);
}

export function cycleAimSetting(): AimSetting {
  const next = AIM_SETTINGS[(AIM_SETTINGS.indexOf(aim) + 1) % AIM_SETTINGS.length];
  setAimSetting(next);
  return next;
}

export function onAimSetting(f: (s: AimSetting) => void): () => void {
  subs.add(f);
  return () => subs.delete(f);
}

// Gore strength (Esc menu): 'full' blood and giblets (default), 'low' lighter, 'off' none at all.
export type GoreSetting = 'full' | 'low' | 'off';
const GORE_KEY = 'cw2050.gore';
export const GORE_LABEL: Record<GoreSetting, string> = { full: '강하게', low: '약하게', off: '끄기' };
let gore: GoreSetting = (() => {
  try {
    const v = localStorage.getItem(GORE_KEY);
    return v === 'low' || v === 'off' ? v : 'full';
  } catch {
    return 'full';
  }
})();

export function getGore(): GoreSetting {
  return gore;
}

export function setGore(s: GoreSetting): void {
  gore = s;
  try {
    localStorage.setItem(GORE_KEY, s);
  } catch {
    /* private mode */
  }
}
