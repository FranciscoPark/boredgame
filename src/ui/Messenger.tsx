import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { DM_MAX, type DmLine, type RoomView } from '../core/protocol.ts';
import { type Dm, type Thread, isSendKey, useDm } from './dm.ts';
import { Icon } from './Icon.tsx';
import { type T, useI18n } from './i18n.ts';
import './messenger.css';

/*
 * The 1-to-1 messenger on screen: a dock along the bottom edge with a tab per person the viewer
 * can write to (unread badge on each); a tab opens that conversation just above it.
 * Where it sits (messenger.css): on a wide table, under the left column (seats and room chat),
 * so neither the bar nor an open conversation covers the board or the game's controls on the
 * right; on a phone, across the bottom, and the page leaves room under its content for it.
 * The envelope, not the speech bubble: the bubble is the room chat everyone reads.
 */

/**
 * The messenger for one room: mounted next to the lobby or the table (not inside either), so an
 * open conversation stays open when the game starts. Nothing while messages are off, for a
 * spectator, or with nobody else to write to.
 */
export function Messenger({ room, conn }: { room: RoomView; conn: { dms: DmLine[]; send: Parameters<typeof useDm>[2]; error: { code: string; at: number } | null } }) {
  const dm = useDm(room, conn.dms, conn.send, conn.error);
  if (!dm.enabled || dm.threads.length === 0) return null;
  return <Dock dm={dm} />;
}

function DmBadge({ count, label }: { count: number; label?: string }) {
  if (count <= 0) return null;
  return (
    // Keyed by the count: each new message mounts a fresh badge, which plays the one-time pop (messenger.css).
    <span key={count} className="badge dm-badge" data-testid="dm-badge" aria-label={label}>
      {count > 99 ? '99+' : count}
    </span>
  );
}

function Avatar({ thread }: { thread: Thread }) {
  return (
    <span className="avatar" data-seat={thread.seat.seat % 8} aria-hidden>
      {thread.seat.name.slice(0, 1).toUpperCase()}
    </span>
  );
}

/* ================================================================== the conversation */

/** Single line; Enter sends, but never the Enter that only finishes a Korean syllable (isSendKey). */
function Composer({ name, onSend, refused, t }: { name: string; onSend: (text: string) => boolean; refused: Dm['refused']; t: T }) {
  const [text, setText] = useState('');
  const composing = useRef(false);
  // The server turned the last message down: it comes back into the box (unless something new is being typed).
  useEffect(() => {
    if (refused) setText((now) => now || refused.text);
  }, [refused]);
  const send = () => {
    const v = text.trim();
    // Not connected: keep what was typed so it can be sent again.
    if (v && onSend(v)) setText('');
  };
  // No <form>: a form's own Enter submit cannot tell a finished syllable from a send.
  return (
    <div className="dm-form">
      <input
        value={text}
        maxLength={DM_MAX}
        aria-label={t('dm.say', { name })}
        placeholder={t('dm.say', { name })}
        autoFocus
        data-testid="dm-input"
        onChange={(e) => setText(e.target.value)}
        onCompositionStart={() => (composing.current = true)}
        onCompositionEnd={() => (composing.current = false)}
        onKeyDown={(e) => {
          if (!isSendKey({ key: e.key, shiftKey: e.shiftKey, isComposing: e.nativeEvent.isComposing, keyCode: e.keyCode }, composing.current)) return;
          e.preventDefault();
          send();
        }}
      />
      <button type="button" className="primary" aria-label={t('dm.send')} disabled={!text.trim()} onClick={send} data-testid="dm-send">
        <Icon name="send" />
      </button>
    </div>
  );
}

function clock(at: number, lang: string): string {
  return new Intl.DateTimeFormat(lang === 'ko' ? 'ko-KR' : 'en-US', { hour: 'numeric', minute: '2-digit' }).format(at);
}

function Lines({ thread, me, t, lang }: { thread: Thread; me: string; t: T; lang: string }) {
  const list = useRef<HTMLOListElement>(null);
  const last = thread.lines.at(-1)?.id ?? 0;
  useLayoutEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [last, thread.pid]);
  const lines = thread.lines;
  // The time goes under the last line of a run from the same sender.
  const endsRun = (l: DmLine, i: number) => {
    const next = lines[i + 1];
    return !next || next.from !== l.from || next.at - l.at > 5 * 60000;
  };
  return (
    <ol className="dm-lines" ref={list} aria-live="polite" data-testid="dm-lines">
      <li className="dm-only">
        <Icon name="eye" /> {t('dm.only', { name: thread.seat.name })}
      </li>
      {lines.length === 0 && <li className="dm-empty">{t('dm.empty')}</li>}
      {lines.map((l, i) => {
        const mine = l.from === me;
        const end = endsRun(l, i);
        return (
          <li key={l.id} className={`dm-line ${mine ? 'mine' : 'theirs'} ${end ? 'end' : ''}`} data-testid="dm-line">
            <span className="sr-only">{mine ? t('dm.you') : thread.seat.name}: </span>
            <span className="dm-bubble">{l.text}</span>
            {end && <time className="dm-time">{clock(l.at, lang)}</time>}
          </li>
        );
      })}
    </ol>
  );
}

/** One conversation: who, the lines, the input. */
function DmConversation({ dm, thread, onClose }: { dm: Dm; thread: Thread; onClose: () => void }) {
  const { t, lang } = useI18n();
  return (
    <section className="dm-chat" aria-label={t('dm.with', { name: thread.seat.name })} data-testid="dm-chat" data-partner={thread.pid}>
      <header className="dm-head">
        <Avatar thread={thread} />
        <b className="dm-name">{thread.seat.name}</b>
        {!thread.seat.connected && <span className="chip warn">{t('lobby.away')}</span>}
        <button className="ghost-btn small dm-icon dm-close" onClick={onClose} aria-label={t('dm.close')} data-testid="dm-close">
          <Icon name="close" />
        </button>
      </header>
      <Lines thread={thread} me={dm.me} t={t} lang={lang} />
      <Composer key={thread.pid} name={thread.seat.name} onSend={(text) => dm.send(thread.pid, text)} refused={dm.refused?.to === thread.pid ? dm.refused : null} t={t} />
    </section>
  );
}

/* ================================================================== the dock */

function Dock({ dm }: { dm: Dm }) {
  const { t } = useI18n();
  const { setOpen } = dm;
  const close = useCallback(() => setOpen(false), [setOpen]);
  const th = dm.open ? dm.threads.find((x) => x.pid === dm.active) : undefined;
  // Names fit next to the avatars for up to three people; beyond that the avatars carry them.
  const compact = dm.threads.length > 3;
  return (
    <div className="dm-dock" data-testid="dm-dock">
      {th && (
        // Escape closes the conversation, only from inside it (not from the game, the room chat or a drawer).
        <div className="dm-dock-window" role="dialog" aria-label={t('dm.with', { name: th.seat.name })} onKeyDown={(e) => e.key === 'Escape' && close()}>
          <DmConversation dm={dm} thread={th} onClose={close} />
        </div>
      )}
      <nav className={`dm-dock-bar ${compact ? 'compact' : ''}`} aria-label={dm.unread ? `${t('dm.title')}, ${t('dm.unread', { count: dm.unread })}` : t('dm.title')}>
        <span className="dm-dock-title" title={t('dm.title')}>
          <Icon name="dm" />
          <span className="sr-only">{t('dm.title')}</span>
          {/* Collapsed (no conversation open): the total on the dock itself, so it shows even when a tab is scrolled out of view. */}
          {!th && dm.unread > 0 && (
            <span key={dm.unread} className="badge dm-badge dm-total" data-testid="dm-total" aria-hidden>
              {dm.unread > 99 ? '99+' : dm.unread}
            </span>
          )}
        </span>
        {dm.threads.map((x) => {
          const on = !!th && th.pid === x.pid;
          return (
            <button
              key={x.pid}
              className={`dm-tab ${on ? 'on' : ''} ${x.unread ? 'unread' : ''}`}
              aria-expanded={on}
              aria-label={x.unread ? `${t('dm.with', { name: x.seat.name })}, ${t('dm.unread', { count: x.unread })}` : t('dm.with', { name: x.seat.name })}
              title={x.seat.name}
              data-testid={`dm-tab-${x.seat.seat}`}
              data-name={x.seat.name}
              onClick={() => {
                if (on) return close();
                dm.setActive(x.pid);
                dm.setOpen(true);
              }}
            >
              <Avatar thread={x} />
              <span className="dm-tab-name">{x.seat.name}</span>
              <DmBadge count={x.unread} />
            </button>
          );
        })}
      </nav>
    </div>
  );
}
