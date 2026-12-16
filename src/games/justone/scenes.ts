/**
 * The rulebook's screenshots (see src/core/scene.ts), following its example: five players, Mina (seat 1) guesses,
 * picks 3 and the others see "ocean" (바다); the clues are "waves", "Waves", "beach" and "oceans". The word cards are
 * in the picture's language.
 */
import type { Lang } from '../../core/meta.ts';
import { type Scene, type SceneBuild, act, setupGame } from '../../core/scene.ts';
import type { Options, State } from './engine.ts';

const MINA = 1;
const WORD: Record<Lang, string> = { ko: '바다', en: 'ocean' };
/** The clues of seats 0, 2, 3 and 4. */
const CLUES: Record<Lang, string[]> = { ko: ['파도', '파도', '해변', '바다들'], en: ['waves', 'Waves', 'beach', 'oceans'] };
const GIVERS = [0, 2, 3, 4];

/** The first card, Mina guessing, the example's word in place 3. */
function first(b: SceneBuild<Options>): State {
  const s = setupGame<State>(b);
  const card = [...s.card!];
  card[2] = WORD[b.lang];
  return { ...s, card, guesser: MINA };
}
const picked = (b: SceneBuild<Options>) => act(b, first(b), MINA, { type: 'pick', num: 3 });
function clued(b: SceneBuild<Options>, upTo = GIVERS.length): State {
  let s = picked(b);
  GIVERS.slice(0, upTo).forEach((seat, i) => (s = act(b, s, seat, { type: 'clue', words: [CLUES[b.lang][i]] })));
  return s;
}
const reviewed = (b: SceneBuild<Options>) => GIVERS.reduce((s, seat) => act(b, s, seat, { type: 'confirm' }), clued(b));

const lang = (l: Lang): Partial<Options> => ({ words: l });

/** The card count and pips, and the table (the list of cards played below it is left out). */
const TABLE = ['.jo-track', '.felt'];

export const scenes: Scene<State, Options>[] = [
  {
    // The guesser picks a number without seeing the card.
    id: 'pick',
    players: 5,
    me: MINA,
    options: lang,
    rename: { ko: { 민아: '민수' } },
    clip: TABLE,
    build: first,
  },
  {
    // The others see the word and write one clue each, in secret.
    id: 'clue',
    players: 5,
    options: lang,
    rename: { ko: { 민아: '민수' } },
    clip: TABLE,
    build: (b) => clued(b, 0),
  },
  {
    // The clue givers compare: the two "waves" cancel, "oceans" gives the word away; both are struck already.
    id: 'review',
    players: 5,
    options: lang,
    rename: { ko: { 민아: '민수' } },
    clip: TABLE,
    build: (b) => clued(b),
  },
  {
    // The guesser sees only the clues left, and answers once or passes.
    id: 'guess',
    players: 5,
    me: MINA,
    options: lang,
    rename: { ko: { 민아: '민수' } },
    clip: TABLE,
    build: reviewed,
  },
  {
    // A guess that is not exactly the word: the clue givers judge it.
    id: 'judge',
    players: 5,
    options: lang,
    rename: { ko: { 민아: '민수' } },
    clip: TABLE,
    build: (b) => act(b, reviewed(b), MINA, { type: 'guess', text: b.lang === 'ko' ? '모래' : 'sand' }),
  },
  {
    // Right: the team wins the card.
    id: 'right',
    players: 5,
    options: lang,
    rename: { ko: { 민아: '민수' } },
    clip: TABLE,
    build: (b) => act(b, reviewed(b), MINA, { type: 'guess', text: WORD[b.lang] }),
  },
];
