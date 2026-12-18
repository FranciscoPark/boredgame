import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChatLine, ClientMsg, DmLine, PongMsg, RoomView, SeatView, ServerMsg } from '../core/protocol.ts';
import { CHAT_MAX, TIMER_OPTIONS } from '../core/protocol.ts';
import { roomLink, seatToken, socketUrl, watchToken } from '../net/storage.ts';
import type { OnlineIntent } from './Enter.tsx';
import type { GameClient } from './gameClient.ts';
import { gameMeta } from './games.ts';
import { TopBar } from './Home.tsx';
import { Icon } from './Icon.tsx';
import { num } from './number.ts';
import { type GameText, type T, hasKey, useI18n } from './i18n.ts';
import { mergeDms } from './dm.ts';
import { Messenger } from './Messenger.tsx';
import { go, useTitle } from './nav.ts';
import { LanguageSwitch, Prefs, ThemeSwitch } from './Prefs.tsx';
import { RulebookBody, useGameClient } from './Rulebook.tsx';
import { LogChatDock, type LogFeed } from './LogChatDock.tsx';
import { TableChat, useRail } from './tableChat.tsx';
import { type TurnCue, TurnCueLayer, useTurnCue } from './TurnCue.tsx';

/* ================================================================== connection */

export interface Toast {
  code: string;
  params?: Record<string, string | number>;
  message: string;
  at: number;
}

export interface Connection {
  room: RoomView | null;
  /** When `room` arrived (for countdowns). */
  receivedAt: number;
  /** 'lost': reconnecting by itself; 'failed': gave up after a while (Retry and Leave are offered). */
  status: 'connecting' | 'open' | 'lost' | 'failed';
  fatal: Toast | null;
  error: Toast | null;
  /** This viewer's own private messages (only ever theirs: the server sends them to the two people in each conversation). */
  dms: DmLine[];
  /** False when the socket is not open (the message was not sent). */
  send: (msg: ClientMsg) => boolean | void;
  stop: () => void;
  retry: () => void;
}

/** Reconnect timing (ms), as in tilewise. Browser checks shrink it through window.__BOREDGAME_NET__. */
const NET = { pingEvery: 10000, pongWithin: 5000, connectWithin: 8000, maxBackoff: 5000, giveUpAfter: 45000 };
function netTiming(): typeof NET {
  const o = (globalThis as { __BOREDGAME_NET__?: Partial<typeof NET> }).__BOREDGAME_NET__;
  return { ...NET, ...(o && typeof o === 'object' ? o : {}) };
}

/** Errors after which this browser has no seat here: the session ends and says why. */
const SEATLESS = new Set(['no-room', 'replaced', 'removed', 'no-game']);
/** Errors that end the session only while getting in (a spectator taking a seat may hear 'full' and stays). */
const REFUSED = new Set(['started', 'pin', 'rate-pin', 'rate-create', 'full', 'spectators-full']);

function useRoomConnection(intent: OnlineIntent, onJoined?: (code: string) => void): Connection {
  const [room, setRoom] = useState<{ room: RoomView; at: number } | null>(null);
  const [status, setStatus] = useState<Connection['status']>('connecting');
  const [fatal, setFatal] = useState<Toast | null>(null);
  const [error, setError] = useState<Toast | null>(null);
  const [dms, setDms] = useState<DmLine[]>([]);
  const ws = useRef<WebSocket | null>(null);
  const code = useRef<string | null>(intent.kind === 'join' ? intent.code.toUpperCase() : null);
  const stopped = useRef(false);
  const joinedOnce = useRef(false);
  /** In as a spectator (its own token), until the server seats this browser. */
  const watching = useRef(intent.kind === 'join' && !!intent.watch);
  const retryRef = useRef<() => void>(() => {});

  useEffect(() => {
    stopped.current = false;
    const net = netTiming();
    let attempt = 0;
    let timer = 0;
    let pingTimer = 0;
    let deadTimer = 0;
    let pingSeq = 0;
    let lostSince: number | null = null;
    const clearTimers = () => {
      window.clearTimeout(timer);
      window.clearTimeout(pingTimer);
      window.clearTimeout(deadTimer);
    };
    // The socket is gone: closed, or silent past a deadline (a phone that slept or changed networks often
    // never delivers "close"). Drop it and try again with backoff; after giveUpAfter, stop and offer Retry.
    const lost = (sock: WebSocket) => {
      if (ws.current !== sock || stopped.current) return;
      ws.current = null;
      sock.onopen = null;
      sock.onmessage = null;
      sock.onclose = null;
      sock.close();
      clearTimers();
      lostSince ??= Date.now();
      if (Date.now() - lostSince >= net.giveUpAfter) return setStatus('failed');
      setStatus('lost');
      attempt += 1;
      const wait = Math.min(net.maxBackoff, 500 * 2 ** (attempt - 1));
      timer = window.setTimeout(connect, wait * (0.8 + Math.random() * 0.4));
    };
    const deadline = (sock: WebSocket, ms: number) => {
      window.clearTimeout(deadTimer);
      deadTimer = window.setTimeout(() => (deadTimer = window.setTimeout(() => lost(sock), 300)), ms);
    };
    const probe = (within = net.pongWithin) => {
      const sock = ws.current;
      if (!sock || sock.readyState !== WebSocket.OPEN) return;
      sock.send(JSON.stringify({ t: 'ping', n: ++pingSeq }));
      deadline(sock, within);
    };
    const heard = () => {
      window.clearTimeout(deadTimer);
      window.clearTimeout(pingTimer);
      pingTimer = window.setTimeout(() => probe(), net.pingEvery);
    };
    const connect = () => {
      if (stopped.current) return;
      clearTimers();
      const sock = new WebSocket(socketUrl());
      ws.current = sock;
      deadline(sock, net.connectWithin);
      sock.onopen = () => {
        heard();
        if (code.current && watching.current) {
          const token = watchToken.load(code.current);
          sock.send(JSON.stringify({ t: 'join', room: code.current, name: intent.name, token: token ?? undefined, watch: true }));
          return;
        }
        // A PIN (taking a seat back from another device) is only needed until this browser holds the seat token.
        const token = code.current ? seatToken.load(code.current) : null;
        const pin = intent.kind === 'join' && (!token || !joinedOnce.current) ? intent.pin : undefined;
        if (code.current) sock.send(JSON.stringify({ t: 'join', room: code.current, name: intent.name, token: token ?? undefined, pin }));
        else if (intent.kind === 'create') sock.send(JSON.stringify({ t: 'create', name: intent.name, game: intent.game }));
      };
      sock.onmessage = (ev) => {
        heard();
        const msg = JSON.parse(ev.data) as ServerMsg | PongMsg;
        if (msg.t === 'pong') return;
        if (msg.t === 'joined') {
          joinedOnce.current = true;
          code.current = msg.room;
          watching.current = !!msg.spectator;
          if (msg.spectator) watchToken.save(msg.room, msg.token);
          else {
            // Seated (perhaps a spectator who took a free seat): from now on this browser rejoins as that seat.
            seatToken.save(msg.room, msg.token);
            watchToken.clear(msg.room);
          }
          onJoined?.(msg.room);
        } else if (msg.t === 'room') {
          attempt = 0;
          lostSince = null;
          setStatus('open');
          setRoom({ room: msg.room, at: Date.now() });
        } else if (msg.t === 'dms') {
          // A fresh join: the room's whole history for this seat (a seat taken back on another device brings its conversations).
          setDms(mergeDms([], msg.lines));
        } else if (msg.t === 'dm') {
          setDms((have) => mergeDms(have, [msg.line]));
        } else if (msg.t === 'error') {
          const toast = { code: msg.code ?? 'bad', params: msg.params, message: msg.message, at: Date.now() };
          const beforeJoin = !joinedOnce.current && REFUSED.has(msg.code ?? '');
          if (SEATLESS.has(msg.code ?? '') || beforeJoin) {
            if (code.current && msg.code === 'no-room') {
              seatToken.clear(code.current);
              watchToken.clear(code.current);
            }
            stopped.current = true;
            clearTimers();
            setFatal(toast);
            sock.close();
          } else setError(toast);
        }
      };
      sock.onclose = () => lost(sock);
    };
    const retry = () => {
      if (stopped.current) return;
      if (ws.current) {
        const sock = ws.current;
        ws.current = null;
        sock.onclose = null;
        sock.close();
      }
      attempt = 0;
      lostSince = Date.now();
      setStatus('lost');
      connect();
    };
    retryRef.current = retry;
    // The page woke up or the network came back: check the connection at once.
    const wake = () => {
      if (stopped.current || document.visibilityState === 'hidden') return;
      const sock = ws.current;
      if (sock?.readyState === WebSocket.OPEN) return probe(Math.min(3000, net.pongWithin));
      if (sock?.readyState === WebSocket.CONNECTING) return;
      retry();
    };
    window.addEventListener('online', wake);
    window.addEventListener('pageshow', wake);
    document.addEventListener('visibilitychange', wake);
    connect();
    return () => {
      stopped.current = true;
      clearTimers();
      window.removeEventListener('online', wake);
      window.removeEventListener('pageshow', wake);
      document.removeEventListener('visibilitychange', wake);
      ws.current?.close();
    };
    // The intent is fixed for the lifetime of this component.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const send = useCallback((msg: ClientMsg) => {
    if (ws.current?.readyState !== WebSocket.OPEN) return false;
    ws.current.send(JSON.stringify(msg));
    return true;
  }, []);
  const stop = useCallback(() => {
    stopped.current = true;
    ws.current?.close();
  }, []);
  const retry = useCallback(() => retryRef.current(), []);
  return { room: room?.room ?? null, receivedAt: room?.at ?? 0, status, fatal, error, dms, send, stop, retry };
}

/** A server error in the reader's language: a game rule ('illegal' + params.rule) from the game's dictionary, else `err.<code>`. */
export function errorText(e: Toast, t: T, game?: GameText): string {
  if (e.code === 'illegal' && typeof e.params?.rule === 'string') {
    const key = `err.${e.params.rule}`;
    if (hasKey(key, game)) return t(key, e.params);
  }
  const key = `err.${e.code}`;
  return hasKey(key) ? t(key, e.params) : e.message;
}

/* ================================================================== shell */

export function Online({
  intent,
  onExit,
  onNeedPin,
  onJoined,
  onWatch,
}: {
  intent: OnlineIntent;
  onExit: () => void;
  onNeedPin: (code: string) => void;
  onJoined?: (code: string) => void;
  /** The room is full or playing: watch it instead, under this name. */
  onWatch?: (code: string, name: string) => void;
}) {
  const { t, lang } = useI18n();
  const c = useRoomConnection(intent, onJoined);
  // A tab per room is easy to tell apart: the game and the room code in the title.
  useTitle(c.room ? `${gameMeta(c.room.gameId)?.title[lang] ?? c.room.gameId} ${c.room.code}` : null);
  const leave = () => {
    if (c.room) {
      c.send({ t: 'leave' });
      // Leaving the lobby frees the seat; mid-game the seat stays and the room link still rejoins it.
      // A spectator who leaves is gone: the link asks again next time.
      if (c.room.spectator) watchToken.clear(c.room.code);
      else if (c.room.phase === 'lobby') seatToken.clear(c.room.code);
    }
    c.stop();
    onExit();
  };

  if (c.fatal) {
    const code = intent.kind === 'join' ? intent.code.toUpperCase() : '';
    const needPin = intent.kind === 'join' && !intent.watch && (c.fatal.code === 'started' || c.fatal.code === 'pin');
    // Full, or already playing: anyone can still watch.
    const canWatch = intent.kind === 'join' && !intent.watch && !!onWatch && (c.fatal.code === 'started' || c.fatal.code === 'full');
    return (
      <div className="page">
        <TopBar>
          <Prefs />
        </TopBar>
        <main className="narrow">
          <h1 className="page-title">{t('online.cantJoin')}</h1>
          <p className="notice" data-testid="fatal">
            {errorText(c.fatal, t)}
          </p>
          {c.fatal.code === 'replaced' && (
            <>
              <small className="hint">{t('online.replacedHint')}</small>
              <button className="big" onClick={() => location.reload()} data-testid="take-seat-here">
                {t('online.takeSeatHere')}
              </button>
            </>
          )}
          {canWatch && (
            <button className="primary big" onClick={() => onWatch?.(code, intent.name)} data-testid="watch-instead">
              <Icon name="eye" /> {t('online.watch')}
            </button>
          )}
          {needPin && (
            <button className={canWatch ? 'big' : 'primary big'} onClick={() => onNeedPin(code)} data-testid="pin-retry">
              {t('online.enterPin')}
            </button>
          )}
          <button className={needPin || canWatch ? 'big' : 'primary big'} onClick={leave}>
            {t('common.allGames')}
          </button>
        </main>
      </div>
    );
  }
  const banner =
    c.status !== 'open' &&
    c.room &&
    (c.status === 'failed' ? (
      <div className="net-banner failed" role="alert" data-testid="net-banner">
        <span data-testid="reconnect-failed">
          <b>{t('online.failed')}</b> {t('online.failedHint')}
        </span>
        <span className="net-actions">
          <button className="primary small" onClick={c.retry} data-testid="reconnect-retry">
            {t('online.retry')}
          </button>
          <button className="small" onClick={leave}>
            {t('online.leave')}
          </button>
        </span>
      </div>
    ) : (
      <div className="net-banner" role="status" data-testid="net-banner">
        <b>{t('online.lost')}</b> {t('online.lostHint')}
      </div>
    ));
  if (!c.room) {
    return (
      <div className="page">
        <TopBar />
        <main className="narrow">
          <p className="notice" role="status" data-testid={c.status === 'failed' ? 'reconnect-failed' : 'connecting'}>
            {c.status === 'failed' ? t('online.cannotReachFailed') : c.status === 'lost' ? t('online.cannotReach') : t('online.connecting')}
          </p>
          {c.status === 'failed' && (
            <button className="primary big" onClick={c.retry} data-testid="reconnect-retry">
              {t('online.retry')}
            </button>
          )}
          <button className="ghost-btn" onClick={leave}>
            {t('online.cancel')}
          </button>
        </main>
      </div>
    );
  }
  return (
    <>
      {banner}
      <RoomScreen conn={c} room={c.room} onLeave={leave} />
    </>
  );
}

/** Lobby or table, with the game's client module loaded on demand. */
function RoomScreen({ conn, room, onLeave }: { conn: Connection; room: RoomView; onLeave: () => void }) {
  const { t } = useI18n();
  const client = useGameClient(room.gameId);
  const cue = useTurnCue(room, client && client !== 'missing' ? client.turnOwner : undefined, t);
  if (client === 'missing') {
    return (
      <div className="page">
        <TopBar />
        <main className="narrow">
          <p className="notice">{t('online.noClient')}</p>
          <button className="primary big" onClick={onLeave}>
            {t('common.allGames')}
          </button>
        </main>
      </div>
    );
  }
  if (!client) {
    return (
      <div className="page">
        <TopBar />
        <main className="narrow">
          <p className="notice" role="status">
            {t('common.loading')}
          </p>
        </main>
      </div>
    );
  }
  // The messenger sits beside the screen, not in it: an open conversation (and what is typed in it) stays when the lobby becomes the table.
  return (
    <>
      {room.phase === 'lobby' ? <Lobby conn={conn} room={room} client={client} onLeave={onLeave} /> : <Table conn={conn} room={room} client={client} onLeave={onLeave} cue={cue} />}
      {room.phase !== 'lobby' && <TurnCueLayer cue={cue} t={t} />}
      <Messenger room={room} conn={conn} />
    </>
  );
}

/** The game is over and its results may show: at once when the page opens on it, after the game's resultDelay when it ends live. */
function useResultsShown(room: RoomView, client: GameClient): boolean {
  const over = room.phase === 'over';
  const [shown, setShown] = useState(over);
  useEffect(() => {
    if (!over) return setShown(false);
    if (shown) return;
    const ms = room.game !== null ? (client.resultDelay?.(room.game) ?? 0) : 0;
    if (ms <= 0) return setShown(true);
    const id = window.setTimeout(() => setShown(true), ms);
    return () => window.clearTimeout(id);
    // The delay is read once, when the game ends.
  }, [over]);
  return over && shown;
}

/** Seats in play order: the game's own order (Dalmuti's ranks) or the seat order the room drew. */
function playOrder(room: RoomView, client: GameClient): number[] {
  const own = room.game !== null ? client.playOrder?.(room.game) : null;
  return own && own.length === room.seats.length ? own : room.seats.map((s) => s.seat);
}

/* ================================================================== bits */

function copyText(text: string, input?: HTMLInputElement | null): Promise<boolean> {
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text).then(() => true, () => false);
  // Plain-http LAN pages are not a secure context, so fall back to selecting the field.
  if (input) {
    input.select();
    try {
      return Promise.resolve(document.execCommand('copy'));
    } catch {
      return Promise.resolve(false);
    }
  }
  return Promise.resolve(false);
}

/** Ticks every quarter second while a countdown is on screen. */
function useNow(active: boolean): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [active]);
  return now;
}

/** An error toast for a few seconds (translated now, so a language switch follows it). */
function ErrorToast({ error, game }: { error: Toast | null; game?: GameText }) {
  const { t } = useI18n(game);
  const [shown, setShown] = useState<Toast | null>(null);
  useEffect(() => {
    if (!error) return;
    setShown(error);
    const id = window.setTimeout(() => setShown(null), 4000);
    return () => window.clearTimeout(id);
  }, [error]);
  if (!shown) return null;
  return (
    <div className="toast" role="alert" data-testid="toast">
      {errorText(shown, t, game)}
    </div>
  );
}

function Avatar({ seat }: { seat: SeatView }) {
  return (
    <span className="avatar" data-seat={seat.seat % 8} aria-hidden>
      {seat.kind === 'open' ? '' : seat.kind === 'bot' ? <Icon name="chip" /> : seat.name.slice(0, 1).toUpperCase()}
    </span>
  );
}

/* ================================================================== chat */

/** A chat line the viewer sent: a seat's own line, or for a spectator the line under its own name. */
function isMine(room: RoomView, l: ChatLine): boolean {
  if (room.spectator) return !!l.spectator && l.name === room.spectators.find((s) => s.you)?.name;
  return !l.spectator && l.seat === room.you;
}

function Chat({ room, send, compact = false }: { room: RoomView; send: (m: ClientMsg) => void; compact?: boolean }) {
  const { t } = useI18n();
  const [text, setText] = useState('');
  const list = useRef<HTMLOListElement>(null);
  const last = room.chat.at(-1)?.id ?? 0;
  // The host can turn spectator chat off; a spectator then reads along.
  const muted = room.spectator && !room.config.spectatorChat;
  useEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [last]);
  return (
    <section className={`chat ${compact ? 'compact' : ''}`} aria-labelledby="chat-head" data-testid="chat">
      <h2 id="chat-head" className="panel-head">
        <Icon name="chat" /> {t('chat.title')}
      </h2>
      <ol className="chat-lines" ref={list} aria-live="polite">
        {room.chat.length === 0 && <li className="chat-empty">{t('chat.empty')}</li>}
        {room.chat.map((l) => (
          <li key={l.id} className={isMine(room, l) ? 'mine' : ''} data-testid="chat-line">
            <b data-seat={l.spectator ? undefined : l.seat % 8}>{l.name}</b>
            {l.spectator && <span className="chat-tag">{t('chat.spectatorTag')}</span>} <span>{l.text}</span>
          </li>
        ))}
      </ol>
      <form
        className="chat-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!text.trim()) return;
          send({ t: 'chat', text });
          setText('');
        }}
      >
        <input
          value={text}
          maxLength={CHAT_MAX}
          aria-label={t('chat.say')}
          placeholder={muted ? t('chat.spectatorsOff') : t('chat.say')}
          disabled={muted}
          data-testid="chat-input"
          onChange={(e) => setText(e.target.value)}
        />
        <button type="submit" aria-label={t('chat.send')} disabled={muted} data-testid="chat-send">
          <Icon name="send" />
        </button>
      </form>
    </section>
  );
}

/* ================================================================== spectators */

/** Everyone watching without a seat, apart from the seats, with a count. Nothing when nobody watches. */
function Spectators({ room }: { room: RoomView }) {
  const { t } = useI18n();
  if (room.spectators.length === 0) return null;
  return (
    <section className="spectators" aria-labelledby="spectators-head" data-testid="spectators" tabIndex={0}>
      <h2 id="spectators-head" className="spectators-head">
        <Icon name="eye" /> <span className="spectators-text">{t('spectators.title', { count: room.spectators.length })}</span>
        <span className="spectators-n" aria-hidden="true">
          {room.spectators.length}
        </span>
      </h2>
      <ul className="spectator-list">
        {room.spectators.map((s, i) => (
          <li key={`${i}-${s.name}`} data-testid="spectator">
            {s.name}
            {s.you && <span className="chip you">{t('lobby.you')}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A spectator's own line: what watching means here, and a free seat to take in the lobby. */
function WatchBar({ room, send }: { room: RoomView; send: (m: ClientMsg) => void }) {
  const { t } = useI18n();
  const free = room.phase === 'lobby' && room.seats.filter((s) => s.kind === 'human').length < room.maxPlayers;
  return (
    <div className="watch-bar" role="status" data-testid="watch-bar" tabIndex={0}>
      <span>
        <b>{t('watch.title')}</b> {room.phase === 'lobby' ? (free ? t('watch.lobbyFree') : t('watch.lobbyFull')) : t('watch.playing')}
      </span>
      {free && (
        <button className="primary small" onClick={() => send({ t: 'sit' })} data-testid="take-seat">
          {t('watch.sit')}
        </button>
      )}
    </div>
  );
}

/* ================================================================== lobby */

export function Lobby({ conn, room, client, onLeave }: { conn: Connection; room: RoomView; client: GameClient; onLeave: () => void }) {
  const { t, lang } = useI18n(client.text);
  const send = conn.send;
  const isHost = room.hostSeat === room.you;
  const meta = gameMeta(room.gameId);
  const link = roomLink(room.code);
  const linkRef = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState(false);
  // Opened as localhost: that link is useless to friends, so also offer the LAN address the server found.
  const [lanLink, setLanLink] = useState<string | null>(null);
  useEffect(() => {
    if (!['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) return;
    fetch('/info')
      .then((r) => r.json())
      .then((info: { lan?: string[] }) => info.lan?.[0] && setLanLink(`${info.lan[0]}/?room=${room.code}`))
      .catch(() => {});
  }, [room.code]);
  const humans = room.seats.filter((s) => s.kind === 'human').length;
  const n = room.startingPlayers;
  const host = room.seats[room.hostSeat];
  const counts = Array.from({ length: room.maxPlayers - room.minPlayers + 1 }, (_, i) => room.minPlayers + i);
  const Options = client.Options;

  return (
    <div className="page">
      <TopBar>
        <Prefs />
      </TopBar>
      <main className="lobby" data-testid="lobby">
        <div className="lobby-main">
          <header className="lobby-head">
            <p className="lobby-game">{meta?.title[lang] ?? room.gameId}</p>
            <h1 className="room-code" data-testid="room-code-display">
              <span className="sr-only">{t('lobby.room')} </span>
              {room.code}
            </h1>
          </header>

          <div className="field">
            <label htmlFor="room-link">{t('lobby.invite')}</label>
            <div className="join-row">
              <input id="room-link" ref={linkRef} readOnly value={link} data-testid="room-link" onFocus={(e) => e.target.select()} />
              <button onClick={() => copyText(link, linkRef.current).then((ok) => (setCopied(ok), window.setTimeout(() => setCopied(false), 1800)))} data-testid="copy-link">
                <Icon name={copied ? 'check' : 'link'} /> {copied ? t('lobby.copied') : t('lobby.copy')}
              </button>
            </div>
            <small className="hint">{t('lobby.inviteHint', { code: room.code })}</small>
            {lanLink && (
              <small className="hint" data-testid="lan-link">
                {t('lobby.lan', { link: lanLink })}
              </small>
            )}
          </div>

          <ol className="seat-list" data-testid="seats">
            {room.seats.map((s) => (
              <li key={s.seat} className={`seat-row ${s.kind}`} data-testid={`seat-${s.seat}`}>
                <Avatar seat={s} />
                <span className="seat-name">{s.kind === 'open' ? t('lobby.openSeat') : s.name}</span>
                <span className="seat-tags">
                  {s.seat === room.you && <span className="chip you">{t('lobby.you')}</span>}
                  {s.seat === room.hostSeat && <span className="chip host">{t('lobby.host')}</span>}
                  {s.kind === 'bot' && <span className="chip">{t('lobby.computer')}</span>}
                  {s.kind === 'human' && !s.connected && <span className="chip warn">{t('lobby.away')}</span>}
                </span>
                {isHost && s.kind === 'human' && s.seat !== room.you && (
                  <button className="ghost-btn small" onClick={() => send({ t: 'removeSeat', seat: s.seat })} aria-label={t('lobby.removeTitle', { name: s.name })}>
                    {t('lobby.remove')}
                  </button>
                )}
              </li>
            ))}
          </ol>

          <Spectators room={room} />

          {room.spectator ? (
            <WatchBar room={room} send={send} />
          ) : isHost ? (
            <button className="primary big" data-testid="lobby-start" disabled={n < room.minPlayers} onClick={() => send({ t: 'start' })}>
              {n < room.minPlayers ? t('lobby.needPlayers', { min: room.minPlayers }) : t('lobby.start', { players: n })}
            </button>
          ) : (
            <p className="notice" role="status" data-testid="lobby-wait">
              {t('lobby.waitHost', { name: host?.name ?? t('lobby.theHost') })}
            </p>
          )}
          <ErrorToast error={conn.error} game={client.text} />
        </div>

        <aside className="lobby-side">
          <div className="panel">
            <h2 className="panel-head">{t('lobby.settings')}</h2>
            <fieldset className="field" disabled={!isHost}>
              <legend>{t('lobby.players')}</legend>
              <div className="seg" role="radiogroup">
                {counts.map((c) => (
                  <button key={c} role="radio" aria-checked={room.config.players === c} data-testid={`lobby-count-${c}`} className={room.config.players === c ? 'on' : ''} disabled={!isHost || c < humans} onClick={() => send({ t: 'config', config: { players: c } })}>
                    {c}
                  </button>
                ))}
              </div>
            </fieldset>
            <label className="check-row">
              <input type="checkbox" disabled={!isHost} checked={room.config.fillBots} data-testid="lobby-bots" onChange={(e) => send({ t: 'config', config: { fillBots: e.target.checked } })} />
              {t('lobby.fillBots')}
            </label>
            <fieldset className="field" disabled={!isHost}>
              <legend>{t('lobby.timer')}</legend>
              <div className="seg" role="radiogroup">
                {TIMER_OPTIONS.map((s) => (
                  <button key={s} role="radio" aria-checked={room.config.timer === s} className={room.config.timer === s ? 'on' : ''} data-testid={`lobby-timer-${s}`} disabled={!isHost} onClick={() => send({ t: 'config', config: { timer: s } })}>
                    {s === 0 ? t('lobby.timerOff') : t('lobby.seconds', { n: s })}
                  </button>
                ))}
              </div>
            </fieldset>
            {Options && <Options options={room.config.options} disabled={!isHost} players={n} t={t} set={(patch) => send({ t: 'config', config: { options: patch } })} />}
            <SpectatorChatBox room={room} send={send} disabled={!isHost} />
            <DmSwitch room={room} send={send} disabled={!isHost} />
          </div>
          {!room.spectator && (
            <div className="panel pin-box">
              <span>{t('menu.pin')}</span>
              <b className="pin" data-testid="my-pin">
                {room.myPin}
              </b>
              <small className="hint">{t('menu.pinHelp')}</small>
            </div>
          )}
          <Chat room={room} send={send} compact />
          <div className="lobby-links">
            <button className="ghost-btn" onClick={() => go({ kind: 'rules', id: room.gameId })} data-testid="lobby-rules">
              <Icon name="book" /> {t('home.rules')}
            </button>
            <button className="ghost-btn" onClick={onLeave} data-testid="lobby-leave">
              <Icon name="door" /> {t('lobby.leave')}
            </button>
          </div>
        </aside>
      </main>
    </div>
  );
}

/** Host: let seated players send each other private messages, or not (lobby settings, and the table menu during a game). */
function DmSwitch({ room, send, disabled }: { room: RoomView; send: (m: ClientMsg) => void; disabled: boolean }) {
  const { t } = useI18n();
  return (
    <label className="check-row">
      <input type="checkbox" disabled={disabled} checked={room.config.dm} data-testid="dm-switch" onChange={(e) => send({ t: 'config', config: { dm: e.target.checked } })} />
      {t('lobby.dm')}
    </label>
  );
}

/** Host: let spectators chat, or not (lobby settings, and the table menu during a game). */
function SpectatorChatBox({ room, send, disabled }: { room: RoomView; send: (m: ClientMsg) => void; disabled: boolean }) {
  const { t } = useI18n();
  return (
    <label className="check-row">
      <input type="checkbox" disabled={disabled} checked={room.config.spectatorChat} data-testid="spectator-chat" onChange={(e) => send({ t: 'config', config: { spectatorChat: e.target.checked } })} />
      {t('lobby.spectatorChat')}
    </label>
  );
}

/* ================================================================== table */

export function Table({ conn, room, client, onLeave, cue }: { conn: Connection; room: RoomView; client: GameClient; onLeave: () => void; cue?: TurnCue }) {
  const { t, lang } = useI18n(client.text);
  const send = conn.send;
  const meta = gameMeta(room.gameId);
  const [drawer, setDrawer] = useState<'rules' | 'menu' | null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const me = room.seats[room.you];
  // A spectator's screen has nothing to play; a stray click sends nothing.
  const act = useCallback((action: unknown) => (room.spectator ? undefined : send({ t: 'act', action })), [send, room.spectator]);
  const isHost = room.hostSeat === room.you;
  const Screen = client.Screen;
  const waitingOn = room.seats.filter((s) => s.pending);
  const myMove = room.phase === 'playing' && waitingOn.some((s) => s.seat === room.you);
  const unread = useUnread(room, chatOpen);
  const resultsShown = useResultsShown(room, client);
  const rail = useRail();
  // A game with a chat place of its own (World Trader's log tab) draws the chat there, beside the rail; a phone keeps the frame's.
  const ownChat = !!client.ownChat && rail;
  // A game with a dock (World Trader): the log and chat pills at the bottom right instead of the rail button or a chat place.
  const dock = !!client.dock && rail;
  const [feed, setFeed] = useState<LogFeed | null>(null);
  const lastChat = room.chat.at(-1);

  return (
    <TableChat.Provider value={{ chat: ownChat ? <Chat room={room} send={send} /> : null, unread, setShown: setChatOpen, dock, setLog: setFeed }}>
    <div className={`table-page ${dock ? 'has-dock' : ''}`} data-testid="table" data-phase={room.phase} data-turn-cues={cue?.count ?? 0}>
      <header className="topbar">
        <a
          className="wordmark"
          href="/"
          onClick={(e) => {
            e.preventDefault();
            setDrawer('menu');
          }}
        >
          boredgame
        </a>
        <h1 className="table-title">{meta?.title[lang] ?? room.gameId}</h1>
        <button className="room-chip ghost-btn" onClick={() => copyText(roomLink(room.code))} aria-label={t('menu.copyLink')} data-testid="room-chip">
          {room.code}
        </button>
        <div className="topbar-rest">
          <button className="ghost-btn" onClick={() => setDrawer(drawer === 'rules' ? null : 'rules')} aria-expanded={drawer === 'rules'} data-testid="open-rules">
            <Icon name="book" /> <span className="lbl">{t('home.rules')}</span>
          </button>
          <button className="ghost-btn chat-toggle" onClick={() => setChatOpen((o) => !o)} aria-expanded={chatOpen} data-testid="open-chat">
            <Icon name="chat" /> <span className="lbl">{t('chat.title')}</span>
            {unread > 0 && <span className="badge">{unread}</span>}
          </button>
          <button className="ghost-btn" onClick={() => setDrawer(drawer === 'menu' ? null : 'menu')} aria-expanded={drawer === 'menu'} aria-label={t('menu.title')} data-testid="open-menu">
            <Icon name="more" />
          </button>
        </div>
      </header>

      <aside className="table-side">
        <SeatStrip room={room} send={send} receivedAt={conn.receivedAt} order={playOrder(room, client)} />
        <Spectators room={room} />
        {room.spectator && <WatchBar room={room} send={send} />}
        {me?.botControl && (
          <div className="reclaim" role="status" data-testid="reclaim-bar">
            <span>{t('seat.botPlaying')}</span>
            <button className="primary small" onClick={() => send({ t: 'reclaim' })} data-testid="reclaim">
              {t('seat.reclaim')}
            </button>
          </div>
        )}
        {!ownChat && !dock && (
          <button className="ghost-btn rail-chat" onClick={() => setChatOpen((o) => !o)} aria-expanded={chatOpen} aria-label={t('chat.title')} title={t('chat.title')} data-testid="rail-chat">
            <Icon name="chat" />
            {unread > 0 && <span className="badge">{unread}</span>}
          </button>
        )}
        {!ownChat && !dock && (
          <div className={`side-chat ${chatOpen ? 'open' : ''}`} onKeyDown={(e) => e.key === 'Escape' && setChatOpen(false)}>
            <button className="ghost-btn small chat-close" onClick={() => setChatOpen(false)} aria-label={t('common.close')}>
              <Icon name="close" />
            </button>
            <Chat room={room} send={send} />
          </div>
        )}
      </aside>

      <main className="table-main">
        {resultsShown && room.result && <Results room={room} client={client} send={send} t={t} />}
        <p className={`status-line ${myMove ? 'mine' : ''} ${cue?.id ? 'cue' : ''}`} role="status" data-testid="status">
          {room.phase === 'over'
            ? t('status.over')
            : myMove
              ? t('status.you')
              : waitingOn.length
                ? t('status.waiting', { names: waitingOn.map((s) => s.name).join(', ') })
                : t('status.busy')}
        </p>
        <div className="screen" data-testid="game-screen">
          <Screen view={room.game} room={room} me={room.you} act={act} t={t} lang={lang} />
        </div>
        <ErrorToast error={conn.error} game={client.text} />
      </main>

      {dock && <LogChatDock log={feed} chat={<Chat room={room} send={send} />} unread={unread} last={lastChat ? { id: lastChat.id, name: lastChat.name, text: lastChat.text } : null} setShown={setChatOpen} />}

      {drawer && (
        <div className="drawer-scrim" onClick={() => setDrawer(null)}>
          <div className="drawer" role="dialog" aria-modal="true" aria-label={drawer === 'rules' ? t('home.rules') : t('menu.title')} onClick={(e) => e.stopPropagation()} data-testid={`drawer-${drawer}`}>
            <div className="drawer-head">
              <h2>{drawer === 'rules' ? t('rules.title', { game: meta?.title[lang] ?? room.gameId }) : t('menu.title')}</h2>
              <button className="ghost-btn" onClick={() => setDrawer(null)} aria-label={t('common.close')} data-testid="drawer-close" autoFocus>
                <Icon name="close" />
              </button>
            </div>
            {drawer === 'rules' ? (
              <RulebookBody client={client} lang={lang} id={`d-${room.gameId}`} />
            ) : (
              <div className="menu">
                <div className="field">
                  <span>{t('prefs.theme')}</span>
                  <ThemeSwitch />
                </div>
                <div className="field">
                  <span>{t('prefs.language')}</span>
                  <LanguageSwitch />
                </div>
                {!room.spectator && (
                  <div className="pin-box">
                    <span>{t('menu.pin')}</span>
                    <b className="pin" data-testid="menu-pin">
                      {room.myPin}
                    </b>
                    <small className="hint">{t('menu.pinHelp')}</small>
                  </div>
                )}
                {isHost && <SpectatorChatBox room={room} send={send} disabled={false} />}
                {isHost && <DmSwitch room={room} send={send} disabled={false} />}
                <button onClick={() => copyText(roomLink(room.code))}>
                  <Icon name="link" /> {t('menu.copyLink')}
                </button>
                <button className="danger" onClick={onLeave} data-testid="menu-leave">
                  <Icon name="door" /> {room.spectator ? t('menu.stopWatching') : t('menu.leave')}
                </button>
                <small className="hint">{room.spectator ? t('menu.stopWatchingHint') : t('menu.leaveHint')}</small>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
    </TableChat.Provider>
  );
}

/** Chat lines that arrived while the chat panel was closed (small screens). */
function useUnread(room: RoomView, open: boolean): number {
  const seen = useRef(room.chat.at(-1)?.id ?? 0);
  const last = room.chat.at(-1)?.id ?? 0;
  if (open) seen.current = last;
  return open ? 0 : room.chat.filter((l) => l.id > seen.current && !isMine(room, l)).length;
}

/** Everyone at the table: who the game waits for, timers, away players and the host's hand-over. */
function SeatStrip({ room, send, receivedAt, order }: { room: RoomView; send: (m: ClientMsg) => void; receivedAt: number; order: number[] }) {
  const { t } = useI18n();
  const isHost = room.hostSeat === room.you;
  const ticking = room.seats.some((s) => s.msLeft !== null);
  const now = useNow(ticking);
  // Listed in play order: the order the room drew for this game, or the game's own (Dalmuti's ranks).
  const seats = order.map((i) => room.seats[i]).filter((s): s is SeatView => !!s);
  // On a phone the strip is one scrolling row: keep the seat the game waits for in view (nothing scrolls on a rail).
  const strip = useRef<HTMLOListElement>(null);
  const waitingOn = seats.find((s) => s.pending)?.seat;
  useEffect(() => {
    const row = strip.current;
    const li = row?.querySelector<HTMLElement>('.seat.pending');
    if (!row || !li || row.scrollWidth <= row.clientWidth) return;
    row.scrollLeft += li.getBoundingClientRect().left - row.getBoundingClientRect().left - (row.clientWidth - li.offsetWidth) / 2;
  }, [waitingOn]);
  return (
    <ol className="seat-strip" data-testid="seat-strip" aria-label={t('order.title')} ref={strip}>
      {seats.map((s) => {
        const left = s.msLeft === null ? null : Math.max(0, Math.ceil((s.msLeft - (now - receivedAt)) / 1000));
        const away = s.kind === 'human' && !s.connected;
        return (
          <li
            key={s.seat}
            tabIndex={0}
            className={`seat ${s.pending ? 'pending' : ''} ${s.seat === room.you ? 'me' : ''} ${away && !s.botControl ? 'away' : ''} ${s.botControl ? 'botctl' : ''}`}
            data-testid={`table-seat-${s.seat}`}
            data-pending={s.pending}
          >
            <Avatar seat={s} />
            <span className="seat-label">
              <span className="seat-name">
                {s.name}
                {s.seat === room.you && <span className="sr-only"> ({t('lobby.you')})</span>}
              </span>
              {/* Shown only in the rail's hover label (the chips beside it are what a screen reader reads). */}
              <span className="seat-status" aria-hidden="true">
                {[s.seat === room.hostSeat && t('lobby.host'), s.kind === 'bot' && t('lobby.computer'), s.botControl && t('seat.computerPlays'), away && !s.botControl && t('lobby.away')].filter(Boolean).join(' · ')}
              </span>
            </span>
            <span className="seat-tags">
              {s.seat === room.hostSeat && (
                <span className="chip host" title={t('lobby.host')}>
                  <Icon name="crown" />
                  <span className="sr-only">{t('lobby.host')}</span>
                </span>
              )}
              {s.kind === 'bot' && <span className="chip">{t('lobby.computer')}</span>}
              {s.botControl && (
                <span className="chip warn" data-testid={`botctl-${s.seat}`}>
                  {t('seat.computerPlays')}
                </span>
              )}
              {away && !s.botControl && (
                <span className="chip warn" data-testid={`away-${s.seat}`}>
                  {t('lobby.away')}
                </span>
              )}
              {s.pending && left === null && <span className="chip turn">{t('seat.thinking')}</span>}
              {left !== null && (
                <span className={`chip turn ${s.clock === 'away' ? 'warn' : ''}`} data-testid={`countdown-${s.seat}`} title={t(s.clock === 'away' ? 'seat.awayTitle' : 'seat.timerTitle')}>
                  <Icon name="clock" /> {left}
                </span>
              )}
              {room.phase === 'over' && s.ready && <span className="chip good">{t('results.readyTag')}</span>}
            </span>
            {isHost && away && !s.botControl && room.phase === 'playing' && (
              <button className="ghost-btn small" onClick={() => send({ t: 'botSeat', seat: s.seat, on: true })} data-testid={`bot-seat-${s.seat}`}>
                {t('seat.handToBot')}
              </button>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/* ================================================================== results */

function Results({ room, client, send, t }: { room: RoomView; client: GameClient; send: (m: ClientMsg) => void; t: T }) {
  const result = room.result!;
  const isHost = room.hostSeat === room.you;
  const me = room.seats[room.you];
  const winners = result.standings.filter((s) => s.rank === 1).map((s) => room.seats[s.seat]?.name ?? '?');
  const outcome = result.outcome;
  // A cooperative game has no winner over anyone, so the room's win tally is left out.
  const showWins = outcome?.kind !== 'coop';
  return (
    <section className="results panel" aria-labelledby="results-head" data-testid="results">
      <h2 id="results-head" data-testid="results-head">
        {outcome ? t(outcome.title, outcome.params) : winners.length > 1 ? t('results.tie', { names: winners.join(', ') }) : t('results.winner', { name: winners[0] })}
      </h2>
      {outcome?.kind === 'team' && (
        <p className="results-sub" data-testid="results-team">
          {t('results.team', { names: winners.join(', ') })}
        </p>
      )}
      {result.reason && (
        <p className="results-sub" data-testid="results-reason">
          {t(result.reason.key, result.reason.params)}
        </p>
      )}
      {outcome?.detail && (
        <p className="results-sub" data-testid="results-detail">
          {t(outcome.detail, outcome.params)}
        </p>
      )}
      <table className="standings">
        <thead>
          <tr>
            <th scope="col" className="place">
              {t('results.place')}
            </th>
            <th scope="col">{t('results.player')}</th>
            {result.standings.some((s) => s.score !== undefined) && (
              <th scope="col" className="num">
                {result.scoreLabel ? t(result.scoreLabel) : t('results.score')}
              </th>
            )}
            {showWins && (
              <th scope="col" className="num">
                {t('results.wins')}
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {result.standings.map((s) => {
            const seat = room.seats[s.seat];
            const note = client.resultNote?.(result, s.seat, t);
            return (
              <tr key={s.seat} className={s.rank === 1 ? 'won' : ''} data-testid={`standing-${s.seat}`}>
                <td className="place">{s.rank}</td>
                <td>
                  {seat?.name}
                  {s.seat === room.you && <span className="chip you">{t('lobby.you')}</span>}
                  {note && <small className="hint"> {note}</small>}
                </td>
                {result.standings.some((x) => x.score !== undefined) && <td className="num">{s.score === undefined ? '' : num(s.score)}</td>}
                {showWins && <td className="num">{room.tally.find((r) => r.name === seat?.name)?.wins ?? 0}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="results-actions">
        {room.spectator ? (
          <small className="hint">{t('results.waitHost', { name: room.seats[room.hostSeat]?.name ?? '' })}</small>
        ) : isHost ? (
          <>
            <button className="primary big" onClick={() => send({ t: 'rematch' })} data-testid="rematch">
              {t('results.rematch')}
            </button>
            <button onClick={() => send({ t: 'lobby' })} data-testid="to-lobby">
              {t('results.lobby')}
            </button>
          </>
        ) : (
          <>
            <button className={me?.ready ? 'on' : 'primary'} aria-pressed={!!me?.ready} onClick={() => send({ t: 'ready', on: !me?.ready })} data-testid="ready">
              {me?.ready ? t('results.readyOn') : t('results.ready')}
            </button>
            <small className="hint">{t('results.waitHost', { name: room.seats[room.hostSeat]?.name ?? '' })}</small>
          </>
        )}
      </div>
    </section>
  );
}

