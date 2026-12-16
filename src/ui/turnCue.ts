/**
 * "Your turn" cue trigger, the same idea as Tilewise's turnCue.ts: pure logic, so it is
 * unit tested without a DOM. TurnCue.tsx turns a `fire` into the banner, the shake and the buzz.
 *
 * Every game says whom it waits for in one shared way (engine.pending, shown as
 * SeatView.pending), so one rule covers them all:
 *  - It fires when the game starts waiting on the viewer: their seat turns pending.
 *  - Not when that only continues the viewer's own turn: if nobody else was waited on
 *    since the viewer was last pending (a double in World Trader, Skull flipping your own
 *    discs, an animation pause between two of your own steps), it stays quiet.
 *  - A game whose turn can pass to someone else and come back mid-turn (World Trader: you
 *    offer a trade, the other player answers) names its turn owner (GameClient.turnOwner):
 *    while the viewer owns the turn it fires once, at the start of it.
 *  - Simultaneous steps (everyone picks a card) fire once when the step starts waiting on
 *    the viewer, and not again until the viewer has acted and someone else was waited on.
 *  - Never for spectators, never while the computer plays the viewer's seat, never on the
 *    first view after opening or reloading the page (that is not the start of a turn).
 */

export interface CueInput {
  phase: 'lobby' | 'playing' | 'over';
  /** The viewer's seat, -1 for a spectator. */
  me: number;
  spectator: boolean;
  /** Seats the game waits for now. */
  pending: readonly number[];
  /** The computer is playing the viewer's seat. */
  botControl: boolean;
  /** Games started in this room: a new game starts the memory afresh. */
  gameNo: number;
  /** The seat whose turn it is (GameClient.turnOwner), or null when the game does not say. */
  owner: number | null;
}

export interface CueMemory {
  gameNo: number;
  /** The viewer was pending (and playing for themselves) in the last view. */
  mine: boolean;
  /** Someone else was waited on since the viewer was last pending (or the game just started). */
  othersSince: boolean;
  /** The viewer owned the turn in the last view (turnOwner). */
  ownerMine: boolean;
  /** The viewer's turn (turnOwner) has had its cue, or began before the page was opened. */
  ownerCued: boolean;
}

/** Feed every room view in order. `mem` null: the first view after mounting, which never fires. */
export function stepCue(mem: CueMemory | null, v: CueInput): { fire: boolean; mem: CueMemory } {
  const playing = v.phase === 'playing';
  const seated = !v.spectator && v.me >= 0;
  const mine = playing && seated && !v.botControl && v.pending.includes(v.me);
  const others = playing && v.pending.some((s) => s !== v.me);
  const ownerMine = playing && seated && v.owner === v.me;
  const fresh = !mem || mem.gameNo !== v.gameNo || !playing;
  const prev: CueMemory = fresh ? { gameNo: v.gameNo, mine: false, othersSince: true, ownerMine: false, ownerCued: false } : mem!;
  // While the viewer owns the turn, the first time they are waited on in it fires (even if ownership
  // arrived a view earlier), and nothing after that until the turn passes on.
  const cuedSoFar = ownerMine && prev.ownerMine && prev.ownerCued;
  const fire = mem !== null && mine && !prev.mine && (ownerMine ? !cuedSoFar : prev.othersSince);
  return {
    fire,
    mem: {
      gameNo: v.gameNo,
      mine,
      othersSince: mine ? false : prev.othersSince || others,
      ownerMine,
      // After a page load the viewer may already own the turn: count it as cued, so a trade coming back does not fire.
      ownerCued: ownerMine && (cuedSoFar || mine || mem === null),
    },
  };
}

/** A short haptic buzz where supported (Android; not iOS Safari). Fails silently. */
export function buzz(ms = 150) {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') navigator.vibrate(ms);
  } catch {
    /* not allowed yet (no tap on the page so far) */
  }
}
