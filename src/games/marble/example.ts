/**
 * World trader: the rulebook's worked example, used by the rulebook, its screenshots (scenes.ts) and the engine
 * test that replays it. DOM-free.
 */
import { BOARD, GROUPS, TOLL_MULT, bankLandValue, baseToll, cityAt, mortgageValue } from './engine/board.ts';

/**
 * The worked example, figured from the price list: Mina rolls doubles onto Oslo, where Jun has two houses and
 * the whole colour group, and mortgages Hanoi, then Lima, to pay. Her cash is the round figure just short of
 * the toll even after the first loan, so the first mortgage is not enough and the second is.
 * __tests__/engine.test.ts replays exactly this; scenes.ts photographs it.
 */
export const example = (() => {
  const oslo = cityAt('OSL');
  const [hanoi, lima] = [cityAt('HAN'), cityAt('LIM')];
  const level = 2;
  const single = baseToll(oslo, level);
  const toll = single * 2;
  const [loanHanoi, loanLima] = [mortgageValue(hanoi), mortgageValue(lima)];
  const cash = Math.floor((toll - loanHanoi - 1) / 10) * 10;
  const dice = [4, 4] as const;
  return {
    from: oslo - dice[0] - dice[1],
    dice,
    oslo,
    group: GROUPS[BOARD[oslo].group!].filter((c) => c !== oslo),
    hanoi,
    lima,
    level,
    price: BOARD[oslo].price!,
    mult: TOLL_MULT[level],
    single,
    toll,
    loanHanoi,
    loanLima,
    cash,
    afterHanoi: cash + loanHanoi,
    afterLima: cash + loanHanoi + loanLima,
    left: cash + loanHanoi + loanLima - toll,
    /** All she could raise: both cities sold to the bank (three quarters of their price). */
    raiseAll: cash + bankLandValue(hanoi) + bankLandValue(lima),
  };
})();
