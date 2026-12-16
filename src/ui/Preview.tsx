import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Ctx, GameEngine } from '../core/engine.ts';
import type { ClientMsg, RoomView, SeatView } from '../core/protocol.ts';
import { pick, seeded } from '../core/random.ts';
import type { GameClient } from './gameClient.ts';
import { useI18n } from './i18n.ts';
import { type Connection, Lobby, Table, type Toast } from './Online.tsx';
import { useGameClient } from './Rulebook.tsx';

/*
 * /?preview=<id>&screen=lobby|table|over[&steps=N][&players=N][&seed=x][&theme=…][&lang=…][&watch=1]
 *
 * A game's screens without a server: the game's real engine runs in this tab
 * with you at seat 0 and computer players in the other seats. `steps` random
 * moves are made first (so the table is mid-game), `over` plays to the end.
 * Your moves go to the engine here, the computers answer, auto steps run.
 * `watch=1` shows the room as a spectator sees it: the public view
 * (engine.view(state, -1)), every seat played by the computer.
 * For building a screen quickly and for design checks (Hallmark's render tier)
 * in every theme. Nothing here is saved or sent anywhere.
 *
 * The rulebook screenshots (scripts/rule-shots.mjs) hand the sandbox a ready
 * state instead: window.__BOREDGAME_SCENE__ = { state, me, names, players,
 * options } is set before the page loads. That state is drawn as it is and
 * nothing moves by itself (no computer moves, no auto steps), so the picture
 * shows exactly the situation the scene built (src/games/<id>/scenes.ts).
 */

export interface InjectedScene {
  state: unknown;
  /** The viewer's seat (-1 watches as a spectator). */
  me: number;
  names: string[];
  options?: Record<string, unknown>;
}
const injected = (): InjectedScene | null => (typeof window === 'undefined' ? null : ((window as { __BOREDGAME_SCENE__?: InjectedScene }).__BOREDGAME_SCENE__ ?? null));

const engines = import.meta.glob<{ default: GameEngine }>('../games/*/engine.ts');
const NAMES = ['Dana', 'Mina', 'Jun', 'Sora', 'Theo', 'Hana', 'Leo', 'Yuna', 'Max', 'Ari'];

function useEngine(id: string): GameEngine | null | 'missing' {
  const [engine, setEngine] = useState<GameEngine | null | 'missing'>(null);
  useEffect(() => {
    const entry = Object.entries(engines).find(([p]) => p.split('/').at(-2) === id);
    if (!entry) return setEngine('missing');
    entry[1]().then((m) => setEngine(m.default), () => setEngine('missing'));
  }, [id]);
  return engine;
}

export function Preview({ id, screen, steps }: { id: string; screen: 'lobby' | 'table' | 'over'; steps: number }) {
  const engine = useEngine(id);
  const client = useGameClient(id);
  const { t } = useI18n();
  if (engine === 'missing' || client === 'missing') return <p className="notice">{t('rules.missing')}</p>;
  if (!engine || !client) return <p className="notice">{t('common.loading')}</p>;
  return <Sandbox engine={engine} client={client} screen={screen} steps={steps} />;
}

function Sandbox({ engine, client, screen, steps }: { engine: GameEngine; client: GameClient; screen: 'lobby' | 'table' | 'over'; steps: number }) {
  const q = new URLSearchParams(location.search);
  const scene = useMemo(injected, []);
  const names = scene?.names ?? NAMES;
  const n = scene ? scene.names.length : Math.min(engine.maxPlayers, Math.max(engine.minPlayers, Number(q.get('players')) || Math.min(engine.maxPlayers, 4)));
  const watch = scene ? scene.me < 0 : q.get('watch') === '1';
  const me = scene ? scene.me : watch ? -1 : 0;
  const random = useMemo(() => seeded(q.get('seed') ?? 'preview'), []); // eslint-disable-line react-hooks/exhaustive-deps
  const ctx = useCallback((): Ctx => ({ random, now: Date.now() }), [random]);
  const options = scene?.options ?? engine.options.defaults;
  const [state, setState] = useState<unknown>(() => {
    if (scene) return scene.state;
    if (screen === 'lobby') return null;
    let s = engine.setup(NAMES.slice(0, n).map((name, i) => ({ name, isBot: i > 0 })), options, { random, now: 0 });
    const limit = screen === 'over' ? 100000 : steps;
    for (let i = 0; i < limit && !engine.result(s); i++) s = advance(engine, s, { random, now: 0 }, true);
    return s;
  });
  const [error, setError] = useState<Toast | null>(null);
  const [chat, setChat] = useState<RoomView['chat']>(scene ? [] : [{ id: 1, seat: 1, name: NAMES[1], text: 'gl hf', at: 0 }]);
  const stateRef = useRef(state);
  stateRef.current = state;

  // Computer seats and auto steps move by themselves, a beat apart.
  useEffect(() => {
    if (scene || state === null || engine.result(state)) return;
    const auto = engine.autoStep?.delay(state);
    const botTurn = engine.pending(state).some((s) => s !== me);
    if (auto == null && !botTurn) return;
    const id = window.setTimeout(() => setState((s: unknown) => advance(engine, s, ctx(), watch)), auto ?? 500);
    return () => window.clearTimeout(id);
  }, [state, engine, ctx, me, watch]);

  const send = useCallback(
    (msg: ClientMsg) => {
      if (scene) return; // a scene is a still picture
      if (msg.t === 'chat') return setChat((c) => [...c, { id: c.length + 1, seat: 0, name: NAMES[0], text: msg.text, at: Date.now() }]);
      if (msg.t === 'start' || msg.t === 'rematch') return setState(engine.setup(NAMES.slice(0, n).map((name, i) => ({ name, isBot: i > 0 })), options, ctx()));
      if (msg.t === 'lobby') return setState(null);
      if (msg.t !== 'act' || watch) return;
      const s = stateRef.current;
      if (s === null) return;
      if (!engine.pending(s).includes(0)) return setError({ code: 'not-pending', message: 'not your move', at: Date.now() });
      const out = engine.act(s, 0, msg.action, ctx());
      if (!out.ok) return setError({ code: 'illegal', params: { rule: out.error, ...(out.params ?? {}) }, message: out.error, at: Date.now() });
      setState(out.state);
    },
    [engine, ctx, n, options, watch],
  );

  const result = state === null ? null : engine.result(state);
  const pending = state === null || result || engine.autoStep?.delay(state) != null ? [] : engine.pending(state);
  const seats: SeatView[] = Array.from({ length: n }, (_, i) => ({
    seat: i,
    kind: i === 0 || i === 1 || scene ? 'human' : 'bot',
    name: names[i],
    connected: true,
    botControl: false,
    pending: pending.includes(i),
    msLeft: null,
    clock: null,
    ready: false,
  }));
  const room: RoomView = {
    code: 'PREVW',
    gameId: engine.id,
    you: me,
    spectator: watch,
    myPin: watch ? '' : '0000',
    phase: state === null ? 'lobby' : result ? 'over' : 'playing',
    hostSeat: 0,
    config: { players: n, fillBots: true, timer: 0, options: options as Record<string, unknown>, spectatorChat: true },
    seats,
    startingPlayers: n,
    minPlayers: engine.minPlayers,
    maxPlayers: engine.maxPlayers,
    game: state === null ? null : engine.view(state, me),
    spectators: watch ? [{ name: 'Guest', you: true }] : [{ name: 'Guest', you: false }],
    result,
    tally: result ? result.standings.filter((s) => s.rank === 1).map((s) => ({ name: names[s.seat], wins: 1 })) : [],
    gameNo: 1,
    chat,
  };
  const conn: Connection = { room, receivedAt: Date.now(), status: 'open', fatal: null, error, send, stop: () => {}, retry: () => {} };
  const leave = () => (location.href = '/');
  return state === null ? <Lobby conn={conn} room={room} client={client} onLeave={leave} /> : <Table conn={conn} room={room} client={client} onLeave={leave} />;
}

/** One step of the game: an auto step if one is due, else a move by a pending seat (computers only, unless `anyone`). */
function advance(engine: GameEngine, s: unknown, ctx: Ctx, anyone: boolean): unknown {
  if (engine.result(s)) return s;
  if (engine.autoStep && engine.autoStep.delay(s) != null) return engine.autoStep.run(s, ctx);
  const seats = engine.pending(s).filter((x) => anyone || x !== 0);
  if (!seats.length) return s;
  const seat = pick(ctx.random, seats);
  const out = engine.act(s, seat, engine.bot(s, seat, ctx), ctx);
  return out.ok ? out.state : s;
}
