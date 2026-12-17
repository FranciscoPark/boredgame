/**
 * The rulebook's screenshots (see src/core/scene.ts). The board is staged through the bank (cities bought, buildings
 * paid for, cash set), so the money still adds up, and the moves themselves are real engine moves with chosen dice.
 * The toll scenes follow the rulebook's worked example (`example` in rulebook.tsx, figured from the price list): Mina
 * rolls doubles onto Oslo, where Jun has 2 houses and holds the whole colour group (Oslo, Dublin, Vienna).
 * Spaces are named by city code or kind, so a new board layout moves the scenes with it.
 */
import type { Ctx } from '../../core/engine.ts';
import { type Scene, type SceneBuild, act, setupGame } from '../../core/scene.ts';
import { BOARD, FUND, ISLAND, KEY_SPACES, TOUR, cityAt } from './engine/board.ts';
import { example } from './example.ts';
import { type State, takeoverMin } from './engine.ts';

const [DANA, MINA, JUN, SORA] = [0, 1, 2, 3];
const [HAN, LIM, NBO, OPO, KRK, OSL, DUB, VIE, YUL, MUC, ZRH, SHA, IST] = ['HAN', 'LIM', 'NBO', 'OPO', 'KRK', 'OSL', 'DUB', 'VIE', 'YUL', 'MUC', 'ZRH', 'SHA', 'IST'].map(cityAt);
/** The first golden key past the island (Dana reaches it with 1 and 2). */
const KEY = KEY_SPACES.find((k) => k > ISLAND)!;
/** Golden key 27: the street magician. */
const MAGICIAN = 27;

/** Stage the board: `seat` has bought `city` and built `level` steps on it, paid to the bank. */
function own(s: State, seat: number, city: number, level = 0, mortgaged = false): State {
  const cost = BOARD[city].price! + level * BOARD[city].house! - (mortgaged ? BOARD[city].price! / 2 : 0);
  const lands = s.lands.map((l, i) => (i === city ? { owner: seat, level, mortgaged } : l));
  return { ...s, lands, cash: s.cash.map((c, i) => (i === seat ? c - cost : c)), bankNet: s.bankNet - cost };
}
/** Stage cash: the bank evens it out. */
function cash(s: State, seat: number, amount: number): State {
  const d = amount - s.cash[seat];
  return { ...s, cash: s.cash.map((c, i) => (i === seat ? amount : c)), bankNet: s.bankNet + d };
}
/** Whose turn, and where everyone stands. */
const at = (s: State, current: number, pos: number[], round = 4): State => ({ ...s, current, pos, round, phase: 'roll' });
/** A roll with chosen dice: the engine's own move, with dice that come up `x` and `y`. */
function roll(b: SceneBuild, s: State, seat: number, x: number, y: number): State {
  const queue = [(x - 1 + 0.5) / 6, (y - 1 + 0.5) / 6];
  const ctx: Ctx = { random: () => queue.shift() ?? b.ctx.random(), now: 0 };
  const out = b.engine.act(s, seat, { type: 'roll' }, ctx);
  if (!out.ok) throw new Error(`scene roll refused: ${out.error}`);
  return out.state as State;
}

/** Four players a few rounds in: Jun holds the whole Oslo, Dublin, Vienna group with 2 houses on Oslo; Mina owns Hanoi and Lima. */
function table(b: SceneBuild, minaCash: number): State {
  let s = setupGame<State>(b);
  s = own(own(own(s, JUN, OSL, 2), JUN, DUB), JUN, VIE);
  s = own(own(s, MINA, HAN), MINA, LIM);
  s = own(own(own(s, DANA, OPO, 1), DANA, KRK), DANA, YUL);
  s = own(own(s, SORA, MUC), SORA, NBO);
  s = cash(cash(cash(cash(s, DANA, 820), MINA, minaCash), JUN, 1040), SORA, 690);
  // Mina stands one roll of the example's doubles short of Oslo; Sora two short of Hong Kong.
  return at(s, MINA, [OPO, example.from, FUND, IST]);
}

/** The board and the box with what to do now (the player list and log below them are left out). */
const BOARD_AND_BOX = ['[data-testid="mb-board"]', '[data-testid="mb-panel"]'];

export const scenes: Scene<State>[] = [
  {
    // An unowned city: buy it at its price, or let it go.
    id: 'buy',
    players: 4,
    me: SORA,
    build: (b) => {
      // Sora rolls 1 and 2 from Istanbul onto Hong Kong, still the bank's.
      const s = table(b, 900);
      return roll(b, at(s, SORA, s.pos), SORA, 1, 2);
    },
    clip: BOARD_AND_BOX,
  },
  {
    // Someone else's city: the toll is paid, doubled for the whole colour group, and the doubles roll again.
    id: 'toll',
    players: 4,
    me: MINA,
    build: (b) => roll(b, table(b, 900), MINA, ...example.dice),
    clip: BOARD_AND_BOX,
  },
  {
    // Your own city again, on a later turn: build, one step at a time.
    id: 'build',
    players: 4,
    me: DANA,
    build: (b) => {
      const s = table(b, 900);
      return roll(b, at(s, DANA, [OPO - 6, example.from, FUND, IST]), DANA, 2, 4);
    },
    clip: BOARD_AND_BOX,
  },
  {
    // A golden key: the street magician card asks for a choice (take 50, or roll one die for 200 or a 100 fine).
    id: 'key',
    players: 4,
    me: DANA,
    build: (b) => {
      const s = table(b, 900);
      // The deck order is the game's secret: put that card on top, then Dana rolls 1 and 2 onto the key space.
      const deck = [MAGICIAN, ...s.deck.filter((c) => c !== MAGICIAN)];
      return roll(b, { ...at(s, DANA, [KEY - 3, example.from, FUND, IST]), deck }, DANA, 1, 2);
    },
    clip: BOARD_AND_BOX,
  },
  {
    // Not enough cash for the toll (the example's cash against its toll): mortgage a city from its card, then pay.
    id: 'debt',
    players: 4,
    me: MINA,
    build: (b) => roll(b, table(b, example.cash), MINA, ...example.dice),
    clicks: [`[data-testid="mb-cell-${HAN}"]`],
    clip: ['[data-testid="mb-board"]', '[data-testid="mb-card"]'],
  },
  {
    // A trade offer: Dana offers Krakow and 100 for Lima; Mina answers.
    id: 'trade',
    players: 4,
    me: MINA,
    build: (b) => {
      const s = table(b, 900);
      return act(b, at(s, DANA, s.pos), DANA, { type: 'offer', to: MINA, give: [KRK], get: [LIM], cash: 100 });
    },
    clip: BOARD_AND_BOX,
  },
  {
    // A takeover proposal: Mina rolls 1 and 2 onto Dana's Porto (a house on it), pays the toll, and the card offers to buy it
    // at its value or more.
    id: 'takeover',
    players: 4,
    me: MINA,
    build: (b) => {
      const s = table(b, 900);
      return roll(b, at(s, MINA, [OPO, OPO - 3, FUND, IST]), MINA, 1, 2);
    },
    clip: '[data-testid="mb-panel"]',
  },
  {
    // Dana answers Mina's takeover proposal (made at the lowest price, the city's value) and opens "name a higher price".
    id: 'counter',
    players: 4,
    me: DANA,
    build: (b) => {
      const s = table(b, 900);
      const landed = roll(b, at(s, MINA, [OPO, OPO - 3, FUND, IST]), MINA, 1, 2);
      return act(b, landed, MINA, { type: 'takeover', cash: takeoverMin(landed, OPO) });
    },
    clicks: ['[data-testid="mb-counter"]'],
    clip: '[data-testid="mb-panel"]',
  },
  {
    // Stranded on the desert island: pay the fine and roll, or roll for doubles.
    id: 'island',
    players: 4,
    me: JUN,
    build: (b) => {
      const s = table(b, 900);
      return { ...at(s, JUN, [OPO, example.from, ISLAND, IST]), island: [-1, -1, 1, -1] };
    },
    clip: BOARD_AND_BOX,
  },
  {
    // The world tour: next turn, pick any space to fly to.
    id: 'tour',
    players: 4,
    me: SORA,
    build: (b) => {
      const s = table(b, 900);
      return { ...at(s, SORA, [OPO, example.from, FUND, TOUR]), tour: [false, false, false, true] };
    },
    clicks: [`[data-testid="mb-cell-${SHA}"]`],
    clip: BOARD_AND_BOX,
  },
  {
    // Even selling everything cannot cover it: bankrupt.
    id: 'bankrupt',
    players: 4,
    me: SORA,
    build: (b) => {
      let s = table(b, 900);
      // Zurich with a hotel (Sora's mortgaged Munich keeps Jun off the whole group). Sora has 40 in cash and only mortgaged cities left.
      s = own(own(s, JUN, ZRH, 4), JUN, SHA);
      s = { ...s, lands: s.lands.map((l, i) => (i === MUC || i === NBO ? { owner: SORA, level: 0, mortgaged: true } : l)) };
      s = cash(cash(s, SORA, 40), JUN, 1040);
      return roll(b, at(s, SORA, [OPO, example.from, FUND, ZRH - 4]), SORA, 1, 3);
    },
    clip: BOARD_AND_BOX,
  },
];
