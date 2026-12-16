import { describe, expect, it } from 'vitest';
import { type CueInput, type CueMemory, stepCue } from '../turnCue.ts';

/** Feed views in order; the indexes of the views that fire. */
function run(views: Partial<CueInput>[], base: Partial<CueInput> = {}): number[] {
  let mem: CueMemory | null = null;
  const fired: number[] = [];
  views.forEach((v, i) => {
    const r = stepCue(mem, { phase: 'playing', me: 0, spectator: false, pending: [], botControl: false, gameNo: 1, owner: null, ...base, ...v });
    mem = r.mem;
    if (r.fire) fired.push(i);
  });
  return fired;
}

const lobby: Partial<CueInput> = { phase: 'lobby', pending: [] };

describe('your-turn cue', () => {
  it('fires when a turn comes round to the viewer, once per turn', () => {
    // lobby, my turn (game start), still mine (another update), theirs, mine again
    expect(run([lobby, { pending: [0] }, { pending: [0] }, { pending: [1] }, { pending: [0] }])).toEqual([1, 4]);
  });
  it('does not fire for the other players or a spectator', () => {
    expect(run([lobby, { pending: [0] }, { pending: [1] }, { pending: [0] }], { me: 1 })).toEqual([2]);
    expect(run([lobby, { pending: [0] }, { pending: [1] }, { pending: [0] }], { me: -1, spectator: true })).toEqual([]);
  });
  it('does not fire on the first view after a page load or reload, even on the viewer\'s turn', () => {
    expect(run([{ pending: [0] }, { pending: [0] }])).toEqual([]);
    // ...but the next turn does
    expect(run([{ pending: [0] }, { pending: [1] }, { pending: [0] }])).toEqual([2]);
  });
  it('stays quiet when the viewer\'s own turn only pauses (a double, an animation, flipping own discs)', () => {
    // pending [] while the room runs an automatic step, then the same player again
    expect(run([lobby, { pending: [0] }, { pending: [] }, { pending: [0] }, { pending: [] }, { pending: [0] }])).toEqual([1]);
  });
  it('fires once for a simultaneous step, and again for the next one', () => {
    // everyone picks; I pick; the others still pick; reveal; everyone picks again
    expect(run([lobby, { pending: [0, 1, 2] }, { pending: [1, 2] }, { pending: [1] }, { pending: [] }, { pending: [0, 1, 2] }, { pending: [0, 2] }])).toEqual([1, 5]);
  });
  it('with a turn owner: one cue per turn, not when a trade answer hands the turn back', () => {
    // my turn; I offer a trade to seat 1 (they answer); back to me; my turn ends; theirs; mine again
    expect(
      run([
        lobby,
        { pending: [0], owner: 0 },
        { pending: [1], owner: 0 },
        { pending: [0], owner: 0 },
        { pending: [1], owner: 1 },
        { pending: [0], owner: 0 },
      ]),
    ).toEqual([1, 5]);
  });
  it('with a turn owner: an offer to the viewer during someone else\'s turn is its own cue', () => {
    expect(run([lobby, { pending: [1], owner: 1 }, { pending: [0], owner: 1 }, { pending: [1], owner: 1 }, { pending: [0], owner: 0 }])).toEqual([2, 4]);
  });
  it('with a turn owner: fires when the viewer is first waited on, even if the turn passed to them a view earlier', () => {
    expect(run([lobby, { pending: [1], owner: 1 }, { pending: [], owner: 0 }, { pending: [0], owner: 0 }, { pending: [1], owner: 0 }, { pending: [0], owner: 0 }])).toEqual([3]);
  });
  it('after a reload mid-turn while an offer is out, the answer coming back does not fire', () => {
    expect(run([{ pending: [1], owner: 0 }, { pending: [0], owner: 0 }])).toEqual([]);
  });
  it('not while the computer plays the viewer\'s seat', () => {
    expect(run([lobby, { pending: [0], botControl: true }, { pending: [1] }, { pending: [0], botControl: true }])).toEqual([]);
  });
  it('a rematch starts afresh: the first turn of the new game fires', () => {
    expect(run([lobby, { pending: [0] }, { phase: 'over', pending: [] }, { pending: [0], gameNo: 2 }])).toEqual([1, 3]);
  });
});
