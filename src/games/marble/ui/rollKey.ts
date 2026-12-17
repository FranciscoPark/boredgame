import type { View } from '../engine.ts';

/**
 * Should Space roll the dice now (ui/hotkey.ts runs the key itself)? Only when the roll is the one thing in
 * front of you: your own turn, the roll phase, and not the world tour (there you fly, not roll). That covers
 * the second roll after doubles and the roll on the island, where the same button rolls. Every other decision
 * (buy or pass, build, a debt, an offer, a takeover card, a golden key choice) has another phase, so a key
 * held down can never buy, pay or accept. `covered` is true while something else on your screen wants an
 * answer first: the trade form, or the takeover proposal card.
 */
export function canRollByKey(v: Pick<View, 'phase' | 'tour' | 'trade'>, me: number, mine: boolean, covered: boolean): boolean {
  return mine && me >= 0 && v.phase === 'roll' && !v.tour[me] && !v.trade && !covered;
}
