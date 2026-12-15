import { describe, expect, it } from 'vitest';
import { seeded } from '../../../core/random.ts';
import engine, { EVIL_COUNT, type Options, type Role, type State, TEAM_SIZES, combinations, failsNeeded, knowledge, rolesFor, sideOf } from '../engine.ts';

const ctx = (seed = 't') => ({ random: seeded(seed), now: 0 });
const players = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `P${i}`, isBot: false }));
const ALL: Options = { percival: true, morgana: true, mordred: true, oberon: true, lady: false };
const BASE: Options = { percival: false, morgana: false, mordred: false, oberon: false, lady: false };
const start = (n = 5, options: Options = engine.options.defaults, seed = 't'): State => engine.setup(players(n), options, ctx(seed));

/** A started game with the roles laid out as given (seat order), past the night, leader at seat 0. */
function table(roles: Role[], lady = false): State {
  const s = start(roles.length, { ...BASE, lady });
  return {
    ...s,
    roles,
    phase: 'propose',
    seen: roles.map(() => true),
    leader: 0,
    lady: lady ? { holder: roles.length - 1, held: [roles.length - 1], checks: [] } : null,
  };
}

function act(s: State, seat: number, action: unknown): State {
  const out = engine.act(s, seat, action, ctx());
  if (!out.ok) throw new Error(`${seat} ${JSON.stringify(action)}: ${out.error}`);
  return out.state;
}
const step = (s: State) => engine.autoStep!.run(s, ctx());
const voteAll = (s: State, approve: (seat: number) => boolean) => s.names.reduce((st, _, i) => act(st, i, { type: 'vote', approve: approve(i) }), s);
/** Propose, approve by everyone, play the given cards (seat -> success) and reveal. */
function playQuest(s: State, team: number[], fail: number[] = []): State {
  s = act(s, s.leader, { type: 'propose', team });
  s = step(voteAll(s, () => true));
  expect(s.phase).toBe('quest');
  for (const i of team) s = act(s, i, { type: 'quest', success: !fail.includes(i) });
  expect(s.phase).toBe('questReveal');
  return step(s);
}

const FIVE: Role[] = ['merlin', 'servant', 'servant', 'assassin', 'minion'];

describe('avalon setup', () => {
  it('has the right sides and team sizes at every table size', () => {
    expect(EVIL_COUNT).toEqual({ 5: 2, 6: 2, 7: 3, 8: 3, 9: 3, 10: 4 });
    expect(TEAM_SIZES[5]).toEqual([2, 3, 2, 3, 3]);
    expect(TEAM_SIZES[6]).toEqual([2, 3, 4, 3, 4]);
    expect(TEAM_SIZES[7]).toEqual([2, 3, 3, 4, 4]);
    for (const n of [8, 9, 10]) expect(TEAM_SIZES[n]).toEqual([3, 4, 4, 5, 5]);
    for (let n = 5; n <= 10; n++) {
      const s = start(n, ALL);
      expect(s.roles.length).toBe(n);
      expect(s.roles.filter((r) => sideOf(r) === 'evil').length).toBe(EVIL_COUNT[n]);
      expect(s.roles.filter((r) => r === 'merlin').length).toBe(1);
      expect(s.roles.filter((r) => r === 'assassin').length).toBe(1);
      expect(engine.pending(s)).toEqual(Array.from({ length: n }, (_, i) => i));
      expect(s.phase).toBe('night');
    }
  });

  it('needs two fails on the fourth quest only at 7 players or more', () => {
    expect([0, 1, 2, 3, 4].map((q) => failsNeeded(5, q))).toEqual([1, 1, 1, 1, 1]);
    expect([0, 1, 2, 3, 4].map((q) => failsNeeded(6, q))).toEqual([1, 1, 1, 1, 1]);
    for (const n of [7, 8, 9, 10]) expect([0, 1, 2, 3, 4].map((q) => failsNeeded(n, q))).toEqual([1, 1, 1, 2, 1]);
  });

  it('builds the cast from the options, leaving out specials the evil side has no room for', () => {
    expect(rolesFor(5, BASE)).toEqual(['merlin', 'servant', 'servant', 'assassin', 'minion']);
    expect(rolesFor(5, ALL)).toEqual(['merlin', 'percival', 'servant', 'assassin', 'morgana']);
    expect(rolesFor(5, { ...BASE, oberon: true })).toEqual(['merlin', 'servant', 'servant', 'assassin', 'oberon']);
    expect(rolesFor(7, ALL)).toEqual(['merlin', 'percival', 'servant', 'servant', 'assassin', 'morgana', 'mordred']);
    expect(rolesFor(10, ALL)).toEqual(['merlin', 'percival', 'servant', 'servant', 'servant', 'servant', 'assassin', 'morgana', 'mordred', 'oberon']);
    expect(rolesFor(10, BASE).filter((r) => r === 'minion').length).toBe(3);
  });

  it('starts the Lady of the Lake on the first leader\'s right', () => {
    const s = start(7, { ...BASE, lady: true });
    expect(s.lady!.holder).toBe((s.leader + 6) % 7);
    expect(start(7, BASE).lady).toBeNull();
  });

  it('sanitizes host options', () => {
    const d = engine.options.defaults;
    expect(d).toEqual({ percival: true, morgana: true, mordred: false, oberon: false, lady: false });
    expect(engine.options.sanitize({ oberon: true, lady: true }, d, 5)).toEqual({ ...d, oberon: true, lady: true });
    expect(engine.options.sanitize({ percival: 'yes', mordred: 1, junk: true }, d, 5)).toEqual(d);
    expect(engine.options.sanitize(null, d, 5)).toEqual(d);
    expect(engine.options.sanitize('x', d, 5)).toEqual(d);
  });
});

describe('who knows whom', () => {
  const roles: Role[] = ['merlin', 'percival', 'servant', 'servant', 'servant', 'servant', 'assassin', 'morgana', 'mordred', 'oberon'];
  const marks = (seat: number) => knowledge(roles, seat);

  it('Merlin sees evil except Mordred (Oberon included)', () => {
    expect(marks(0)).toEqual([6, 7, 9].map((seat) => ({ seat, mark: 'evil' })));
  });
  it('Percival sees Merlin and Morgana without knowing which is which', () => {
    expect(marks(1)).toEqual([0, 7].map((seat) => ({ seat, mark: 'merlin-or-morgana' })));
    expect(knowledge(['merlin', 'percival', 'servant', 'assassin', 'minion'], 1)).toEqual([{ seat: 0, mark: 'merlin' }]);
  });
  it('evil sees evil except Oberon; Oberon sees nobody', () => {
    for (const seat of [6, 7, 8]) expect(marks(seat)).toEqual([6, 7, 8].filter((i) => i !== seat).map((i) => ({ seat: i, mark: 'evil' })));
    expect(marks(9)).toEqual([]);
  });
  it('loyal servants see nobody', () => {
    for (const seat of [2, 3, 4, 5]) expect(marks(seat)).toEqual([]);
  });
});

describe('avalon rules', () => {
  it('waits for everyone to look at their role, then the leader proposes', () => {
    let s = start(5);
    for (let i = 0; i < 4; i++) s = act(s, i, { type: 'seen' });
    expect(engine.pending(s)).toEqual([4]);
    expect(engine.act(s, 0, { type: 'seen' }, ctx())).toMatchObject({ ok: false, error: 'not-now' });
    s = act(s, 4, { type: 'seen' });
    expect(s.phase).toBe('propose');
    expect(engine.pending(s)).toEqual([s.leader]);
  });

  it('checks the team: size, duplicates, seats, leader only', () => {
    const s = table(FIVE);
    expect(engine.act(s, 0, { type: 'propose', team: [0, 1, 2] }, ctx())).toMatchObject({ ok: false, error: 'team-size', params: { size: 2 } });
    expect(engine.act(s, 0, { type: 'propose', team: [1, 1] }, ctx())).toMatchObject({ ok: false, error: 'bad-team' });
    expect(engine.act(s, 0, { type: 'propose', team: [1, 7] }, ctx())).toMatchObject({ ok: false, error: 'bad-action' });
    expect(engine.act(s, 0, { type: 'propose', team: [1, 1.5] }, ctx())).toMatchObject({ ok: false, error: 'bad-action' });
    expect(engine.act(s, 0, { type: 'propose', team: 'x' }, ctx())).toMatchObject({ ok: false, error: 'bad-action' });
    expect(engine.act(s, 1, { type: 'propose', team: [1, 2] }, ctx())).toMatchObject({ ok: false, error: 'not-now' });
    expect(engine.act(s, 0, { type: 'vote', approve: true }, ctx())).toMatchObject({ ok: false, error: 'bad-action' });
    const v = act(s, 0, { type: 'propose', team: [3, 1] });
    expect(v.team).toEqual([1, 3]);
    expect(engine.pending(v)).toEqual([0, 1, 2, 3, 4]);
  });

  it('approves on a strict majority; a tie rejects and the lead passes on', () => {
    // 6 players: 3 yes, 3 no is a tie.
    let s = table(['merlin', 'servant', 'servant', 'servant', 'assassin', 'minion']);
    s = act(s, 0, { type: 'propose', team: [0, 1] });
    s = voteAll(s, (i) => i < 3);
    expect(s.phase).toBe('voteReveal');
    expect(s.history[0]).toMatchObject({ approved: false, votes: [true, true, true, false, false, false], leader: 0, attempt: 1 });
    s = step(s);
    expect(s).toMatchObject({ phase: 'propose', leader: 1, attempt: 2, team: [] });
    s = act(s, 1, { type: 'propose', team: [0, 1] });
    s = step(voteAll(s, (i) => i < 4));
    expect(s.history[1].approved).toBe(true);
    expect(s.phase).toBe('quest');
    expect(engine.pending(s)).toEqual([0, 1]);
  });

  it('keeps a vote secret until the last one is cast', () => {
    let s = act(table(FIVE), 0, { type: 'propose', team: [0, 1] });
    s = act(s, 2, { type: 'vote', approve: false });
    const v = engine.view(s, 1);
    expect(v.voted).toEqual([false, false, true, false, false]);
    expect(v).not.toHaveProperty('votes');
    expect(v.myVote).toBeNull();
    expect(engine.view(s, 2).myVote).toBe(false);
    expect(v.history).toEqual([]);
    expect(engine.act(s, 2, { type: 'vote', approve: true }, ctx())).toMatchObject({ ok: false, error: 'not-now' });
  });

  it('five rejected proposals in a row win for evil', () => {
    let s = table(FIVE);
    for (let k = 0; k < 5; k++) {
      expect(s.attempt).toBe(k + 1);
      s = act(s, s.leader, { type: 'propose', team: [0, 1] });
      s = step(voteAll(s, () => false));
    }
    expect(s).toMatchObject({ phase: 'done', winner: 'evil', reason: 'rejected' });
    expect(engine.result(s)!.standings.filter((x) => x.rank === 1).map((x) => x.seat)).toEqual([3, 4]);
  });

  it('the rejection count starts over with each quest', () => {
    let s = table(FIVE);
    for (let k = 0; k < 4; k++) s = step(voteAll(act(s, s.leader, { type: 'propose', team: [0, 1] }), () => false));
    expect(s.attempt).toBe(5);
    s = playQuest(s, [0, 1]);
    expect(s).toMatchObject({ phase: 'propose', quest: 1, attempt: 1 });
  });

  it('good must play success; evil may fail; the cards are shown shuffled', () => {
    let s = act(table(FIVE), 0, { type: 'propose', team: [0, 3] });
    s = step(voteAll(s, () => true));
    expect(engine.act(s, 0, { type: 'quest', success: false }, ctx())).toMatchObject({ ok: false, error: 'good-must-succeed' });
    expect(engine.act(s, 1, { type: 'quest', success: true }, ctx())).toMatchObject({ ok: false, error: 'not-now' });
    expect(engine.act(s, 3, { type: 'quest', success: 'no' }, ctx())).toMatchObject({ ok: false, error: 'bad-action' });
    s = act(s, 3, { type: 'quest', success: false });
    // Who has played is public, what they played is not.
    const v = engine.view(s, 0);
    expect(v.played).toEqual([false, false, false, true, false]);
    expect(v.myCard).toBeNull();
    expect(engine.view(s, 3).myCard).toBe(false);
    s = act(s, 0, { type: 'quest', success: true });
    expect(s.phase).toBe('questReveal');
    expect([...s.shownCards!].sort()).toEqual([false, true]);
    expect(s.cards.every((c) => c === null)).toBe(true);
    expect(s.quests[0]).toEqual({ team: [0, 3], fails: 1, needed: 1, success: false });
    s = step(s);
    expect(s).toMatchObject({ phase: 'propose', quest: 1, leader: 1, attempt: 1, shownCards: null });
  });

  it('the fourth quest at seven players fails only with two fail cards', () => {
    const seven: Role[] = ['merlin', 'servant', 'servant', 'servant', 'assassin', 'minion', 'minion'];
    let s = table(seven);
    s = playQuest(s, [0, 1]);
    s = playQuest(s, [0, 1, 4], [4]);
    s = playQuest(s, [0, 1, 2]);
    expect(s.quest).toBe(3);
    s = playQuest(s, [0, 1, 2, 4], [4]);
    expect(s.quests[3]).toMatchObject({ fails: 1, needed: 2, success: true });
    expect(s.phase).toBe('assassin');
    // And with two fails it fails.
    let t = table(seven);
    t = playQuest(t, [0, 1]);
    t = playQuest(t, [0, 1, 4], [4]);
    t = playQuest(t, [0, 1, 2]);
    t = playQuest(t, [0, 1, 4, 5], [4, 5]);
    expect(t.quests[3]).toMatchObject({ fails: 2, needed: 2, success: false });
    expect(t.phase).toBe('propose');
  });

  it('three failed quests win for evil at once', () => {
    let s = table(FIVE);
    s = playQuest(s, [0, 3], [3]);
    s = playQuest(s, [1, 2, 3], [3]);
    s = playQuest(s, [0, 4], [4]);
    expect(s).toMatchObject({ phase: 'done', winner: 'evil', reason: 'quests-failed' });
    expect(engine.pending(s)).toEqual([]);
  });

  it('three successes lead to the assassination: hitting Merlin wins for evil', () => {
    let s = table(FIVE);
    for (const team of [[0, 1], [0, 1, 2], [1, 2]]) s = playQuest(s, team);
    expect(s.phase).toBe('assassin');
    expect(engine.pending(s)).toEqual([3]);
    const v = engine.view(s, 1);
    expect(v.evilSeats).toEqual([3, 4]);
    expect(v.assassin).toBe(3);
    expect(v.roles).toBeNull();
    expect(engine.act(s, 3, { type: 'assassinate', target: 4 }, ctx())).toMatchObject({ ok: false, error: 'target-evil' });
    expect(engine.act(s, 3, { type: 'assassinate', target: 9 }, ctx())).toMatchObject({ ok: false, error: 'bad-target' });
    expect(engine.act(s, 4, { type: 'assassinate', target: 0 }, ctx())).toMatchObject({ ok: false, error: 'not-now' });
    const hit = act(s, 3, { type: 'assassinate', target: 0 });
    expect(hit).toMatchObject({ phase: 'done', winner: 'evil', reason: 'merlin-found', assassinTarget: 0 });
    const miss = act(s, 3, { type: 'assassinate', target: 2 });
    expect(miss).toMatchObject({ phase: 'done', winner: 'good', reason: 'merlin-safe' });
    const r = engine.result(miss)!;
    expect(r.standings.map((x) => [x.seat, x.rank, x.note])).toEqual([
      [0, 1, 'merlin'],
      [1, 1, 'servant'],
      [2, 1, 'servant'],
      [3, 2, 'assassin'],
      [4, 2, 'minion'],
    ]);
    expect(engine.view(miss, 1).roles).toEqual(FIVE);
    // The results read as a team win, with how it was won.
    expect(r.outcome).toEqual({ kind: 'team', title: 'av.win.good', detail: 'av.why.merlin-safe', params: { name: miss.names[2] } });
    expect(engine.result(hit)!.outcome).toMatchObject({ kind: 'team', title: 'av.win.evil', detail: 'av.why.merlin-found' });
  });

  it('the Lady of the Lake looks after quests 2, 3 and 4, never at someone who held her', () => {
    const seven: Role[] = ['merlin', 'servant', 'servant', 'servant', 'assassin', 'minion', 'minion'];
    let s = table(seven, true);
    s = playQuest(s, [0, 1]);
    expect(s.phase).toBe('propose');
    s = playQuest(s, [0, 1, 2]);
    expect(s.phase).toBe('lady');
    expect(engine.pending(s)).toEqual([6]);
    expect(engine.act(s, 6, { type: 'lady', target: 6 }, ctx())).toMatchObject({ ok: false, error: 'bad-target' });
    s = act(s, 6, { type: 'lady', target: 4 });
    expect(s).toMatchObject({ phase: 'propose', quest: 2, attempt: 1 });
    expect(s.lady).toEqual({ holder: 4, held: [6, 4], checks: [{ by: 6, target: 4, evil: true }] });
    // Only the holder learns the answer; everyone sees who looked at whom.
    expect(engine.view(s, 6).myChecks).toEqual([{ target: 4, evil: true }]);
    expect(engine.view(s, 0).myChecks).toEqual([]);
    expect(JSON.stringify(engine.view(s, 0).lady)).not.toContain('evil');
    s = playQuest(s, [0, 1, 2]);
    expect(s.phase).toBe('assassin');
    // A held seat cannot be looked at.
    let t = table(seven, true);
    t = playQuest(t, [0, 1]);
    t = playQuest(t, [0, 1, 4], [4]);
    t = act(t, 6, { type: 'lady', target: 2 });
    t = playQuest(t, [0, 1, 4], [4]);
    expect(t.phase).toBe('lady');
    expect(engine.act(t, 2, { type: 'lady', target: 6 }, ctx())).toMatchObject({ ok: false, error: 'lady-held' });
  });

  it('refuses junk without throwing', () => {
    const s = table(FIVE);
    for (const junk of [null, 3, 'x', [], {}, { type: 1 }, { type: 'propose' }, { type: 'propose', team: null }]) expect(engine.act(s, 0, junk, ctx()).ok).toBe(false);
  });

  it('lists every team of the right size as legal', () => {
    expect(combinations(5, 2).length).toBe(10);
    expect(combinations(10, 5).length).toBe(252);
    expect(engine.legalActions!(table(FIVE), 0).length).toBe(10);
    expect(engine.legalActions!(table(FIVE), 1)).toEqual([]);
  });
});

describe('avalon privacy', () => {
  it('a view carries only the seat\'s own role and its start knowledge', () => {
    for (let n = 5; n <= 10; n++) {
      const s = { ...start(n, ALL, `p${n}`), phase: 'propose' as const };
      for (let seat = 0; seat < n; seat++) {
        const v = engine.view(s, seat);
        expect(v.myRole).toBe(s.roles[seat]);
        expect(v.known).toEqual(knowledge(s.roles, seat));
        expect(v.roles).toBeNull();
        expect(v.evilSeats).toBeNull();
        expect(v.assassin).toBeNull();
        expect(JSON.stringify(v)).not.toContain('"roles":[');
      }
      const spectator = engine.view(s, -1);
      expect(spectator.myRole).toBeNull();
      expect(spectator.known).toEqual([]);
    }
  });

  /**
   * The strongest check: swap the roles of two other seats that this seat's
   * knowledge cannot tell apart, and its view must not change at all. Run at
   * every step of many random games, at every table size.
   */
  it('no view changes when roles a seat cannot tell apart are swapped, at any step', () => {
    const random = seeded('privacy');
    for (let g = 0; g < 60; g++) {
      const n = 5 + (g % 6);
      let s = engine.setup(players(n), { ...ALL, lady: g % 2 === 0, morgana: g % 3 !== 0 }, { random, now: 0 });
      for (let k = 0; k < 400 && !engine.result(s); k++) {
        if (s.phase !== 'assassin' && s.phase !== 'done') {
          for (let seat = 0; seat < n; seat++) {
            const view = JSON.stringify(engine.view(s, seat));
            const know = knowledge(s.roles, seat);
            const marked = new Map(know.map((x) => [x.seat, x.mark]));
            const checked = new Map((s.lady?.checks ?? []).filter((c) => c.by === seat).map((c) => [c.target, c.evil]));
            // Two other seats look the same to `seat` when they carry the same mark (or none) and the same Lady answer (or none).
            const label = (i: number) => `${marked.get(i) ?? '-'}|${checked.get(i) ?? '-'}`;
            for (let a = 0; a < n; a++)
              for (let b = a + 1; b < n; b++) {
                if (a === seat || b === seat || label(a) !== label(b) || s.roles[a] === s.roles[b]) continue;
                const roles = [...s.roles];
                [roles[a], roles[b]] = [roles[b], roles[a]];
                // The swap must keep what `seat` knows identical, else the two were not indistinguishable to begin with.
                if (JSON.stringify(knowledge(roles, seat)) !== JSON.stringify(know)) continue;
                const swapped: State = { ...s, roles };
                if (s.lady) swapped.lady = { ...s.lady, checks: s.lady.checks.map((c) => ({ ...c, evil: sideOf(roles[c.target]) === 'evil' })) };
                if (swapped.lady && JSON.stringify(swapped.lady.checks.filter((c) => c.by === seat)) !== JSON.stringify(s.lady!.checks.filter((c) => c.by === seat))) continue;
                expect(JSON.stringify(engine.view(swapped, seat))).toBe(view);
              }
          }
        }
        if (engine.autoStep!.delay(s) !== null) {
          s = engine.autoStep!.run(s, { random, now: 0 });
          continue;
        }
        const p = engine.pending(s);
        const seat = p[Math.floor(random() * p.length)];
        const out = engine.act(s, seat, engine.bot(s, seat, { random, now: 0 }), { random, now: 0 });
        if (!out.ok) throw new Error(out.error);
        s = out.state;
      }
      expect(engine.result(s)).not.toBeNull();
    }
  });

  it('the quest cards never tell who played a fail', () => {
    let s = act(table(FIVE), 0, { type: 'propose', team: [0, 3] });
    s = step(voteAll(s, () => true));
    s = act(s, 3, { type: 'quest', success: false });
    s = act(s, 0, { type: 'quest', success: true });
    for (let seat = -1; seat < 5; seat++) {
      const v = engine.view(s, seat);
      expect(v.played.every((x) => x === false)).toBe(true);
      expect(v.myCard).toBeNull();
      expect(v.quests[0]).toEqual({ team: [0, 3], fails: 1, needed: 1, success: false });
    }
  });
});

describe('the computer player', () => {
  it('always moves legally and never fails a quest as a good player', () => {
    const random = seeded('bots');
    for (let g = 0; g < 200; g++) {
      const n = 5 + (g % 6);
      let s = engine.setup(players(n), { ...ALL, lady: true }, { random, now: 0 });
      while (!engine.result(s)) {
        if (engine.autoStep!.delay(s) !== null) {
          s = engine.autoStep!.run(s, { random, now: 0 });
          continue;
        }
        for (const seat of engine.pending(s)) {
          const a = engine.bot(s, seat, { random, now: 0 });
          if (a.type === 'quest' && sideOf(s.roles[seat]) === 'good') expect(a.success).toBe(true);
          const out = engine.act(s, seat, a, { random, now: 0 });
          expect(out.ok).toBe(true);
          if (out.ok) s = out.state;
          if (engine.autoStep!.delay(s) !== null || engine.result(s)) break;
        }
      }
    }
  });

  it('a good bot approves the fifth proposal rather than hand evil the game', () => {
    let s = table(FIVE);
    for (let k = 0; k < 4; k++) s = step(voteAll(act(s, s.leader, { type: 'propose', team: [3, 4] }), () => false));
    s = act(s, s.leader, { type: 'propose', team: [3, 4] });
    for (const seat of [0, 1, 2]) expect(engine.bot(s, seat, ctx())).toEqual({ type: 'vote', approve: true });
  });

  it('Merlin as a bot rejects a team with a known evil player on it', () => {
    const s = act(table(FIVE), 0, { type: 'propose', team: [1, 3] });
    expect(engine.bot(s, 0, ctx())).toEqual({ type: 'vote', approve: false });
  });
});
