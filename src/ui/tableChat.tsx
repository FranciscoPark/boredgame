import { createContext, type ReactNode, useContext, useEffect, useState } from 'react';

/**
 * Where the room chat lives on the table. By default the table frame gives it a button in the rail
 * (Online.tsx) that opens it as a panel over the play area. A game that has room for its own chat
 * place (GameClient.ownChat; World Trader: a tab next to its log) draws `chat` itself and tells the
 * frame, with `setShown`, when it is on screen, so the unread mark counts only lines nobody has seen.
 * `chat` is null for every other game, and on a phone, where the frame keeps its own chat.
 */
export interface TableChatSlot {
  chat: ReactNode | null;
  /** Chat lines that arrived while the chat was not on screen. */
  unread: number;
  setShown: (shown: boolean) => void;
}
export const TableChat = createContext<TableChatSlot>({ chat: null, unread: 0, setShown: () => {} });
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
