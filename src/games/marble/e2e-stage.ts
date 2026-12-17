/**
 * A staged World Trader state for the browser checks of the money screens (e2e.mjs, run in Node, handed to the
 * preview sandbox as a live scene: src/ui/Preview.tsx). Dana (seat 0) owns Ulsan (bare), Osaka (2 houses),
 * Pennsylvania (mortgaged) and Dubai (bare); Jun owns San Francisco with 2 houses. The board is staged through the
 * bank, so the money still adds up. `debt` puts Dana in the debt phase owing Jun the toll (440) with 120 in hand;
 * otherwise it is her turn to tidy up (phase done) with 620.
 */
import { seeded } from '../../core/random.ts';
import engine, { type State } from './engine.ts';
import { BOARD, cityAt } from './engine/board.ts';

export const NAMES = ['Dana', 'Mina', 'Jun', 'Sora'];
export const [USN, KIX, PHL, DXB, SFO] = ['USN', 'KIX', 'PHL', 'DXB', 'SFO'].map(cityAt);
export const TOLL = 440;

function own(s: State, seat: number, city: number, level = 0, mortgaged = false): void {
  const cost = BOARD[city].price! + level * BOARD[city].house! - (mortgaged ? BOARD[city].price! / 2 : 0);
  s.lands[city] = { owner: seat, level, mortgaged };
  s.cash[seat] -= cost;
  s.bankNet -= cost;
}
function setCash(s: State, seat: number, amount: number): void {
  s.bankNet += amount - s.cash[seat];
  s.cash[seat] = amount;
}

export function stage(debt: boolean): State {
  const s: State = engine.setup(
    NAMES.map((name) => ({ name, isBot: false })),
    engine.options.defaults,
    { random: seeded('stage'), now: 0 },
  );
  own(s, 0, USN);
  own(s, 0, KIX, 2);
  own(s, 0, PHL, 0, true);
  own(s, 0, DXB);
  own(s, 2, SFO, 2);
  setCash(s, 1, 910);
  setCash(s, 2, 1180);
  setCash(s, 3, 640);
  s.round = 7;
  s.pos = [SFO, cityAt('OPO'), cityAt('IST'), cityAt('MUC')];
  s.current = 0;
  if (debt) {
    setCash(s, 0, 120);
    s.phase = 'debt';
    s.debts = [{ from: 0, to: 2, amount: TOLL, why: 'toll', space: SFO }];
  } else {
    setCash(s, 0, 620);
    s.phase = 'done';
  }
  return s;
}
