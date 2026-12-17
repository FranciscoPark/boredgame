import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { ClientMsg, DmLine, RoomView, SeatView } from '../core/protocol.ts';
import { composing as imeComposing } from './hotkey.ts';

/*
 * Private 1-to-1 messages, client side: who the viewer can write to, each conversation, and what
 * is unread. The server sends only the viewer's own messages (ServerMsg 'dm' and 'dms'); this file
 * sorts them by partner. Placement on screen is Messenger.tsx's business, not this one's.
 *
 * Read marks live in this browser (localStorage, per room): the last message id seen from each
 * partner. A refresh or a reconnect keeps them, so old messages do not light up again.
 */

export interface Thread {
  /** The partner's SeatView.pid. */
  pid: string;
  seat: SeatView;
  lines: DmLine[];
  unread: number;
}

/** Merge new lines into a list: by id, oldest first, no duplicates (a 'dms' history after a reconnect overlaps). */
export function mergeDms(have: DmLine[], add: DmLine[]): DmLine[] {
  if (add.length === 0) return have;
  const byId = new Map(have.map((l) => [l.id, l]));
  for (const l of add) byId.set(l.id, l);
  return [...byId.values()].sort((a, b) => a.id - b.id);
}

/** The viewer's own pid, or '' for a spectator or before a seat exists. */
export function myPid(room: RoomView): string {
  return room.spectator ? '' : (room.seats[room.you]?.pid ?? '');
}

/** Messages on, and the viewer has a seat to write from. */
export function dmEnabled(room: RoomView): boolean {
  return room.config.dm !== false && !!myPid(room);
}

/** One conversation per other human at the table, in seat order, with its lines and unread count. */
export function threads(room: RoomView, lines: DmLine[], seen: Record<string, number>): Thread[] {
  const me = myPid(room);
  if (!me) return [];
  return room.seats
    .filter((s) => s.kind === 'human' && s.pid && s.pid !== me)
    .map((seat) => {
      const mine = lines.filter((l) => (l.from === me && l.to === seat.pid) || (l.from === seat.pid && l.to === me));
      const last = seen[seat.pid] ?? 0;
      return { pid: seat.pid, seat, lines: mine, unread: mine.filter((l) => l.from === seat.pid && l.id > last).length };
    });
}

/**
 * Enter sends; Shift+Enter does nothing special (single line). While an IME is composing (Korean,
 * Japanese…) Enter only finishes the syllable: `isComposing`, or Safari's keyCode 229 on the
 * Enter that ends a composition, or our own compositionstart/end flag.
 */
export function isSendKey(e: { key: string; shiftKey?: boolean; isComposing?: boolean; keyCode?: number }, composing = false): boolean {
  return e.key === 'Enter' && !e.shiftKey && !composing && !imeComposing(e);
}

const seenKey = (code: string) => `boredgame.dmSeen.${code}`;
function loadSeen(code: string): Record<string, number> {
  try {
    const raw = JSON.parse(localStorage.getItem(seenKey(code)) ?? '{}');
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

export interface Dm {
  enabled: boolean;
  /** The viewer's own pid. */
  me: string;
  threads: Thread[];
  unread: number;
  /** The conversation on screen, or null (the list, or nothing). */
  active: string | null;
  setActive: (pid: string | null) => void;
  /** The messenger is open (what "open" means is the placement's business). */
  open: boolean;
  setOpen: (open: boolean) => void;
  /** False when it could not go out (no connection): the text should stay where it was typed. */
  send: (to: string, text: string) => boolean;
  /** The last message the server turned down (too fast, messages switched off, partner gone), to put back in its box. */
  refused: { to: string; text: string; at: number } | null;
}

/** Server errors that mean "your private message was not delivered". */
const DM_REFUSALS = new Set(['rate-dm', 'dm-off', 'dm-to', 'dm-seat']);

/** The page is on screen (not a background tab or a locked phone): only then does an open conversation count as read. */
function usePageVisible(): boolean {
  return useSyncExternalStore(
    (cb) => {
      document.addEventListener('visibilitychange', cb);
      return () => document.removeEventListener('visibilitychange', cb);
    },
    () => document.visibilityState !== 'hidden',
    () => true,
  );
}

/**
 * The messenger's state for one room screen. `lines` is everything the server sent this viewer.
 * The conversation on screen while the messenger is open counts as read.
 */
export function useDm(room: RoomView, lines: DmLine[], send: (m: ClientMsg) => boolean | void, error?: { code: string; at: number } | null): Dm {
  const [seen, setSeen] = useState(() => loadSeen(room.code));
  const [active, setActive] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  // The last message sent, until the server answers it with the line itself or a refusal.
  const pending = useRef<{ to: string; text: string; at: number } | null>(null);
  const [refused, setRefused] = useState<Dm['refused']>(null);
  useEffect(() => {
    const p = pending.current;
    if (!p || !error || !DM_REFUSALS.has(error.code) || error.at < p.at) return;
    pending.current = null;
    setRefused({ ...p, at: error.at });
  }, [error]);
  const enabled = dmEnabled(room);
  const list = useMemo(() => (enabled ? threads(room, lines, seen) : []), [enabled, room, lines, seen]);
  const visible = usePageVisible();
  const showing = open && active && visible ? list.find((t) => t.pid === active) : undefined;
  const lastShown = showing?.lines.at(-1)?.id ?? 0;
  // A layout effect, so the open conversation's badge goes before the screen is painted. An update
  // from a passive effect renders a task later: the tab kept its unread badge for a frame or more
  // next to the conversation that had just opened.
  useLayoutEffect(() => {
    if (!showing || lastShown <= (seen[showing.pid] ?? 0)) return;
    const next = { ...seen, [showing.pid]: lastShown };
    setSeen(next);
    try {
      localStorage.setItem(seenKey(room.code), JSON.stringify(next));
    } catch {
      // Private mode: read marks last for this page only.
    }
  }, [showing, lastShown, seen, room.code]);
  const sendTo = useCallback(
    (to: string, text: string) => {
      if (send({ t: 'dm', to, text }) === false) return false;
      pending.current = { to, text, at: Date.now() };
      return true;
    },
    [send],
  );
  return { enabled, me: myPid(room), threads: list, unread: list.reduce((n, t) => n + t.unread, 0), active, setActive, open, setOpen, send: sendTo, refused };
}
