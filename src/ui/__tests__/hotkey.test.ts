import { describe, expect, it } from 'vitest';
import { isControl, isTyping, overlayOpen, shortcutAllowed, type DocLike, type ElLike } from '../hotkey.ts';

const space = { key: ' ' };
const el = (tagName: string, more: Partial<ElLike> = {}): ElLike => ({ tagName, getAttribute: () => null, closest: () => null, ...more });
const doc = (open: string | null = null): DocLike => ({ querySelector: (sel) => (open && sel.split(',').map((s) => s.trim()).includes(open) ? {} : null) });
const body = el('BODY');

describe('isTyping', () => {
  it('text fields, textareas, selects and contenteditable take typed text', () => {
    expect(isTyping(el('INPUT'))).toBe(true);
    expect(isTyping(el('INPUT', { type: 'text' }))).toBe(true);
    expect(isTyping(el('INPUT', { type: 'search' }))).toBe(true);
    expect(isTyping(el('TEXTAREA'))).toBe(true);
    expect(isTyping(el('SELECT'))).toBe(true);
    expect(isTyping(el('DIV', { isContentEditable: true }))).toBe(true);
    expect(isTyping(el('DIV', { getAttribute: (n) => (n === 'role' ? 'textbox' : null) }))).toBe(true);
  });
  it('buttons, checkboxes and the page itself do not', () => {
    expect(isTyping(el('BUTTON'))).toBe(false);
    expect(isTyping(el('INPUT', { type: 'checkbox' }))).toBe(false);
    expect(isTyping(el('INPUT', { type: 'button' }))).toBe(false);
    expect(isTyping(body)).toBe(false);
    expect(isTyping(null)).toBe(false);
  });
});

describe('overlayOpen', () => {
  it('a modal drawer, an open <dialog> or a menu anywhere blocks shortcuts', () => {
    expect(overlayOpen(doc('[aria-modal="true"]'), body)).toBe(true);
    expect(overlayOpen(doc('dialog[open]'), body)).toBe(true);
    expect(overlayOpen(doc('[role="menu"]'), body)).toBe(true);
    expect(overlayOpen(doc(), body)).toBe(false);
  });
  it('a non-modal dialog (the messenger dock) blocks only while focus is inside it', () => {
    const inDock = el('BUTTON', { closest: (s) => (s === '[role="dialog"]' ? {} : null) });
    expect(overlayOpen(doc(), inDock)).toBe(true);
    expect(overlayOpen(doc(), el('BUTTON'))).toBe(false);
  });
});

describe('shortcutAllowed', () => {
  const ok = { doc: doc(), focus: body };
  it('a fresh Space on the page runs it', () => {
    expect(shortcutAllowed(space, ' ', ok)).toBe(true);
  });
  it('a focused button, link or checkbox keeps Space for itself (keyboard users press Take it with Space)', () => {
    const control = (tag: string) => el(tag, { closest: (s) => (s.split(',').map((x) => x.trim()).includes(tag.toLowerCase()) ? {} : null) });
    expect(isControl(control('BUTTON'))).toBe(true);
    expect(shortcutAllowed(space, ' ', { doc: doc(), focus: control('BUTTON') })).toBe(false);
    expect(shortcutAllowed(space, ' ', { doc: doc(), focus: control('SUMMARY') })).toBe(false);
    expect(shortcutAllowed(space, ' ', { doc: doc(), focus: el('INPUT', { type: 'checkbox', closest: (s) => (s.includes('input') ? {} : null) }) })).toBe(false);
    expect(isControl(body)).toBe(false);
  });
  it('another key does not', () => {
    expect(shortcutAllowed({ key: 'Enter' }, ' ', ok)).toBe(false);
    expect(shortcutAllowed({ key: 'Spacebar' }, ' ', ok)).toBe(false);
  });
  it('auto-repeat and a key still held from an earlier press do not', () => {
    expect(shortcutAllowed({ ...space, repeat: true }, ' ', ok)).toBe(false);
    expect(shortcutAllowed(space, ' ', { ...ok, held: true })).toBe(false);
  });
  it('typing in the chat, the messenger or a name field does not', () => {
    expect(shortcutAllowed(space, ' ', { doc: doc(), focus: el('INPUT') })).toBe(false);
    expect(shortcutAllowed(space, ' ', { doc: doc(), focus: el('TEXTAREA') })).toBe(false);
  });
  it('IME composition does not (isComposing, or Safari keyCode 229)', () => {
    expect(shortcutAllowed({ ...space, isComposing: true }, ' ', ok)).toBe(false);
    expect(shortcutAllowed({ ...space, keyCode: 229 }, ' ', ok)).toBe(false);
  });
  it('with a modifier held, or already handled, it does not', () => {
    for (const m of ['ctrlKey', 'metaKey', 'altKey', 'shiftKey', 'defaultPrevented']) expect(shortcutAllowed({ ...space, [m]: true }, ' ', ok)).toBe(false);
  });
  it('a key aimed at a text field or control does not, even if focus reads as the page (they disagree)', () => {
    expect(shortcutAllowed(space, ' ', { doc: doc(), focus: body, target: el('INPUT') })).toBe(false);
    expect(shortcutAllowed(space, ' ', { doc: doc(), focus: body, target: el('BUTTON', { closest: (s) => (s.includes('button') ? {} : null) }) })).toBe(false);
    expect(shortcutAllowed(space, ' ', { doc: doc(), focus: body, target: el('BUTTON', { closest: (s) => (s === '[role="dialog"]' ? {} : null) }) })).toBe(false);
    expect(shortcutAllowed(space, ' ', { doc: doc(), focus: body, target: body })).toBe(true);
  });
  it('with a drawer, dialog or menu open it does not', () => {
    expect(shortcutAllowed(space, ' ', { doc: doc('[aria-modal="true"]'), focus: body })).toBe(false);
    expect(shortcutAllowed(space, ' ', { doc: doc('[role="menu"]'), focus: body })).toBe(false);
  });
});
