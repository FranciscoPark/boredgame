import { describe, expect, it } from 'vitest';
import { seeded } from '../../../core/random.ts';
import engine, { autoMarks, CARDS, type State } from '../engine.ts';
import { givesAway, near, stem } from '../engine/match.ts';
import { WORDS } from '../engine/words.ts';

const ctx = () => ({ random: seeded('t'), now: 0 });
const players = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `P${i}`, isBot: false }));
const start = (n = 5, words: 'ko' | 'en' = 'en'): State => engine.setup(players(n), { words }, ctx());
const act = (s: State, seat: number, action: unknown) => {
  const out = engine.act(s, seat, action, ctx());
  if (!out.ok) throw new Error(out.error);
  return out.state;
};
const refuse = (s: State, seat: number, action: unknown) => {
  const out = engine.act(s, seat, action, ctx());
  if (out.ok) throw new Error(`accepted ${JSON.stringify(action)}`);
  return out.error;
};
const givers = (s: State) => s.names.map((_, i) => i).filter((i) => i !== s.guesser);
const word = (s: State) => s.card![s.num! - 1];

/** Pick number 1, then each giver writes the clue the function gives it. */
function clues(s: State, write: (seat: number, i: number) => string | string[]): State {
  s = act(s, s.guesser, { type: 'pick', num: 1 });
  givers(s).forEach((g, i) => {
    const w = write(g, i);
    s = act(s, g, { type: 'clue', words: Array.isArray(w) ? w : [w] });
  });
  return s;
}
const confirmAll = (s: State) => givers(s).reduce((x, g) => act(x, g, { type: 'confirm' }), s);
const NATO = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel', 'india', 'juliet', 'kilo', 'lima'];
const toGuess = (s: State) => confirmAll(clues(s, (_, i) => (s.perGiver === 2 ? [NATO[2 * i], NATO[2 * i + 1]] : NATO[i])));

describe('just one: words and matching', () => {
  it('has several hundred words in each language, enough for many games without repeats', () => {
    expect(WORDS.ko.length).toBeGreaterThanOrEqual(400);
    expect(WORDS.en.length).toBeGreaterThanOrEqual(400);
    for (const lang of ['ko', 'en'] as const) {
      expect(new Set(WORDS[lang].map((e) => e.word)).size).toBe(WORDS[lang].length);
      for (const e of WORDS[lang]) {
        expect(e.clues.length).toBeGreaterThanOrEqual(2);
        for (const c of e.clues) expect(givesAway(c, e.word)).toBe(false);
      }
    }
  });

  it('treats plurals, endings, case and small typos as the same clue', () => {
    expect(near('Prince', 'princes')).toBe(true);
    expect(near('city', 'cities')).toBe(true);
    expect(near('running', 'run')).toBe(true);
    expect(near('baked', 'bake')).toBe(true);
    expect(near('elephant', 'elephent')).toBe(true);
    expect(near('ICE-CREAM', 'icecream')).toBe(true);
    expect(near('고양이', '고양이들')).toBe(true);
    expect(near('바다', '바다를')).toBe(true);
    expect(near('고양이', '고얀이')).toBe(true);
    expect(near('cat', 'cut')).toBe(false);
    expect(near('사과', '사자')).toBe(false);
    expect(near('sun', 'moon')).toBe(false);
    expect(stem('boxes')).toBe('box');
  });

  it('flags a clue that contains the word or hides inside it', () => {
    expect(givesAway('sunflowers', 'sunflower')).toBe(true);
    expect(givesAway('flower', 'sunflower')).toBe(true);
    expect(givesAway('바닷가', '바다')).toBe(false);
    expect(givesAway('바다새', '바다')).toBe(true);
    expect(givesAway('두뇌', '뇌')).toBe(true);
    expect(givesAway('바', '바다')).toBe(false);
    expect(givesAway('yellow', 'banana')).toBe(false);
  });

  it('marks every copy of a matching clue and the clues that give the word away', () => {
    expect(autoMarks(['Sea', 'seas', 'fish', 'apples', 'tree'], 'apple')).toEqual(['same', 'same', null, 'word', null]);
  });
});

describe('just one: setup', () => {
  it.each([3, 7])('deals 13 cards of five different words for %i players', (n) => {
    const s = start(n);
    const cards = [s.card!, ...s.pile];
    expect(cards).toHaveLength(CARDS);
    expect(cards.every((c) => c.length === 5)).toBe(true);
    expect(new Set(cards.flat()).size).toBe(65);
    expect(s.phase).toBe('pick');
    expect(engine.pending(s)).toEqual([s.guesser]);
    expect(s.perGiver).toBe(n === 3 ? 2 : 1);
    expect(engine.check!(s)).toBeNull();
  });

  it('uses the word list the host chose', () => {
    const ko = new Set(WORDS.ko.map((e) => e.word));
    expect(start(4, 'ko').card!.every((w) => ko.has(w))).toBe(true);
    const en = new Set(WORDS.en.map((e) => e.word));
    expect(start(4, 'en').card!.every((w) => en.has(w))).toBe(true);
  });

  it('sanitizes host options', () => {
    expect(engine.options.sanitize({ words: 'en' }, { words: 'ko' }, 5)).toEqual({ words: 'en' });
    expect(engine.options.sanitize({ words: 'fr' }, { words: 'ko' }, 5)).toEqual({ words: 'ko' });
    expect(engine.options.sanitize(null, { words: 'en' }, 5)).toEqual({ words: 'en' });
  });
});

describe('just one: a card', () => {
  it('the guesser picks a number; the givers write at the same time, and nobody else sees a clue', () => {
    let s = start(5);
    const [g1, g2] = givers(s);
    expect(refuse(s, g1, { type: 'pick', num: 1 })).toBe('not-now');
    expect(refuse(s, s.guesser, { type: 'pick', num: 6 })).toBe('bad-action');
    s = act(s, s.guesser, { type: 'pick', num: 3 });
    expect(engine.pending(s)).toEqual(givers(s));
    s = act(s, g1, { type: 'clue', words: ['secretclue'] });
    expect(refuse(s, g1, { type: 'clue', words: ['again'] })).toBe('not-now');
    expect(refuse(s, s.guesser, { type: 'clue', words: ['x'] })).toBe('not-now');
    expect(engine.view(s, g1).myClues).toEqual(['secretclue']);
    for (const seat of [-1, s.guesser, g2]) expect(JSON.stringify(engine.view(s, seat))).not.toContain('secretclue');
    expect(engine.view(s, g2).done[g1]).toBe(true);
  });

  it('refuses empty clues, two words, and the same clue twice from one giver (3 players write two)', () => {
    let s = start(3);
    s = act(s, s.guesser, { type: 'pick', num: 1 });
    const g = givers(s)[0];
    expect(refuse(s, g, { type: 'clue', words: ['one'] })).toBe('bad-action');
    expect(refuse(s, g, { type: 'clue', words: ['', 'x'] })).toBe('clue-empty');
    expect(refuse(s, g, { type: 'clue', words: ['ice cream', 'x'] })).toBe('one-word');
    expect(refuse(s, g, { type: 'clue', words: ['House', 'houses'] })).toBe('clue-twice');
    expect(refuse(s, g, { type: 'clue', words: ['!!', 'x'] })).toBe('clue-empty');
    s = act(s, g, { type: 'clue', words: ['  roof ', 'door'] });
    expect(s.clues.map((c) => c.text)).toEqual(['roof', 'door']);
  });

  it('a giver who does not know the word asks for another number; that number cannot come back', () => {
    let s = start(4);
    s = act(s, s.guesser, { type: 'pick', num: 2 });
    const [g1, g2] = givers(s);
    s = act(s, g1, { type: 'clue', words: ['early'] });
    s = act(s, g2, { type: 'unknown' });
    expect(s.phase).toBe('pick');
    expect(s.clues).toEqual([]);
    expect(s.refused).toEqual([2]);
    expect(refuse(s, s.guesser, { type: 'pick', num: 2 })).toBe('number-refused');
    for (const n of [1, 3, 4]) {
      s = act(s, s.guesser, { type: 'pick', num: n });
      s = act(s, g1, { type: 'unknown' });
    }
    s = act(s, s.guesser, { type: 'pick', num: 5 });
    expect(engine.view(s, g1).canUnknown).toBe(false);
    expect(refuse(s, g1, { type: 'unknown' })).toBe('last-number');
  });

  it('opens the review with matches struck; only the givers see it; any giver can strike or restore before confirming', () => {
    let s = start(5);
    s = act(s, s.guesser, { type: 'pick', num: 1 });
    const w = word(s);
    const [a, b, c, d] = givers(s);
    s = act(s, a, { type: 'clue', words: ['Moon'] });
    s = act(s, b, { type: 'clue', words: ['moons'] });
    s = act(s, c, { type: 'clue', words: [w] });
    s = act(s, d, { type: 'clue', words: ['bright'] });
    expect(s.phase).toBe('review');
    expect(s.clues.map((x) => [x.seat, x.auto, x.struck])).toEqual([
      [a, 'same', true],
      [b, 'same', true],
      [c, 'word', true],
      [d, null, false],
    ].sort((x, y) => (x[0] as number) - (y[0] as number)));
    expect(engine.view(s, s.guesser).clues).toBeNull();
    expect(engine.view(s, s.guesser).word).toBeNull();
    expect(JSON.stringify(engine.view(s, s.guesser))).not.toContain('bright');
    expect(engine.view(s, a).clues).toHaveLength(4);
    const moon = s.clues.findIndex((x) => x.text === 'Moon');
    s = act(s, a, { type: 'strike', index: moon, on: false });
    s = act(s, b, { type: 'confirm' });
    expect(refuse(s, b, { type: 'strike', index: 0, on: true })).toBe('not-now');
    expect(refuse(s, s.guesser, { type: 'confirm' })).toBe('not-now');
    expect(refuse(s, a, { type: 'strike', index: 9, on: true })).toBe('bad-action');
    for (const g of [a, c, d]) s = act(s, g, { type: 'confirm' });
    expect(s.phase).toBe('guess');
    const gv = engine.view(s, s.guesser);
    expect(gv.clues!.filter((x) => x.text !== null).map((x) => x.text).sort()).toEqual(['Moon', 'bright']);
    expect(gv.clues!.filter((x) => x.struck)).toHaveLength(2);
    expect(JSON.stringify(gv)).not.toContain('moons');
    expect(JSON.stringify(gv)).not.toContain(`"${w}"`);
  });

  it('when every clue is struck the card is lost without a guess', () => {
    let s = clues(start(4), () => 'same');
    expect(s.clues.every((c) => c.struck)).toBe(true);
    s = confirmAll(s);
    expect(s.phase).toBe('reveal');
    expect(s.history.at(-1)!.outcome).toBe('none');
    expect(s.lostCount).toBe(1);
    expect(engine.check!(s)).toBeNull();
  });

  it('an exact guess wins the card at once, any case or spacing', () => {
    let s = toGuess(start(5));
    s = act(s, s.guesser, { type: 'guess', text: `  ${word(s).toUpperCase()} ` });
    expect(s.phase).toBe('reveal');
    expect(s.won).toHaveLength(1);
    expect(s.history[0].outcome).toBe('right');
  });

  it('a pass loses only this card', () => {
    let s = toGuess(start(5));
    const pile = s.pile.length;
    s = act(s, s.guesser, { type: 'pass' });
    expect(s.history[0].outcome).toBe('pass');
    expect(s.pile).toHaveLength(pile);
    expect(s.lostCount).toBe(1);
  });

  it('a guess that is not exact goes to the givers; a wrong one loses this card and the top of the pile', () => {
    let s = toGuess(start(5));
    expect(refuse(s, s.guesser, { type: 'guess', text: '  ' })).toBe('guess-empty');
    s = act(s, s.guesser, { type: 'guess', text: 'nothing like it' });
    expect(s.phase).toBe('judge');
    expect(engine.pending(s)).toEqual(givers(s));
    const gs = givers(s);
    expect(engine.view(s, gs[0]).guessClose).toBe(false);
    expect(engine.view(s, s.guesser).guessClose).toBeNull();
    const pile = s.pile.length;
    s = act(s, gs[0], { type: 'vote', right: true });
    expect(refuse(s, gs[0], { type: 'vote', right: false })).toBe('not-now');
    for (const g of gs.slice(1)) s = act(s, g, { type: 'vote', right: false });
    expect(s.history[0]).toMatchObject({ outcome: 'wrong', lost: 'pile' });
    expect(s.pile).toHaveLength(pile - 1);
    expect(s.lostCount).toBe(2);
    expect(engine.check!(s)).toBeNull();
  });

  it('the givers can accept a close guess; a tied vote follows the automatic check', () => {
    let s = toGuess(start(5));
    s = act(s, s.guesser, { type: 'guess', text: `${word(s)}s` });
    const gs = givers(s);
    expect(engine.view(s, gs[0]).guessClose).toBe(true);
    s = act(s, gs[0], { type: 'vote', right: true });
    s = act(s, gs[1], { type: 'vote', right: true });
    s = act(s, gs[2], { type: 'vote', right: false });
    s = act(s, gs[3], { type: 'vote', right: false });
    expect(s.history[0].outcome).toBe('right');

    let t = toGuess(start(5));
    t = act(t, t.guesser, { type: 'guess', text: 'zzzzqq' });
    const ts = givers(t);
    t = [true, true, false, false].reduce((x, v, i) => act(x, ts[i], { type: 'vote', right: v }), t);
    expect(t.history[0].outcome).toBe('wrong');
  });

  it('a wrong guess on the last card costs a card already won; the next guesser is the next seat', () => {
    let s = start(4);
    const first = s.guesser;
    s = toGuess(s);
    s = act(s, s.guesser, { type: 'guess', text: word(s) });
    s = engine.autoStep!.run(s, ctx());
    expect(s.guesser).toBe((first + 1) % 4);
    s = { ...s, pile: [] };
    s = { ...s, lostCount: CARDS - 2 };
    expect(engine.check!(s)).toBeNull();
    s = toGuess(s);
    s = act(s, s.guesser, { type: 'guess', text: 'qqqq' });
    s = givers(s).reduce((x, g) => act(x, g, { type: 'vote', right: false }), s);
    expect(s.history.at(-1)).toMatchObject({ outcome: 'wrong', lost: 'won' });
    expect(s.won).toEqual([]);
    expect(engine.check!(s)).toBeNull();
    s = engine.autoStep!.run(s, ctx());
    expect(s.phase).toBe('done');
    expect(engine.pending(s)).toEqual([]);
    expect(engine.result(s)!.standings).toEqual([0, 1, 2, 3].map((seat) => ({ seat, rank: 1, score: 0 })));
    expect(engine.result(s)!.outcome).toEqual({ kind: 'coop', title: 'justone.outcome', detail: 'justone.rating.0', params: { score: 0, total: 13 } });
  });

  it('a wrong last guess with no card won costs nothing more', () => {
    let s = { ...start(4), pile: [] as string[][], lostCount: CARDS - 1 };
    s = toGuess(s);
    s = act(s, s.guesser, { type: 'guess', text: 'qqqq' });
    s = givers(s).reduce((x, g) => act(x, g, { type: 'vote', right: false }), s);
    expect(s.history.at(-1)).toMatchObject({ outcome: 'wrong', lost: null });
    expect(engine.check!(s)).toBeNull();
  });

  it('shows the word to everyone at the reveal, never the rest of the card or the pile', () => {
    let s = toGuess(start(5));
    const w = word(s);
    const others = s.card!.filter((x) => x !== w);
    for (const seat of [-1, 0, 1, 2, 3, 4]) {
      const v = JSON.stringify(engine.view(s, seat));
      for (const o of others) expect(v).not.toContain(`"${o}"`);
      for (const c of s.pile.flat()) expect(v).not.toContain(`"${c}"`);
    }
    s = act(s, s.guesser, { type: 'pass' });
    expect(engine.autoStep!.delay(s)).toBe(2000);
    expect(engine.view(s, s.guesser).word).toBe(w);
    expect(engine.pending(s)).toEqual([]);
  });

  it('plays a whole game of 13 cards with computer moves and scores the cards won', () => {
    let s = start(5, 'ko');
    let steps = 0;
    while (!engine.result(s) && steps++ < 2000) {
      if (engine.autoStep!.delay(s) !== null) s = engine.autoStep!.run(s, ctx());
      else {
        const seat = engine.pending(s)[0];
        s = act(s, seat, engine.bot(s, seat, ctx()));
      }
      expect(engine.check!(s)).toBeNull();
    }
    const r = engine.result(s)!;
    expect(r.standings.every((x) => x.rank === 1 && x.score === s.won.length)).toBe(true);
    expect(s.history.length).toBeGreaterThan(0);
    expect(s.won.length + s.lostCount).toBe(CARDS);
  });

  it('refuses junk and moves out of turn', () => {
    const s = start(4);
    expect(refuse(s, s.guesser, null)).toBe('bad-action');
    expect(refuse(s, s.guesser, { type: 'fly' })).toBe('bad-action');
    expect(refuse(s, s.guesser, { type: 'pick', num: '1' })).toBe('bad-action');
    expect(refuse(s, s.guesser, { type: 'guess', text: 'x' })).toBe('not-now');
    expect(refuse(s, s.guesser, { type: 'confirm' })).toBe('not-now');
  });
});
