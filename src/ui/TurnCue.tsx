import { useEffect, useRef, useState } from 'react';
import type { RoomView } from '../core/protocol.ts';
import type { T } from './i18n.ts';
import { buzz, stepCue, type CueMemory } from './turnCue.ts';
import './turnCue.css';

/** How long the banner and the shaking frame stay (their CSS animations end a little earlier). */
const SHOW_MS = 1500;
const TITLE_MARK = '● ';

export interface TurnCue {
  /** Non-zero while the cue shows (changes for every cue, so the overlay restarts its animation). */
  id: number;
  /** Cues shown since the page opened (browser checks read it from the table). */
  count: number;
}

/**
 * The "your turn" cue, once per turn start (turnCue.ts says when). Like Tilewise: a banner over
 * the table, a shake, a haptic buzz; in a background tab a dot in the tab title instead, and the
 * banner when the player comes back while it is still their turn. Lives above the lobby/table
 * switch, so the first turn of a game counts, while the first view after a page load never does.
 */
export function useTurnCue(room: RoomView, turnOwner: ((view: any) => number | null) | undefined, t: T): TurnCue {
  const mem = useRef<CueMemory | null>(null);
  const [cue, setCue] = useState<TurnCue>({ id: 0, count: 0 });
  const awaiting = useRef(false);
  const show = () => {
    setCue((c) => ({ id: Date.now(), count: c.count + 1 }));
    buzz();
  };

  useEffect(() => {
    let owner: number | null = null;
    if (turnOwner && room.phase === 'playing' && room.game != null) {
      try {
        owner = turnOwner(room.game);
      } catch {
        owner = null;
      }
    }
    const me = room.seats[room.you];
    const r = stepCue(mem.current, {
      phase: room.phase,
      me: room.you,
      spectator: room.spectator,
      pending: room.seats.filter((s) => s.pending).map((s) => s.seat),
      botControl: !!me?.botControl,
      gameNo: room.gameNo,
      owner,
    });
    mem.current = r.mem;
    if (!r.mem.mine) awaiting.current = false;
    if (!r.fire) return;
    if (document.hidden) {
      awaiting.current = true;
      if (!document.title.startsWith(TITLE_MARK)) document.title = `${TITLE_MARK}${t('cue.yourTurn')} - ${document.title}`;
      return;
    }
    show();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room]);

  // Back to the tab: drop the title mark; still the player's turn, show the cue now.
  useEffect(() => {
    const back = () => {
      if (document.hidden) return;
      if (document.title.startsWith(TITLE_MARK)) document.title = document.title.replace(/^● .*? - /, '');
      if (!awaiting.current) return;
      awaiting.current = false;
      if (mem.current?.mine) show();
    };
    document.addEventListener('visibilitychange', back);
    window.addEventListener('focus', back);
    return () => {
      document.removeEventListener('visibilitychange', back);
      window.removeEventListener('focus', back);
      if (document.title.startsWith(TITLE_MARK)) document.title = document.title.replace(/^● .*? - /, '');
    };
  }, []);

  useEffect(() => {
    if (!cue.id) return;
    const id = window.setTimeout(() => setCue((c) => ({ ...c, id: 0 })), SHOW_MS);
    return () => window.clearTimeout(id);
  }, [cue.id]);

  return cue;
}

/**
 * What the player sees: a frame around the whole window that shakes, and a "Your turn!" banner.
 * Both float above the page and let every tap through (pointer-events: none), and nothing on the
 * page itself moves, so a button never slides away under a finger. Reduced motion: the same frame
 * and banner, still.
 */
export function TurnCueLayer({ cue, t }: { cue: TurnCue; t: T }) {
  if (!cue.id) return null;
  return (
    <div className="turn-cue" key={cue.id} aria-hidden data-testid="turn-cue">
      <div className="turn-cue-frame" />
      <div className="turn-banner">{t('cue.yourTurn')}</div>
    </div>
  );
}
