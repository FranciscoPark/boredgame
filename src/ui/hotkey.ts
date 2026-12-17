import { useEffect, useLayoutEffect, useRef } from 'react';

/**
 * Keyboard shortcuts for a game screen (for example Space for "no thanks"). One rule for every game: a
 * shortcut fires only for a fresh press of its own key, never while the player is typing (room chat,
 * the private messenger, a name field), never mid-composition in a Korean/Japanese IME, never with a
 * modifier held, never while a modal dialog, drawer or menu is open, and never while a button or other
 * control has focus (Space presses that control, as keyboard and screen-reader users expect).
 */

/** The bits of a KeyboardEvent the guard reads (plain objects in tests). */
export interface KeyLike {
  key: string;
  repeat?: boolean;
  isComposing?: boolean;
  keyCode?: number;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  defaultPrevented?: boolean;
}

/** The bits of an Element the guard reads. */
export interface ElLike {
  tagName?: string;
  type?: string;
  isContentEditable?: boolean;
  getAttribute?: (name: string) => string | null;
  closest?: (selector: string) => unknown;
}

/** The bit of a Document the guard reads. */
export interface DocLike {
  querySelector: (selector: string) => unknown;
}

/** Input types that take a key press as an action rather than text (Space toggles or presses them). */
const NOT_TEXT = new Set(['button', 'submit', 'reset', 'checkbox', 'radio', 'range', 'color', 'file', 'image']);

/** True for an element that takes typed text: a text input, a textarea, a select, or contenteditable. */
export function isTyping(el: ElLike | null | undefined): boolean {
  if (!el) return false;
  if (el.isContentEditable) return true;
  const tag = (el.tagName ?? '').toUpperCase();
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') return !NOT_TEXT.has((el.type ?? 'text').toLowerCase());
  const role = el.getAttribute?.('role');
  return role === 'textbox' || role === 'combobox' || role === 'searchbox';
}

/** A focused control that Space already presses (a button, link, checkbox, tab…): the key belongs to it. */
const CONTROL = 'button, a[href], summary, input, [role="button"], [role="checkbox"], [role="radio"], [role="switch"], [role="tab"], [role="menuitem"], [role="option"]';

/** True when focus is on a control that handles the key itself (text fields count too). */
export function isControl(el: ElLike | null | undefined): boolean {
  return isTyping(el) || !!el?.closest?.(CONTROL);
}

/** Anything open on top of the game that owns the keyboard: a modal dialog or drawer, an open <dialog>, a menu. */
const OVERLAY = '[aria-modal="true"], dialog[open], [role="menu"]';

/** True while an overlay is open, or while focus is inside any dialog (the messenger dock is a non-modal one). */
export function overlayOpen(doc: DocLike | null | undefined, focus?: ElLike | null): boolean {
  if (doc?.querySelector(OVERLAY)) return true;
  return !!focus?.closest?.('[role="dialog"]');
}

/** IME composition: `isComposing`, or Safari's keyCode 229 for the key that ends a syllable. */
export const composing = (e: KeyLike) => !!e.isComposing || e.keyCode === 229;

/**
 * Should this key press run the shortcut for `key`? `held` is true while the key is still down from a press
 * the shortcut already used (or skipped), so a key held across a turn change cannot fire on the next turn
 * even in a browser that does not mark auto-repeat.
 */
export function shortcutAllowed(e: KeyLike, key: string, ctx: { doc?: DocLike | null; focus?: ElLike | null; target?: ElLike | null; held?: boolean } = {}): boolean {
  if (e.key !== key) return false;
  if (e.repeat || ctx.held) return false;
  if (e.defaultPrevented || composing(e)) return false;
  if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return false;
  // The focused element and the event's own target normally agree; checking both means a key aimed at a
  // text field or control is never taken even if the two ever disagree (a field inside a shadow root, say).
  if (isControl(ctx.focus) || isControl(ctx.target)) return false;
  return !overlayOpen(ctx.doc, ctx.focus) && !overlayOpen(null, ctx.target);
}

/**
 * Run `run` when `key` (a KeyboardEvent.key, e.g. ' ' for Space) is pressed and `enabled` is true, following
 * the rules above. It runs at most once per stretch of `enabled` (a second quick tap before the next view
 * arrives does not send the move again). A game where the same move can be legal twice in a row (a roll
 * again after doubles) passes `turn`, a value that changes with every new game state, to arm it again. When it runs, the key's default is cancelled on keydown and keyup
 * so the page does not scroll.
 */
export function useShortcut(key: string, run: () => void, enabled: boolean, turn?: string | number) {
  const latest = useRef({ run, enabled, fired: false, turn });
  // After commit, not during render, so a render React throws away cannot arm the key.
  useLayoutEffect(() => {
    const fired = latest.current.enabled === enabled && latest.current.turn === turn ? latest.current.fired : false;
    latest.current = { run, enabled, fired, turn };
  }, [run, enabled, turn]);
  useEffect(() => {
    let held = false;
    let swallowUp = false;
    const down = (e: KeyboardEvent) => {
      if (e.key !== key) return;
      const focus = document.activeElement as Element | null;
      const target = e.target instanceof Element ? e.target : null;
      const ok = latest.current.enabled && !latest.current.fired && shortcutAllowed(e, key, { doc: document, focus, target, held });
      if (!e.repeat) held = true;
      if (!ok) {
        // A held key that already ran keeps its default off, so auto-repeat does not scroll the page.
        if (swallowUp && !isControl(focus) && !isControl(target) && !overlayOpen(document, focus)) e.preventDefault();
        return;
      }
      e.preventDefault();
      swallowUp = true;
      latest.current.fired = true;
      latest.current.run();
    };
    const up = (e: KeyboardEvent) => {
      if (e.key !== key) return;
      held = false;
      if (swallowUp) e.preventDefault();
      swallowUp = false;
    };
    const reset = () => {
      held = false;
      swallowUp = false;
    };
    // Capture phase, so the shortcut decides before a focused button sees the key.
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    window.addEventListener('blur', reset);
    return () => {
      window.removeEventListener('keydown', down, true);
      window.removeEventListener('keyup', up, true);
      window.removeEventListener('blur', reset);
    };
  }, [key]);
}
