/**
 * The Resistance: Avalon, for 5 to 10 players.
 *
 * Hidden teams: good (Merlin, Percival, loyal servants) against evil (the
 * Assassin, Morgana, Mordred, Oberon, minions). Each round a leader proposes a
 * quest team, everyone votes on it in public, and an approved team plays quest
 * cards in secret: good must play success, evil may play fail. Three failed
 * quests, or five rejected proposals in a row, win for evil. Three successful
 * quests give the Assassin one shot at Merlin: a hit wins for evil, a miss wins
 * for good. Optional Lady of the Lake after quests 2, 3 and 4.
 *
 * Role knowledge is the secret this engine guards: view() hands each seat only
 * what its role sees at the start, and every role only at the end.
 */
import { type Ctx, type GameEngine, type GameResult, err, ok } from '../../core/engine.ts';
import { pick, randomInt, shuffle } from '../../core/random.ts';

export type Role = 'merlin' | 'percival' | 'servant' | 'assassin' | 'morgana' | 'mordred' | 'oberon' | 'minion';
export type Side = 'good' | 'evil';

export const EVIL_ROLES: readonly Role[] = ['assassin', 'morgana', 'mordred', 'oberon', 'minion'];
export const sideOf = (r: Role): Side => (EVIL_ROLES.includes(r) ? 'evil' : 'good');

/** Evil players by table size (the rest are good). */
export const EVIL_COUNT: Record<number, number> = { 5: 2, 6: 2, 7: 3, 8: 3, 9: 3, 10: 4 };
/** Quest team sizes by table size, quests 1 to 5. */
export const TEAM_SIZES: Record<number, number[]> = {
  5: [2, 3, 2, 3, 3],
  6: [2, 3, 4, 3, 4],
  7: [2, 3, 3, 4, 4],
  8: [3, 4, 4, 5, 5],
  9: [3, 4, 4, 5, 5],
  10: [3, 4, 4, 5, 5],
};
/** Fail cards needed to fail each quest: the fourth needs two at 7 players or more. */
export const failsNeeded = (n: number, quest: number) => (quest === 3 && n >= 7 ? 2 : 1);
/** Proposals per quest: the fifth rejection in a row wins for evil. */
export const MAX_ATTEMPTS = 5;

export interface Options {
  percival: boolean;
  morgana: boolean;
  mordred: boolean;
  oberon: boolean;
  lady: boolean;
}

export const OPTION_KEYS = ['percival', 'morgana', 'mordred', 'oberon', 'lady'] as const;
/** Special evil roles in the order they keep their place when the evil side is too small for all of them. */
const EVIL_SPECIALS = ['morgana', 'mordred', 'oberon'] as const;

/** The roles a table of `n` plays with these options: good first, then evil. Specials that do not fit are left out (Oberon first, then Mordred). */
export function rolesFor(n: number, o: Options): Role[] {
  const evil = EVIL_COUNT[n];
  const good: Role[] = ['merlin'];
  if (o.percival) good.push('percival');
  while (good.length < n - evil) good.push('servant');
  const bad: Role[] = ['assassin'];
  for (const r of EVIL_SPECIALS) if (o[r] && bad.length < evil) bad.push(r);
  while (bad.length < evil) bad.push('minion');
  return [...good, ...bad];
}

export interface Proposal {
  quest: number;
  attempt: number;
  leader: number;
  team: number[];
  /** Every seat's vote, once all have voted (public from then on). */
  votes: boolean[];
  approved: boolean;
}

export interface QuestResult {
  team: number[];
  fails: number;
  needed: number;
  success: boolean;
}

export type Phase = 'night' | 'propose' | 'vote' | 'voteReveal' | 'quest' | 'questReveal' | 'lady' | 'assassin' | 'done';
export type WinReason = 'quests-failed' | 'rejected' | 'merlin-found' | 'merlin-safe';

export interface State {
  names: string[];
  /** Secret: each seat's role. */
  roles: Role[];
  phase: Phase;
  /** Seats that pressed "I know my role" (night phase). */
  seen: boolean[];
  leader: number;
  /** 0..4 */
  quest: number;
  /** 1..5: proposal number for this quest. */
  attempt: number;
  team: number[];
  /** Secret until everyone has voted. */
  votes: (boolean | null)[];
  /** Secret, always: quest cards of the team (true = success). Only the number of fails is ever shown. */
  cards: (boolean | null)[];
  /** The cards of the quest just played, shuffled (shown during the reveal). */
  shownCards: boolean[] | null;
  quests: (QuestResult | null)[];
  history: Proposal[];
  lady: { holder: number; held: number[]; checks: { by: number; target: number; evil: boolean }[] } | null;
  assassinTarget: number | null;
  winner: Side | null;
  reason: WinReason | null;
}

export type Action =
  | { type: 'seen' }
  | { type: 'propose'; team: number[] }
  | { type: 'vote'; approve: boolean }
  | { type: 'quest'; success: boolean }
  | { type: 'lady'; target: number }
  | { type: 'assassinate'; target: number };

/** What a role learns at the start. 'evil': a known evil player. 'merlin-or-morgana': Percival's two candidates. */
export type Mark = 'evil' | 'merlin' | 'merlin-or-morgana';

export interface View {
  names: string[];
  me: number;
  myRole: Role | null;
  /** Seats this player knows something about from the start, and what. */
  known: { seat: number; mark: Mark }[];
  /** The roles in this game (public: everyone knows the setup, not who holds what). */
  cast: Role[];
  teamSizes: number[];
  failsNeeded: number[];
  phase: Phase;
  seen: boolean[];
  leader: number;
  quest: number;
  attempt: number;
  team: number[];
  /** Who has voted (not how) while the vote is open. */
  voted: boolean[];
  myVote: boolean | null;
  /** Who of the team has played a card (never what). */
  played: boolean[];
  myCard: boolean | null;
  shownCards: boolean[] | null;
  quests: (QuestResult | null)[];
  history: Proposal[];
  lady: { holder: number; held: number[]; checks: { by: number; target: number }[] } | null;
  /** Lady of the Lake results this player learned. */
  myChecks: { target: number; evil: boolean }[];
  /** Assassination: the evil players reveal themselves and the Assassin. */
  evilSeats: number[] | null;
  assassin: number | null;
  assassinTarget: number | null;
  winner: Side | null;
  reason: WinReason | null;
  /** Every role, once the game is over. */
  roles: Role[] | null;
}

export const isEvil = (s: State, seat: number) => sideOf(s.roles[seat]) === 'evil';
const seats = (n: number) => Array.from({ length: n }, (_, i) => i);
const successes = (s: State) => s.quests.filter((q) => q?.success).length;
const failures = (s: State) => s.quests.filter((q) => q && !q.success).length;

/** What `seat`'s role sees at the start. */
export function knowledge(roles: Role[], seat: number): { seat: number; mark: Mark }[] {
  const me = roles[seat];
  if (!me) return [];
  const others = seats(roles.length).filter((i) => i !== seat);
  if (me === 'merlin') return others.filter((i) => sideOf(roles[i]) === 'evil' && roles[i] !== 'mordred').map((i) => ({ seat: i, mark: 'evil' as const }));
  if (me === 'percival') {
    const both = roles.includes('morgana');
    return others.filter((i) => roles[i] === 'merlin' || roles[i] === 'morgana').map((i) => ({ seat: i, mark: both ? ('merlin-or-morgana' as const) : ('merlin' as const) }));
  }
  if (sideOf(me) === 'evil' && me !== 'oberon') return others.filter((i) => sideOf(roles[i]) === 'evil' && roles[i] !== 'oberon').map((i) => ({ seat: i, mark: 'evil' as const }));
  return [];
}

const next = (s: State, seat: number) => (seat + 1) % s.names.length;
const teamSize = (s: State) => TEAM_SIZES[s.names.length][s.quest];

function finish(s: State, winner: Side, reason: WinReason): State {
  return { ...s, phase: 'done', winner, reason };
}

function newRound(s: State, leader: number, attempt: number): State {
  return { ...s, phase: 'propose', leader, attempt, team: [], votes: s.votes.map(() => null), cards: s.cards.map(() => null), shownCards: null };
}

const isSeatList = (team: unknown, n: number): team is number[] => Array.isArray(team) && team.every((x) => Number.isInteger(x) && x >= 0 && x < n);

const engine: GameEngine<State, Action, View, Options> = {
  id: 'avalon',
  minPlayers: 5,
  maxPlayers: 10,
  // Private 1-to-1 whispers would change a game of hidden loyalties: a new room starts with them off (the host can switch them on).
  privateMessages: false,
  options: {
    defaults: { percival: true, morgana: true, mordred: false, oberon: false, lady: false },
    sanitize: (raw, prev) => {
      const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
      const out = { ...prev };
      for (const k of OPTION_KEYS) if (typeof r[k] === 'boolean') out[k] = r[k] as boolean;
      return out;
    },
  },

  setup(players, options, ctx) {
    const n = players.length;
    const roles = shuffle(ctx.random, rolesFor(n, options));
    const leader = randomInt(ctx.random, n);
    return {
      names: players.map((p) => p.name),
      roles,
      phase: 'night',
      seen: players.map(() => false),
      leader,
      quest: 0,
      attempt: 1,
      team: [],
      votes: players.map(() => null),
      cards: players.map(() => null),
      shownCards: null,
      quests: [null, null, null, null, null],
      history: [],
      // The Lady starts with the player on the first leader's right.
      lady: options.lady ? { holder: (leader + n - 1) % n, held: [(leader + n - 1) % n], checks: [] } : null,
      assassinTarget: null,
      winner: null,
      reason: null,
    };
  },

  pending(s) {
    switch (s.phase) {
      case 'night':
        return seats(s.names.length).filter((i) => !s.seen[i]);
      case 'propose':
        return [s.leader];
      case 'vote':
        return seats(s.names.length).filter((i) => s.votes[i] === null);
      case 'quest':
        return s.team.filter((i) => s.cards[i] === null);
      case 'lady':
        return s.lady ? [s.lady.holder] : [];
      case 'assassin':
        return [s.roles.indexOf('assassin')];
      default:
        return [];
    }
  },

  act(s, seat, action, ctx) {
    const a = action as Partial<Action> & Record<string, unknown>;
    if (!a || typeof a !== 'object' || typeof a.type !== 'string') return err('bad-action');
    if (!engine.pending(s).includes(seat)) return err('not-now');
    const n = s.names.length;
    switch (s.phase) {
      case 'night': {
        if (a.type !== 'seen') return err('bad-action');
        const seen = s.seen.map((v, i) => v || i === seat);
        return ok(seen.every(Boolean) ? { ...s, seen, phase: 'propose' } : { ...s, seen });
      }
      case 'propose': {
        if (a.type !== 'propose') return err('bad-action');
        if (!isSeatList(a.team, n)) return err('bad-action');
        if (new Set(a.team).size !== a.team.length) return err('bad-team');
        if (a.team.length !== teamSize(s)) return err('team-size', { size: teamSize(s) });
        return ok({ ...s, phase: 'vote', team: [...a.team].sort((x, y) => x - y), votes: s.votes.map(() => null) });
      }
      case 'vote': {
        if (a.type !== 'vote' || typeof a.approve !== 'boolean') return err('bad-action');
        const votes = s.votes.map((v, i) => (i === seat ? (a.approve as boolean) : v));
        if (votes.some((v) => v === null)) return ok({ ...s, votes });
        const yes = votes.filter((v) => v).length;
        const proposal: Proposal = { quest: s.quest, attempt: s.attempt, leader: s.leader, team: s.team, votes: votes as boolean[], approved: yes * 2 > n };
        return ok({ ...s, votes, phase: 'voteReveal', history: [...s.history, proposal] });
      }
      case 'quest': {
        if (a.type !== 'quest' || typeof a.success !== 'boolean') return err('bad-action');
        if (!a.success && !isEvil(s, seat)) return err('good-must-succeed');
        const cards = s.cards.map((c, i) => (i === seat ? (a.success as boolean) : c));
        if (s.team.some((i) => cards[i] === null)) return ok({ ...s, cards });
        const played = s.team.map((i) => cards[i] as boolean);
        const fails = played.filter((c) => !c).length;
        const needed = failsNeeded(n, s.quest);
        const result: QuestResult = { team: s.team, fails, needed, success: fails < needed };
        return ok({
          ...s,
          // The cards leave the players' hands shuffled: nobody can tell who played which.
          cards: s.cards.map(() => null),
          shownCards: shuffle(ctx.random, played),
          quests: s.quests.map((q, i) => (i === s.quest ? result : q)),
          phase: 'questReveal',
        });
      }
      case 'lady': {
        if (a.type !== 'lady' || !Number.isInteger(a.target)) return err('bad-action');
        const target = a.target as number;
        if (target < 0 || target >= n || target === seat) return err('bad-target');
        if (s.lady!.held.includes(target)) return err('lady-held');
        const lady = { holder: target, held: [...s.lady!.held, target], checks: [...s.lady!.checks, { by: seat, target, evil: isEvil(s, target) }] };
        return ok(newRound({ ...s, lady, quest: s.quest + 1 }, next(s, s.leader), 1));
      }
      case 'assassin': {
        if (a.type !== 'assassinate' || !Number.isInteger(a.target)) return err('bad-action');
        const target = a.target as number;
        if (target < 0 || target >= n) return err('bad-target');
        if (isEvil(s, target)) return err('target-evil');
        return ok(finish({ ...s, assassinTarget: target }, s.roles[target] === 'merlin' ? 'evil' : 'good', s.roles[target] === 'merlin' ? 'merlin-found' : 'merlin-safe'));
      }
      default:
        return err('not-now');
    }
  },

  autoStep: {
    // A moment to read the votes, and the quest cards, before the game moves on.
    delay: (s) => (s.phase === 'voteReveal' ? 2000 : s.phase === 'questReveal' ? 2000 : null),
    run(s) {
      if (s.phase === 'voteReveal') {
        const last = s.history[s.history.length - 1];
        // The votes live on in the history; the open ballot is cleared.
        const cleared = { ...s, votes: s.votes.map(() => null) };
        if (last.approved) return { ...cleared, phase: 'quest', cards: s.cards.map(() => null) };
        if (s.attempt >= MAX_ATTEMPTS) return finish(cleared, 'evil', 'rejected');
        return newRound(s, next(s, s.leader), s.attempt + 1);
      }
      if (s.phase === 'questReveal') {
        if (failures(s) >= 3) return finish(s, 'evil', 'quests-failed');
        if (successes(s) >= 3) return { ...s, phase: 'assassin', shownCards: null };
        // The Lady of the Lake is used after quests 2, 3 and 4.
        if (s.lady && s.quest >= 1 && s.quest <= 3) return { ...s, phase: 'lady', shownCards: null };
        return newRound({ ...s, quest: s.quest + 1 }, next(s, s.leader), 1);
      }
      return s;
    },
  },

  view(s, seat) {
    const n = s.names.length;
    const mine = seat >= 0 && seat < n;
    const over = s.phase === 'done';
    const assassination = s.phase === 'assassin' || over;
    return {
      names: s.names,
      me: mine ? seat : -1,
      myRole: mine ? s.roles[seat] : null,
      known: mine ? knowledge(s.roles, seat) : [],
      cast: [...s.roles].sort((x, y) => ROLE_ORDER.indexOf(x) - ROLE_ORDER.indexOf(y)),
      teamSizes: TEAM_SIZES[n],
      failsNeeded: [0, 1, 2, 3, 4].map((q) => failsNeeded(n, q)),
      phase: s.phase,
      seen: s.seen,
      leader: s.leader,
      quest: s.quest,
      attempt: s.attempt,
      team: s.team,
      voted: s.votes.map((v) => v !== null),
      myVote: mine ? s.votes[seat] : null,
      played: s.cards.map((c) => c !== null),
      myCard: mine ? s.cards[seat] : null,
      shownCards: s.shownCards,
      quests: s.quests,
      history: s.history,
      lady: s.lady && { holder: s.lady.holder, held: s.lady.held, checks: s.lady.checks.map((c) => ({ by: c.by, target: c.target })) },
      myChecks: mine && s.lady ? s.lady.checks.filter((c) => c.by === seat).map((c) => ({ target: c.target, evil: c.evil })) : [],
      evilSeats: assassination ? seats(n).filter((i) => isEvil(s, i)) : null,
      assassin: assassination ? s.roles.indexOf('assassin') : null,
      assassinTarget: s.assassinTarget,
      winner: s.winner,
      reason: s.reason,
      roles: over ? s.roles : null,
    };
  },

  bot: (s, seat, ctx) => botMove(s, seat, ctx),

  legalActions(s, seat) {
    if (!engine.pending(s).includes(seat)) return [];
    const n = s.names.length;
    switch (s.phase) {
      case 'night':
        return [{ type: 'seen' }];
      case 'propose':
        return combinations(n, teamSize(s)).map((team) => ({ type: 'propose' as const, team }));
      case 'vote':
        return [
          { type: 'vote', approve: true },
          { type: 'vote', approve: false },
        ];
      case 'quest':
        return isEvil(s, seat)
          ? [
              { type: 'quest', success: true },
              { type: 'quest', success: false },
            ]
          : [{ type: 'quest', success: true }];
      case 'lady':
        return seats(n)
          .filter((i) => i !== seat && !s.lady!.held.includes(i))
          .map((target) => ({ type: 'lady' as const, target }));
      case 'assassin':
        return seats(n)
          .filter((i) => !isEvil(s, i))
          .map((target) => ({ type: 'assassinate' as const, target }));
      default:
        return [];
    }
  },

  result(s): GameResult | null {
    if (s.phase !== 'done' || !s.winner) return null;
    const order = seats(s.names.length).sort((a, b) => Number(sideOf(s.roles[b]) === s.winner) - Number(sideOf(s.roles[a]) === s.winner) || a - b);
    const named = s.assassinTarget !== null ? s.names[s.assassinTarget] : '';
    return {
      standings: order.map((seat) => ({ seat, rank: sideOf(s.roles[seat]) === s.winner ? 1 : 2, note: s.roles[seat] })),
      // One side wins together: the results read "Good wins!" with the side's members, and how it was won.
      outcome: { kind: 'team', title: `av.win.${s.winner}`, detail: s.reason ? `av.why.${s.reason}` : undefined, params: { name: named } },
    };
  },

  check(s) {
    const n = s.names.length;
    const expectedEvil = EVIL_COUNT[n];
    if (expectedEvil === undefined) return `no setup for ${n} players`;
    if (s.roles.length !== n) return 'one role per seat';
    if (s.roles.filter((r) => sideOf(r) === 'evil').length !== expectedEvil) return `there should be ${expectedEvil} evil players`;
    for (const r of ['merlin', 'assassin'] as Role[]) if (s.roles.filter((x) => x === r).length !== 1) return `exactly one ${r}`;
    for (const r of ['percival', 'morgana', 'mordred', 'oberon'] as Role[]) if (s.roles.filter((x) => x === r).length > 1) return `at most one ${r}`;
    if (s.attempt < 1 || s.attempt > MAX_ATTEMPTS) return `attempt ${s.attempt} out of range`;
    if (s.quest < 0 || s.quest > 4) return `quest ${s.quest} out of range`;
    const played = s.quests.filter(Boolean).length;
    const doneQuests = s.phase === 'questReveal' || s.phase === 'lady' || s.phase === 'assassin' || (s.phase === 'done' && s.reason !== 'rejected') ? s.quest + 1 : s.quest;
    if (played !== doneQuests) return `${played} quests recorded, expected ${doneQuests}`;
    if (s.quests.some((q, i) => (q === null) !== (i >= doneQuests))) return 'quest results out of order';
    for (const q of s.quests) if (q && (q.fails > q.team.length || q.success !== q.fails < q.needed)) return 'quest result does not add up';
    if (s.phase !== 'done' && (successes(s) >= 3 && s.phase !== 'assassin' && s.phase !== 'questReveal')) return 'three successes must lead to the assassination';
    if (s.phase !== 'done' && failures(s) >= 3 && s.phase !== 'questReveal') return 'three failures must end the game';
    if (['vote', 'voteReveal', 'quest'].includes(s.phase) && s.team.length !== TEAM_SIZES[n][s.quest]) return 'team has the wrong size';
    if (s.phase === 'propose' && s.team.length) return 'no team while proposing';
    if (s.phase !== 'vote' && s.phase !== 'voteReveal' && s.votes.some((v) => v !== null)) return 'votes left over outside a vote';
    if (s.cards.some((c, i) => c !== null && !s.team.includes(i))) return 'a card from outside the team';
    if (s.phase !== 'quest' && s.cards.some((c) => c !== null)) return 'cards left over outside a quest';
    if (s.cards.some((c, i) => c === false && !isEvil(s, i))) return 'a good player played fail';
    const thisQuest = s.history.filter((h) => h.quest === s.quest).length;
    if (thisQuest !== (['night', 'propose', 'vote'].includes(s.phase) ? s.attempt - 1 : s.attempt)) return 'history out of step with the attempt';
    if (s.history.some((h, i) => h.quest === s.quest && h.attempt !== i - s.history.findIndex((x) => x.quest === s.quest) + 1)) return 'attempts out of order';
    if (s.history.some((h) => h.votes.length !== n)) return 'a vote is missing';
    if (s.history.some((h) => h.approved !== h.votes.filter(Boolean).length * 2 > n)) return 'a vote was counted wrong';
    if (s.lady && new Set(s.lady.held).size !== s.lady.held.length) return 'the lady visited someone twice';
    if (s.phase === 'done') {
      if (!s.winner || !s.reason) return 'a finished game needs a winner';
      if (s.reason === 'quests-failed' && failures(s) < 3) return 'evil won on quests without three fails';
      if ((s.reason === 'merlin-found' || s.reason === 'merlin-safe') && successes(s) < 3) return 'assassination before three successes';
      if (s.reason === 'rejected' && s.history.filter((h) => h.quest === s.quest && !h.approved).length !== MAX_ATTEMPTS) return 'rejected win without five rejections';
    } else if (s.winner) return 'a winner in a running game';
    return null;
  },
};

export const ROLE_ORDER: Role[] = ['merlin', 'percival', 'servant', 'assassin', 'morgana', 'mordred', 'oberon', 'minion'];

/** Every team of `k` seats out of `n`, in order. */
export function combinations(n: number, k: number): number[][] {
  const out: number[][] = [];
  const walk = (from: number, acc: number[]) => {
    if (acc.length === k) return void out.push(acc);
    for (let i = from; i < n; i++) walk(i + 1, [...acc, i]);
  };
  walk(0, []);
  return out;
}

/* ================================================================ computer player */

/**
 * A plain but sensible player. It uses only what its own seat may know (its
 * role, its start knowledge, its Lady checks and the public record), never
 * another seat's secret.
 */
function botMove(s: State, seat: number, ctx: Ctx): Action {
  const n = s.names.length;
  const evil = isEvil(s, seat);
  const known = knowledge(s.roles, seat);
  const knownEvil = new Set(known.filter((k) => k.mark === 'evil').map((k) => k.seat));
  const ladyEvil = new Set((s.lady?.checks ?? []).filter((c) => c.by === seat && c.evil).map((c) => c.target));
  const ladyGood = new Set((s.lady?.checks ?? []).filter((c) => c.by === seat && !c.evil).map((c) => c.target));
  const doubt = evil ? seats(n).map(() => 0) : suspicion(s, seat, ladyGood);
  const looksEvil = (i: number) => !evil && (knownEvil.has(i) || ladyEvil.has(i) || doubt[i] >= 1);
  const trust = (i: number) => (i === seat ? 100 : ladyGood.has(i) ? 50 : looksEvil(i) ? -100 : -doubt[i] * 10 + ctx.random());

  switch (s.phase) {
    case 'night':
      return { type: 'seen' };
    case 'propose': {
      const size = teamSize(s);
      let order = seats(n).sort((a, b) => trust(b) - trust(a));
      // Evil leaders take themselves and fill with players good will not object to.
      if (evil) order = [seat, ...shuffle(ctx.random, seats(n).filter((i) => i !== seat && !knownEvil.has(i))), ...seats(n).filter((i) => knownEvil.has(i))];
      return { type: 'propose', team: order.slice(0, size).sort((a, b) => a - b) };
    }
    case 'vote': {
      // Rejecting the fifth proposal loses the game for good.
      if (s.attempt >= MAX_ATTEMPTS) return { type: 'vote', approve: !evil || s.team.some((i) => i === seat || knownEvil.has(i)) };
      if (evil) {
        const anyEvil = s.team.some((i) => knownEvil.has(i) || i === seat);
        return { type: 'vote', approve: anyEvil || ctx.random() < 0.3 };
      }
      if (s.team.some(looksEvil)) return { type: 'vote', approve: false };
      // Nothing is known yet on the first proposal: give it a chance.
      if (s.quest === 0 && s.attempt === 1) return { type: 'vote', approve: true };
      // Approve a team about as clean as the cleanest one this player could pick.
      const others = s.team.filter((i) => i !== seat);
      const cost = others.reduce((sum, i) => sum + doubt[i], 0);
      const best = seats(n)
        .filter((i) => i !== seat)
        .map((i) => doubt[i])
        .sort((a, b) => a - b)
        .slice(0, s.team.length - 1)
        .reduce((a, b) => a + b, 0);
      return { type: 'vote', approve: cost <= best + (s.team.includes(seat) ? 0.35 : 0.15) };
    }
    case 'quest': {
      if (!evil) return { type: 'quest', success: true };
      // Two evil on one team: only one of them needs to fail (unless two fails are needed).
      const mates = s.team.filter((i) => i !== seat && knownEvil.has(i));
      const needed = failsNeeded(n, s.quest);
      if (needed === 1 && mates.length && mates.some((m) => m < seat)) return { type: 'quest', success: true };
      // A lone fail cannot sink a two-fail quest: stay hidden.
      if (needed === 2 && !mates.length) return { type: 'quest', success: true };
      return { type: 'quest', success: s.quest === 0 && ctx.random() < 0.4 };
    }
    case 'lady': {
      const options = seats(n).filter((i) => i !== seat && !s.lady!.held.includes(i));
      const unknown = options.filter((i) => !knownEvil.has(i));
      return { type: 'lady', target: pick(ctx.random, unknown.length ? unknown : options) };
    }
    case 'assassin': {
      const good = seats(n).filter((i) => !isEvil(s, i));
      // Merlin tends to avoid teams with evil on them and to reject them: score each good player by that.
      const score = (i: number) =>
        s.history.reduce((sum, h) => {
          const dirty = h.team.some((x) => isEvil(s, x));
          return sum + (dirty && !h.votes[i] ? 1 : 0) + (dirty && h.team.includes(i) ? -1 : 0);
        }, 0) + ctx.random();
      return { type: 'assassinate', target: good.sort((a, b) => score(b) - score(a))[0] };
    }
    default:
      return { type: 'seen' };
  }
}

/**
 * How evil each other seat looks to a good player, from the public record only:
 * the fails of the quests they were on (shared among the members not known to
 * be good), clean quests they were on, and votes for teams that then failed.
 * A seat at 1 or more is certainly evil.
 */
function suspicion(s: State, seat: number, cleared: Set<number>): number[] {
  const n = s.names.length;
  const good = new Set([seat, ...cleared]);
  const out = seats(n).map(() => 0);
  for (const q of s.quests) {
    if (!q) continue;
    const unknown = q.team.filter((i) => !good.has(i));
    if (q.fails > 0 && unknown.length) for (const i of unknown) out[i] += unknown.length <= q.fails ? 1 : q.fails / unknown.length;
    if (q.fails === 0) for (const i of unknown) out[i] -= 0.1;
  }
  for (const h of s.history) {
    if (!h.approved) continue;
    const q = s.quests[h.quest];
    if (!q || q.fails === 0 || h.team.join() !== q.team.join()) continue;
    for (let i = 0; i < n; i++) if (!good.has(i) && h.votes[i] && !h.team.includes(i)) out[i] += 0.15;
  }
  for (const i of good) out[i] = Math.min(out[i], 0);
  return out;
}

export default engine;
