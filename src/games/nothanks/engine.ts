/**
 * No Thanks! (Thorsten Gimmler), the rules as pure functions.
 *
 * Cards 3 to 35 are shuffled and 9 are put away unseen, so 24 come into play.
 * Each player starts with chips by table size (3 to 5 players: 11, 6: 9,
 * 7: 7); a player's chip count is hidden from the others (a host option can
 * open it). The top card is turned up. The player on turn either pays one chip
 * onto it ("No thanks!") and the turn passes on, or takes the card with every
 * chip on it; then the next card is turned up and the same player decides
 * again. A player with no chips must take. When the last card is taken the
 * game ends. Scores follow the Korean edition (마이너스 경매): every card is
 * minus its number, a run of consecutive numbers counts only the card closest
 * to zero (its smallest number), each chip in hand is plus one, and the
 * highest total wins (equal totals share the place). This ranks players exactly
 * as the original "card points minus chips, lowest wins" does.
 */
import { type GameEngine, type GameResult, err, ok, rankByScore } from '../../core/engine.ts';
import { randomInt, shuffle } from '../../core/random.ts';

export interface Options {
  /** Everyone sees everyone's chip count (a teaching variant). Standard: hidden. */
  openChips: boolean;
}

export const LOW = 3;
export const HIGH = 35;
export const REMOVED = 9;
const ALL = Array.from({ length: HIGH - LOW + 1 }, (_, i) => LOW + i);

/** Starting chips per player by table size (the published table). */
export const startChips = (players: number) => (players <= 5 ? 11 : players === 6 ? 9 : 7);

export type Move = { seat: number; kind: 'pass' | 'take'; card: number; pot: number };

export interface State {
  names: string[];
  /** The draw pile, top first. Secret order. */
  deck: number[];
  /** The 9 cards out of play, secret until the game ends. */
  removed: number[];
  /** The face-up card on offer, null between a take and the next flip. */
  card: number | null;
  /** Chips lying on the card on offer. */
  pot: number;
  /** Chips in each hand (secret unless openChips or the game is over). */
  chips: number[];
  /** Cards each player took, ascending. Public. */
  cards: number[][];
  turn: number;
  /** play: the turn seat decides; flip: a short pause before the next card turns up; done: over. */
  phase: 'play' | 'flip' | 'done';
  openChips: boolean;
  start: number;
  /** The last decision, for everyone to read. */
  last: Move | null;
  /** How many times the card on offer has gone round the table (passes on it). */
  passes: number;
}

export type Action = { type: 'pass' } | { type: 'take' };

export interface View {
  names: string[];
  card: number | null;
  pot: number;
  deckLeft: number;
  cards: number[][];
  /** Your own chips; null for a spectator. */
  myChips: number | null;
  /** Everyone's chips, only when open or over. */
  chips: number[] | null;
  turn: number;
  phase: State['phase'];
  openChips: boolean;
  start: number;
  last: Move | null;
  passes: number;
  /** The put-away cards, only once the game is over. */
  removed: number[] | null;
  /** Final totals, only once the game is over. */
  scores: number[] | null;
}

/** The runs in a sorted list of cards: [[27,28,29],[33]]. */
export function runs(cards: number[]): number[][] {
  const sorted = [...cards].sort((a, b) => a - b);
  const out: number[][] = [];
  for (const c of sorted) {
    const run = out.at(-1);
    if (run && run.at(-1) === c - 1) run.push(c);
    else out.push([c]);
  }
  return out;
}

/** What the cards cost, as a positive number: the smallest card of each run, added up. Scores count it as minus. */
export const cardPoints = (cards: number[]) => runs(cards).reduce((sum, r) => sum + r[0], 0);

/**
 * The total: chips (plus one each) minus card points, so usually below zero. Highest wins.
 * Saved rooms keep no totals, only cards and chips, so a room saved under the old sign
 * (cards minus chips, lowest wins) computes the new totals on load with the same ranking.
 */
export const total = (cards: number[], chips: number) => chips - cardPoints(cards);

const insert = (cards: number[], c: number) => [...cards, c].sort((a, b) => a - b);

const engine: GameEngine<State, Action, View, Options> = {
  id: 'nothanks',
  minPlayers: 3,
  maxPlayers: 7,
  options: {
    defaults: { openChips: false },
    sanitize: (raw, prev) => {
      const o = (raw as Partial<Options> | null)?.openChips;
      return { openChips: typeof o === 'boolean' ? o : prev.openChips };
    },
  },

  setup(players, options, ctx) {
    const n = players.length;
    const shuffled = shuffle(ctx.random, ALL);
    const removed = shuffled.slice(0, REMOVED);
    const deck = shuffled.slice(REMOVED);
    const start = startChips(n);
    return {
      names: players.map((p) => p.name),
      deck: deck.slice(1),
      removed,
      card: deck[0],
      pot: 0,
      chips: Array(n).fill(start),
      cards: players.map(() => []),
      // The first player is chosen at random, like "the youngest starts".
      turn: randomInt(ctx.random, n),
      phase: 'play',
      openChips: options.openChips,
      start,
      last: null,
      passes: 0,
    };
  },

  pending: (s) => (s.phase === 'play' ? [s.turn] : []),

  act(s, seat, action) {
    if (s.phase !== 'play' || seat !== s.turn || s.card === null) return err('not-now');
    const a = action as Partial<Action> | null;
    if (!a || typeof a !== 'object' || (a.type !== 'pass' && a.type !== 'take')) return err('bad-action');
    if (a.type === 'pass') {
      if (s.chips[seat] <= 0) return err('no-chips');
      return ok({
        ...s,
        chips: s.chips.map((c, i) => (i === seat ? c - 1 : c)),
        pot: s.pot + 1,
        turn: (seat + 1) % s.names.length,
        last: { seat, kind: 'pass', card: s.card, pot: s.pot + 1 },
        passes: s.passes + 1,
      });
    }
    return ok({
      ...s,
      chips: s.chips.map((c, i) => (i === seat ? c + s.pot : c)),
      cards: s.cards.map((h, i) => (i === seat ? insert(h, s.card!) : h)),
      card: null,
      pot: 0,
      phase: s.deck.length ? 'flip' : 'done',
      last: { seat, kind: 'take', card: s.card, pot: s.pot },
      passes: 0,
    });
  },

  autoStep: {
    // A beat to see who took what before the next card turns up for the same player.
    delay: (s) => (s.phase === 'flip' ? 900 : null),
    run: (s) => ({ ...s, card: s.deck[0], deck: s.deck.slice(1), phase: 'play' }),
  },

  view(s, seat) {
    const over = s.phase === 'done';
    return {
      names: s.names,
      card: s.card,
      pot: s.pot,
      deckLeft: s.deck.length,
      cards: s.cards.map((h) => [...h]),
      myChips: seat >= 0 && seat < s.chips.length ? s.chips[seat] : null,
      chips: s.openChips || over ? [...s.chips] : null,
      turn: s.turn,
      phase: s.phase,
      openChips: s.openChips,
      start: s.start,
      last: s.last,
      passes: s.passes,
      removed: over ? [...s.removed].sort((a, b) => a - b) : null,
      scores: over ? s.cards.map((h, i) => total(h, s.chips[i])) : null,
    };
  },

  bot(s, seat) {
    const chips = s.chips[seat];
    const card = s.card;
    if (card === null || chips <= 0) return { type: 'take' };
    const hand = s.cards[seat];
    // What taking it adds to my total, chips gained included.
    const cost = cardPoints(insert(hand, card)) - cardPoints(hand) - s.pot;
    const joinsMine = hand.includes(card - 1) || hand.includes(card + 1);
    // Someone else could use it: do not milk a card they want for too long.
    const wantedByOthers = s.cards.some((h, i) => i !== seat && (h.includes(card - 1) || h.includes(card + 1)));
    // The fewer chips I hold, the more a pass hurts (one chip now, maybe the forced take later).
    const limit = chips <= 1 ? 22 : chips <= 3 ? 12 : chips <= 6 ? 7 : 4;
    if (joinsMine) {
      // A card that extends my run costs nothing: let it go round once to collect chips, unless a rival could grab it.
      if (wantedByOthers || s.passes >= s.names.length || chips <= 2) return { type: 'take' };
      return { type: 'pass' };
    }
    return cost <= limit ? { type: 'take' } : { type: 'pass' };
  },

  legalActions(s, seat) {
    if (s.phase !== 'play' || seat !== s.turn) return [];
    return s.chips[seat] > 0 ? [{ type: 'pass' }, { type: 'take' }] : [{ type: 'take' }];
  },

  result(s): GameResult | null {
    if (s.phase !== 'done') return null;
    // The note carries "card points/chips" (both as positive counts) so the results table can show how each total came about.
    const standings = rankByScore(s.cards.map((h, i) => total(h, s.chips[i]))).map((st) => ({ ...st, note: `${cardPoints(s.cards[st.seat])}/${s.chips[st.seat]}` }));
    return { standings, scoreLabel: 'score.nothanks' };
  },

  check(s) {
    const n = s.names.length;
    const every = [...s.deck, ...s.removed, ...s.cards.flat(), ...(s.card === null ? [] : [s.card])].sort((a, b) => a - b);
    if (every.length !== ALL.length || every.some((c, i) => c !== ALL[i])) return 'every card from 3 to 35 should be in exactly one place';
    if (s.removed.length !== REMOVED) return `${REMOVED} cards should be out of play`;
    if (s.chips.some((c) => !Number.isInteger(c) || c < 0)) return 'a chip count went negative';
    if (s.chips.reduce((a, b) => a + b, 0) + s.pot !== s.start * n) return 'chips should be conserved';
    if (s.start !== startChips(n)) return 'starting chips do not match the table size';
    if (s.turn < 0 || s.turn >= n) return 'turn points at no seat';
    if (s.phase === 'play' && s.card === null) return 'nothing on offer during play';
    if (s.phase !== 'play' && (s.card !== null || s.pot !== 0)) return 'a card or chips are on offer outside play';
    if (s.phase === 'flip' && s.deck.length === 0) return 'flip with an empty deck';
    if (s.phase === 'done' && s.deck.length !== 0) return 'game over with cards left';
    if (s.cards.some((h) => h.some((c, j) => j > 0 && h[j - 1] >= c))) return 'taken cards should stay sorted';
    if (s.pot > n * s.start) return 'pot larger than all chips';
    return null;
  },
};

export default engine;
