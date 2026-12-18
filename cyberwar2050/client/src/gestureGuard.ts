// Keeps trackpad gestures from hurting a player mid-game (MacBook first):
//  - pinch zoom: Chrome/Firefox send it as ctrl+wheel, Safari as gesture* events -> cancelled
//  - two-finger scroll / horizontal swipe: every wheel event is cancelled in game (nothing scrolls),
//    and overscroll-behavior stops swipe-to-go-back
//  - a back/forward gesture or key that still gets through only pops a history entry we pushed:
//    the game stays and a hint says how to leave
//  - closing/reloading the tab asks first, unless the player chose 나가기 in the menu
export interface GestureGuard {
  /** Call before leaving on purpose (menu 나가기) so the unload prompt does not appear. */
  allowLeave(): void;
  destroy(): void;
}

export function installGestureGuard(onBlockedNav: () => void): GestureGuard {
  let leaving = false;
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
  };
  const onGesture = (e: Event) => {
    e.preventDefault();
  };
  const onKey = (e: KeyboardEvent) => {
    // browser zoom by keyboard (Cmd/Ctrl + = - 0) stays possible on purpose; only block Backspace-back
    if (e.code === 'Backspace') {
      const t = (e.target as HTMLElement | null)?.tagName;
      if (t !== 'INPUT' && t !== 'TEXTAREA') e.preventDefault();
    }
  };
  const onPop = () => {
    if (leaving) return;
    history.pushState({ cw2050: true }, '');
    onBlockedNav();
  };
  const onUnload = (e: BeforeUnloadEvent) => {
    if (leaving) return;
    e.preventDefault();
    e.returnValue = '';
  };
  window.addEventListener('wheel', onWheel, { passive: false });
  for (const g of ['gesturestart', 'gesturechange', 'gestureend']) window.addEventListener(g, onGesture, { passive: false } as AddEventListenerOptions);
  window.addEventListener('keydown', onKey);
  window.addEventListener('popstate', onPop);
  window.addEventListener('beforeunload', onUnload);
  history.pushState({ cw2050: true }, '');
  document.documentElement.classList.add('cw-guarded');

  return {
    allowLeave() {
      leaving = true;
    },
    destroy() {
      window.removeEventListener('wheel', onWheel);
      for (const g of ['gesturestart', 'gesturechange', 'gestureend']) window.removeEventListener(g, onGesture);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('popstate', onPop);
      window.removeEventListener('beforeunload', onUnload);
      document.documentElement.classList.remove('cw-guarded');
    },
  };
}
