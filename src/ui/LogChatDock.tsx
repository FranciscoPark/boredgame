import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Icon } from './Icon.tsx';
import { useI18n } from './i18n.ts';
import './dock.css';

/*
 * The log and the room chat, tucked away at the bottom right of the window: two pills (the game's log, and the
 * room chat everyone sees), and one panel that floats above the pill you pressed. They take no room of their own
 * on the table; a game that uses the dock (GameClient.dock) hands the table its log with `setLog`
 * (ui/tableChat.tsx) and marks the box where this player decides with data-decision="mine".
 *
 *  - A pill shows how many lines or messages arrived since it was last looked at. A line that matters (a toll, an
 *    offer: LogLine.hot) also marks the log pill and hangs over the pills for a few seconds.
 *  - The panel never covers the decision: it moves left of that box, or above or below it, and closes itself only
 *    when there is truly no room (then a short note says why).
 *  - Keyboard: the pills are buttons (aria-expanded), the panel a non-modal dialog; opening moves focus into it
 *    (the chat's input for the chat), Escape closes it and puts focus back on the pill, a click outside closes it.
 *  - Screen readers hear the newest line that matters and the newest unread chat message while the panel is closed.
 *  - The chat stays mounted while the panel is closed, so a half-written message is still there when it reopens.
 */

export interface LogLine {
  id: number;
  text: string;
  /** Worth noticing while the log is hidden: a toll paid, an offer, a bankruptcy. */
  hot?: boolean;
}
export interface LogFeed {
  title: string;
  /** Oldest first. */
  lines: LogLine[];
}

interface Props {
  log: LogFeed | null;
  /** The room chat (the shared <Chat>). */
  chat: ReactNode;
  /** Chat messages from others that arrived while the chat was not showing. */
  unread: number;
  last: { id: number; name: string; text: string } | null;
  /** Tells the table whether the chat is on screen, so it counts only messages nobody has seen. */
  setShown: (shown: boolean) => void;
}

/** Less than this many px beside the decision and the panel closes instead of squeezing. */
const MIN = 150;
const GAP = 8;

/**
 * Where the panel may sit so it never covers the decision (the children of the [data-decision="mine"] box: the prompt,
 * the buttons, a takeover card): left of the box if the panel fits there, else above or below it, else it closes.
 */
function keepClear(pop: HTMLElement, close: () => void) {
  for (const p of ['bottom', 'right', 'max-height']) pop.style.removeProperty(p);
  // A short window (a phone held sideways): the panel is a bottom sheet over the table, nothing to keep clear of.
  if (matchMedia('(max-height: 30rem)').matches) return;
  const zone = document.querySelector<HTMLElement>('[data-decision="mine"]');
  if (!zone) return;
  const kids = [...zone.children].map((c) => c.getBoundingClientRect()).filter((r) => r.height > 0);
  if (!kids.length) return;
  const z = { left: Math.min(...kids.map((r) => r.left)), right: Math.max(...kids.map((r) => r.right)), top: Math.min(...kids.map((r) => r.top)), bottom: Math.max(...kids.map((r) => r.bottom)) };
  const p = pop.getBoundingClientRect();
  if (!(z.right > p.left && z.left < p.right && z.bottom + GAP > p.top && z.top - GAP < p.bottom)) return;
  // beside it: the panel's right edge stops short of the box (it then lies over the column to its left)
  const rightEdge = z.left - GAP;
  if (rightEdge - p.width >= 0) {
    pop.style.right = `${window.innerWidth - rightEdge}px`;
    return;
  }
  const topLimit = (document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 0) + GAP;
  const below = p.bottom - (z.bottom + GAP);
  const above = z.top - GAP - topLimit;
  if (Math.max(below, above) < MIN) return close();
  if (below >= above) pop.style.maxHeight = `${below}px`;
  else {
    pop.style.bottom = `${window.innerHeight - (z.top - GAP)}px`;
    pop.style.maxHeight = `${above}px`;
  }
}

export function LogChatDock({ log, chat, unread, last, setShown }: Props) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<'log' | 'chat'>('log');
  const [mark, setMark] = useState(0);
  // Shown for a moment when the panel found no room beside the decision and closed again.
  const [blocked, setBlocked] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const pop = useRef<HTMLElement>(null);
  const from = useRef<HTMLElement | null>(null);
  // A game without a log or history (log null) gets the chat pill only.
  const hasLog = log !== null;
  const logShown = open && hasLog && tab === 'log';
  const chatShown = open && (!hasLog || tab === 'chat');
  const lines = log?.lines ?? [];
  const newest = lines.at(-1)?.id ?? 0;
  // What the player has seen: everything the log held when it first arrived, then whatever showed while the panel was open.
  const seen = useRef<number | null>(null);
  if (seen.current === null && log) seen.current = newest;
  if (logShown) seen.current = newest;
  const fresh = logShown ? [] : lines.filter((l) => l.id > (seen.current ?? newest));
  const hot = [...fresh].reverse().find((l) => l.hot) ?? null;
  const logTitle = log?.title ?? t('dock.log');
  const chatTitle = t('chat.title');

  useEffect(() => {
    setShown(chatShown);
    return () => setShown(false);
  }, [setShown, chatShown]);

  const close = useCallback(() => {
    setOpen(false);
    from.current?.focus();
  }, []);
  const show = (which: 'log' | 'chat', trigger: HTMLElement) => {
    from.current = trigger;
    if (open && ((which === 'log') === logShown)) return close();
    if (!open) {
      setMark(seen.current ?? 0);
      setBlocked(false);
    }
    setTab(which);
    setOpen(true);
  };

  // Escape and a click outside close it; focus goes into the panel on opening (the chat's input when the chat shows).
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => e.key === 'Escape' && close();
    const down = (e: PointerEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('keydown', key);
    document.addEventListener('pointerdown', down);
    return () => {
      document.removeEventListener('keydown', key);
      document.removeEventListener('pointerdown', down);
    };
  }, [open, close]);
  useEffect(() => {
    if (!open) return;
    const input = chatShown ? pop.current?.querySelector<HTMLInputElement>('[data-testid="chat-input"]') : null;
    (input ?? pop.current)?.focus({ preventScroll: true });
  }, [open, tab, chatShown]);
  useEffect(() => {
    if (!blocked) return;
    const id = window.setTimeout(() => setBlocked(false), 4000);
    return () => window.clearTimeout(id);
  }, [blocked]);

  // Keep clear of the decision box, now and while the screen changes under it.
  useLayoutEffect(() => {
    if (!open || !pop.current) return;
    const el = pop.current;
    const run = () =>
      keepClear(el, () => {
        setOpen(false);
        setBlocked(true);
      });
    run();
    const id = window.setInterval(run, 300);
    window.addEventListener('resize', run);
    window.addEventListener('scroll', run, true);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('resize', run);
      window.removeEventListener('scroll', run, true);
    };
  }, [open, tab]);

  const count = (n: number) => n > 0 && <span className="pd-count">{n}</span>;
  const heading = logShown ? logTitle : chatTitle;

  return (
    <div className="pd" ref={root} data-testid="pd" data-open={open ? tab : 'closed'}>
      {/* What a screen reader hears while the panel is closed: the newest line that matters, and the newest chat message. */}
      <p className="sr-only" role="status" aria-live="polite">
        {!logShown && hot ? hot.text : ''}
      </p>
      <p className="sr-only" role="status" aria-live="polite">
        {!chatShown && unread > 0 && last ? `${last.name}: ${last.text}` : ''}
      </p>
      {blocked && (
        <p className="pd-note" role="status" data-testid="pd-note">
          {t('dock.blocked')}
        </p>
      )}

      <div className="pd-pills">
        {hot && !open && (
          <p className="pd-flag" key={hot.id} aria-hidden="true" data-testid="pd-flag">
            {hot.text}
          </p>
        )}
        {hasLog && (
          <button type="button" className={`pd-pill ${fresh.length ? 'new' : ''} ${hot ? 'hot' : ''}`} aria-expanded={logShown} aria-controls="pd-pop" onClick={(e) => show('log', e.currentTarget)} data-testid="pd-log">
            <Icon name="book" /> <span className="pd-pill-label">{logTitle}</span> {count(fresh.length)}
          </button>
        )}
        <button type="button" className={`pd-pill ${unread ? 'new' : ''}`} aria-expanded={chatShown} aria-controls="pd-pop" onClick={(e) => show('chat', e.currentTarget)} data-testid="pd-chat">
          <Icon name="chat" /> <span className="pd-pill-label">{chatTitle}</span> {count(unread)}
        </button>
      </div>

      <section id="pd-pop" ref={pop} className="pd-pop" role="dialog" aria-label={heading} tabIndex={-1} hidden={!open} data-testid="pd-pop">
        <header className="pd-head">
          <h2>{heading}</h2>
          <button type="button" className="ghost-btn small" onClick={close} aria-label={t('dock.close')} data-testid="pd-close">
            <Icon name="close" />
          </button>
        </header>
        <div className="pd-body">
          <div className="pd-logbox" hidden={!logShown}>
            <ol data-testid="pd-lines">
              {[...lines].reverse().map((l) => (
                <li key={l.id} className={`${l.hot ? 'hot' : ''} ${l.id > mark && open ? 'new' : ''}`}>
                  {l.text}
                </li>
              ))}
            </ol>
          </div>
          <div className="pd-chatbox" hidden={!chatShown}>
            {chat}
          </div>
        </div>
      </section>
    </div>
  );
}
