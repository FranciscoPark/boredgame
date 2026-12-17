import { createContext, type ReactNode, useContext, useEffect, useState } from 'react';
import type { LogFeed } from './LogChatDock.tsx';

/**
 * Where the room chat lives on the table. By default the table frame gives it a button in the rail
 * (Online.tsx) that opens it as a panel over the play area. A game that has room for its own chat
 * place (GameClient.ownChat; Avalon, No Thanks, 6 nimmt: a column) draws `chat` itself and tells the
 * frame, with `setShown`, when it is on screen, so the unread mark counts only lines nobody has seen.
 * `chat` is null for every other game, and on a phone, where the frame keeps its own chat.
 * A game with a dock (GameClient.dock; ui/LogChatDock.tsx) has neither: the table draws the log and chat pills at the
 * bottom right, and the game gives the dock its log lines with `setLog` (useDockLog below).
 */
export interface TableChatSlot {
  chat: ReactNode | null;
  /** Chat lines that arrived while the chat was not on screen. */
  unread: number;
  setShown: (shown: boolean) => void;
  /** True when the table draws the log and chat dock (GameClient.dock, on a screen with a rail): the game keeps no log or chat box of its own. */
  dock: boolean;
  /** A game with a dock hands it its log (null: it has none, the dock then has the chat pill only). */
  setLog: (feed: LogFeed | null | ((prev: LogFeed | null) => LogFeed | null)) => void;
}
export const TableChat = createContext<TableChatSlot>({ chat: null, unread: 0, setShown: () => {}, dock: false, setLog: () => {} });
export const useTableChat = () => useContext(TableChat);

/** True from the width where the table has its rail (the phone layout is one column below it). */
export function useRail(): boolean {
  const q = '(min-width: 52.0625rem)';
  const [on, setOn] = useState(() => typeof matchMedia === 'undefined' || matchMedia(q).matches);
  useEffect(() => {
    const m = matchMedia(q);
    const f = () => setOn(m.matches);
    m.addEventListener('change', f);
    f();
    return () => m.removeEventListener('change', f);
  }, []);
  return on;
}

/**
 * For a game whose chat place is always on screen (a side panel): the room chat, or nothing on a phone, where the
 * table's own chat button is used. It tells the frame the chat is showing, so nothing counts as unread.
 */
export function OwnChat({ className }: { className?: string }) {
  const { chat, setShown } = useTableChat();
  const has = chat !== null;
  useEffect(() => {
    setShown(has);
    return () => setShown(false);
  }, [setShown, has]);
  return has ? <div className={className}>{chat}</div> : null;
}

/**
 * For a game with a dock: hand the table the log lines to show in the dock (null when the game has none). Does nothing
 * where there is no dock (a phone), so the game draws its own log box there (`dock` says which).
 */
export function useDockLog(feed: LogFeed | null) {
  const { dock, setLog } = useTableChat();
  useEffect(() => {
    if (!dock) return;
    const key = JSON.stringify(feed);
    setLog((prev) => (JSON.stringify(prev) === key ? prev : feed));
  }, [dock, feed, setLog]);
  useEffect(() => () => setLog(null), [setLog]);
  return dock;
}
