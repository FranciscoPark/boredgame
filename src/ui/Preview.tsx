import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Ctx, GameEngine } from '../core/engine.ts';
import type { ClientMsg, DmLine, RoomView, SeatView } from '../core/protocol.ts';
import { pick, seeded } from '../core/random.ts';
import type { GameClient } from './gameClient.ts';
import { useI18n } from './i18n.ts';
import { Messenger } from './Messenger.tsx';
import { type Connection, Lobby, Table, type Toast } from './Online.tsx';
import { useGameClient } from './Rulebook.tsx';

/*
 * /?preview=<id>&screen=lobby|table|over[&steps=N][&players=N][&seed=x][&theme=…][&lang=…][&watch=1]
 *
 * A game's screens without a server: the game's real engine runs in this tab
 * with you at seat 0 and computer players in the other seats. `steps` random
 * moves are made first (so the table is mid-game), `over` plays to the end.
 * Your moves go to the engine here, the computers answer, auto steps run.
 * `messages=1` seats people at 0-3 (Dana is you) with sample private conversations, for
 * checking the 1-to-1 messenger (Messenger.tsx); you can write to them too.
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
  /** Mockups: room chat lines, and ms left on the pending seat's turn timer. */
  chat?: string[];
  msLeft?: number;
  /** The moves of seat 0 are made (checks that click through a staged state); nothing else moves by itself. Default: a still picture. */
  live?: boolean;
}
const injected = (): InjectedScene | null => (typeof window === 'undefined' ? null : ((window as { __BOREDGAME_SCENE__?: InjectedScene }).__BOREDGAME_SCENE__ ?? null));

const engines = import.meta.glob<{ default: GameEngine }>('../games/*/engine.ts');
const NAMES = ['Dana', 'Mina', 'Jun', 'Sora', 'Theo', 'Hana', 'Leo', 'Yuna', 'Max', 'Ari'];

/** Sample private conversations for the messenger (?messages=1), as Dana (p0) has them; [from, to, text, minutes ago]. */
const SAMPLE_DMS: Record<'lobby' | 'table', [string, string, string, number][]> = {
  lobby: [
    ['p3', 'p0', '링크 열었어! 이름 소라로 들어왔어', 14],
    ['p0', 'p3', '오 들어왔다 ㅎㅎ 환영', 13],
    ['p1', 'p0', '나 이 게임 처음인데 규칙 좀 알려줄 수 있어?', 9],
    ['p0', 'p1', '응 간단해! 주사위 굴려서 도시 사고, 남이 밟으면 통행료 받는 거야', 8],
    ['p1', 'p0', '오케이 ㅋㅋ 해보면서 배울게', 3],
    ['p1', 'p0', '근데 준이 지난번에 엄청 잘하던데 조심해야겠다', 2],
    ['p2', 'p0', '3분만 기다려줘, 물 좀 떠올게!', 1],
  ],
  table: [
    ['p0', 'p3', '소라야 지금 누구 차례야?', 22],
    ['p3', 'p0', '준 차례! 주사위 굴리는 중', 21],
    ['p1', 'p0', '서울 나한테 넘겨주면 통행료 반값으로 해줄게', 9],
    ['p0', 'p1', '흠… 홍콩이랑 바꾸면 생각해볼게', 8],
    ['p1', 'p0', '홍콩은 좀 ㅋㅋ 대신 다음 판 리벤지 기회 줄게', 2],
    ['p1', 'p0', '진짜 진지하게 생각해봐!', 2],
    ['p2', 'p0', '소라 돈 거의 다 떨어진 것 같지 않아?', 1],
  ],
};
/** What Dana had already read before the picture: everything up to here. */
const SAMPLE_SEEN = { lobby: { p1: 4, p2: 0, p3: 2 }, table: { p1: 4, p2: 0, p3: 2 } };

function sampleDms(screen: 'lobby' | 'table'): DmLine[] {
  const now = Date.now();
  return SAMPLE_DMS[screen].map(([from, to, text, ago], i) => ({ id: i + 1, from, to, text, at: now - ago * 60000 }));
}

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
  const [chat, setChat] = useState<RoomView['chat']>(scene ? (scene.chat ?? []).map((text, i) => ({ id: i + 1, seat: i % names.length, name: names[i % names.length], text, at: 0 })) : [{ id: 1, seat: 1, name: NAMES[1], text: 'gl hf', at: 0 }]);
  // The messenger mockup: four people at the table, with conversations already going.
  const mock = !watch && q.get('messages') === '1';
  const [dms, setDms] = useState<DmLine[]>(() => {
    if (!mock) return [];
    const kind = screen === 'lobby' ? 'lobby' : 'table';
    try {
      localStorage.setItem('boredgame.dmSeen.PREVW', JSON.stringify(SAMPLE_SEEN[kind]));
    } catch {
      /* blocked storage: everything shows as unread */
    }
    return sampleDms(kind);
  });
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
      if (scene && !scene.live) return; // a scene is a still picture
      if (msg.t === 'dm') return setDms((d) => [...d, { id: d.length + 1, from: 'p0', to: msg.to, text: msg.text, at: Date.now() }]);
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
    pid: mock && (i < 4 || scene) ? `p${i}` : '',
    kind: i === 0 || i === 1 || scene || (mock && i < 4) ? 'human' : 'bot',
    name: names[i],
    connected: true,
    botControl: false,
    pending: pending.includes(i),
    msLeft: scene?.msLeft && pending.includes(i) ? scene.msLeft : null,
    clock: scene?.msLeft && pending.includes(i) ? 'timer' : null,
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
    config: { players: n, fillBots: true, timer: 0, options: options as Record<string, unknown>, spectatorChat: true, dm: true },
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
  const conn: Connection = { room, receivedAt: Date.now(), status: 'open', fatal: null, error, dms, send, stop: () => {}, retry: () => {} };
  const leave = () => (location.href = '/');
  return (
    <>
      {state === null ? <Lobby conn={conn} room={room} client={client} onLeave={leave} /> : <Table conn={conn} room={room} client={client} onLeave={leave} />}
      <Messenger room={room} conn={conn} />
    </>
  );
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
