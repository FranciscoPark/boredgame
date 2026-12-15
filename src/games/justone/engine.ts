/**
 * Just One: a cooperative word game. Each card, one player is the guesser and
 * the others each write a one-word clue for the mystery word. Clues that match
 * each other (or give the word away) are struck before the guesser sees them.
 * The guesser has one try. 13 cards; the score is the cards guessed right.
 *
 * A card, step by step (phase):
 *  pick    the guesser picks a number 1 to 5 without seeing the card;
 *  clue    the other players see that word and write their clue(s) in secret
 *          (with 3 players each writes two). A clue giver who does not know the
 *          word can ask for another number: back to pick;
 *  review  the clue givers see every clue with the automatic marks (same as
 *          another clue, too close to the word), strike or restore any of them,
 *          and each confirms. The guesser sees nothing yet;
 *  guess   the guesser sees the clues left and types a guess, or passes;
 *  judge   the clue givers judge a guess that is not exactly the word
 *          (majority; a tie goes to the automatic check);
 *  reveal  everyone sees the outcome for a moment (auto step), then the next
 *          card with the next player clockwise as guesser, or the end.
 *
 * Right: the card is won. Pass, or no clue left: the card is lost. Wrong: the
 * card and the top card of the pile are lost; on the last card (empty pile) a
 * won card is lost instead.
 */
import { type GameEngine, type GameResult, cleanText, err, ok } from '../../core/engine.ts';
import { type Random, pick, randomInt, shuffle } from '../../core/random.ts';
import { fold, givesAway, near } from './engine/match.ts';
import { type WordLang, WORDS, entryOf, wordsFor } from './engine/words.ts';

export type { WordLang } from './engine/words.ts';

export interface Options {
  /** The language of the word cards (clues and guesses may be typed in any language). */
  words: WordLang;
}

export const CARDS = 13;

/** The rating band for a final score (the real game's table, in our words): a key of the game's dictionary. */
export const ratingKey = (score: number) =>
  `justone.rating.${score >= 13 ? 13 : score >= 12 ? 12 : score >= 11 ? 11 : score >= 9 ? 9 : score >= 7 ? 7 : score >= 4 ? 4 : 0}`;
export const WORDS_PER_CARD = 5;
export const MAX_CLUE = 24;
export const MAX_GUESS = 30;

/** Why a clue is struck automatically: it matches another clue, or it gives the word away. */
export type AutoMark = 'same' | 'word' | null;

export interface Clue {
  seat: number;
  text: string;
  auto: AutoMark;
  struck: boolean;
}

export type Outcome = 'right' | 'wrong' | 'pass' | 'none';

/** One finished card, public once it is over. */
export interface Played {
  guesser: number;
  word: string;
  clues: Clue[];
  guess: string | null;
  outcome: Outcome;
  /** On a wrong guess: what else was lost (the top card of the pile, a won card, or nothing). */
  lost: 'pile' | 'won' | null;
}

export type Phase = 'pick' | 'clue' | 'review' | 'guess' | 'judge' | 'reveal' | 'done';

export interface State {
  lang: WordLang;
  names: string[];
  /** Clues each giver writes: 2 with three players, else 1. */
  perGiver: number;
  /** Draw pile, top first; each card is five words. */
  pile: string[][];
  /** The card in play (null once the game is over). */
  card: string[] | null;
  /** Numbers (1..5) already turned down on this card. */
  refused: number[];
  num: number | null;
  guesser: number;
  phase: Phase;
  /** This card's clues: in the clue phase only the writers know theirs; from review on, sorted by seat. */
  clues: Clue[];
  done: boolean[];
  guess: string | null;
  votes: (boolean | null)[];
  /** Words guessed right (the score is its length). */
  won: string[];
  /** Cards out of the game without a point (cards from the pile are lost unseen). */
  lostCount: number;
  history: Played[];
}

export type Action =
  | { type: 'pick'; num: number }
  | { type: 'clue'; words: string[] }
  | { type: 'unknown' }
  | { type: 'strike'; index: number; on: boolean }
  | { type: 'confirm' }
  | { type: 'guess'; text: string }
  | { type: 'pass' }
  | { type: 'vote'; right: boolean };

export interface ViewClue {
  seat: number;
  /** Null when this viewer may not read it (a struck clue, for the guesser). */
  text: string | null;
  auto: AutoMark;
  struck: boolean;
}

export interface View {
  lang: WordLang;
  names: string[];
  perGiver: number;
  phase: Phase;
  guesser: number;
  /** The viewer gives clues on this card (every seat but the guesser; not a spectator). */
  giver: boolean;
  /** Cards in the pile, cards won, cards lost, and which card this is (1..13). */
  pileLeft: number;
  won: string[];
  lostCount: number;
  cardNo: number;
  num: number | null;
  refused: number[];
  /** The mystery word: clue givers while the card is played, everyone at the reveal. */
  word: string | null;
  /** Who has written / confirmed / voted in the current step. */
  done: boolean[];
  /** The viewer's own clues while the others still write. */
  myClues: string[] | null;
  /** From review on: every clue for the givers; for the guesser only those left (struck ones without text, from the guess on). */
  clues: ViewClue[] | null;
  guess: string | null;
  votes: (boolean | null)[] | null;
  /** For the clue givers judging: the guess is the word with a small difference (plural, typo). */
  guessClose: boolean | null;
  canUnknown: boolean;
  history: Played[];
}

const isGiver = (s: State, seat: number) => seat >= 0 && seat < s.names.length && seat !== s.guesser;
const givers = (s: State) => s.names.map((_, i) => i).filter((i) => i !== s.guesser);

/** Mark clues that match another clue or give the word away; both strike by default. */
export function autoMarks(texts: string[], word: string): AutoMark[] {
  return texts.map((t, i) => (givesAway(t, word) ? 'word' : texts.some((o, j) => j !== i && near(t, o)) ? 'same' : null));
}

/** The next card from the pile, or the end of the game. */
function nextCard(s: State, guesser: number): State {
  const base = { ...s, refused: [], num: null, clues: [], guess: null, done: s.names.map(() => false), votes: s.names.map(() => null) };
  if (s.pile.length === 0) return { ...base, card: null, phase: 'done' };
  return { ...base, card: s.pile[0], pile: s.pile.slice(1), guesser, phase: 'pick' };
}

/** Close the card with an outcome and show it (reveal). */
function finish(s: State, outcome: Outcome): State {
  const word = s.card![s.num! - 1];
  let { pile, won, lostCount } = s;
  let lost: Played['lost'] = null;
  if (outcome === 'right') won = [...won, word];
  else {
    lostCount += 1;
    if (outcome === 'wrong') {
      if (pile.length) {
        pile = pile.slice(1);
        lostCount += 1;
        lost = 'pile';
      } else if (won.length) {
        won = won.slice(0, -1);
        lostCount += 1;
        lost = 'won';
      }
    }
  }
  const played: Played = { guesser: s.guesser, word, clues: s.clues, guess: s.guess, outcome, lost };
  return { ...s, card: null, pile, won, lostCount, phase: 'reveal', history: [...s.history, played], done: s.names.map(() => false) };
}

/** Everyone has confirmed: on to the guess, or straight to the reveal when no clue is left. */
function afterReview(s: State): State {
  if (s.clues.every((c) => c.struck)) return finish(s, 'none');
  return { ...s, phase: 'guess', done: s.names.map(() => false) };
}

function judged(s: State): State {
  const yes = s.votes.filter((v) => v === true).length;
  const no = s.votes.filter((v) => v === false).length;
  const word = s.card![s.num! - 1];
  const right = yes > no || (yes === no && near(s.guess!, word));
  return finish(s, right ? 'right' : 'wrong');
}

function wordOf(s: State): string | null {
  return s.card && s.num !== null ? s.card[s.num - 1] : null;
}

/**
 * Clues the computer writes for `word`, from the word's associations. Computer
 * givers take a different association by seat, so two of them do not cancel
 * each other (a team convention, no hidden information); a giver past the end
 * of the list writes a plain filler word rather than repeat one.
 */
const FILLER: Record<WordLang, string[]> = {
  ko: ['느낌', '생각', '기억', '모양', '소리', '추억', '장소', '사람'],
  en: ['thing', 'idea', 'feeling', 'shape', 'sound', 'memory', 'place', 'person'],
};
function botClues(s: State, seat: number, word: string, random: Random): string[] {
  const list = entryOf(s.lang, word)?.clues ?? [];
  const from = Math.max(0, givers(s).indexOf(seat)) * s.perGiver;
  const fill = FILLER[s.lang];
  const mine = Array.from({ length: s.perGiver }, (_, k) => from + k).map((i) => (i < list.length ? list[i] : fill[(i - list.length) % fill.length]));
  const out: string[] = [];
  for (const c of [...mine, ...shuffle(random, [...list, ...fill])]) if (out.length < s.perGiver && !givesAway(c, word) && !out.some((o) => near(o, c))) out.push(c);
  return out;
}

/** The computer's guess from the clues it can see: the listed word whose associations match the most clues, or a pass. */
function botGuess(s: State, random: Random): Action {
  const used = new Set(s.history.map((h) => h.word));
  const score = new Map<string, number>();
  for (const c of s.clues) if (!c.struck) for (const w of wordsFor(s.lang, c.text)) if (!used.has(w)) score.set(w, (score.get(w) ?? 0) + 1);
  const bestScore = Math.max(0, ...score.values());
  const best = [...score].filter(([, n]) => n === bestScore).map(([w]) => w);
  // A wrong guess costs a second card, so guess only on a clear favourite.
  if (bestScore === 0 || (best.length > 1 && (bestScore < 2 || best.length > 2))) return { type: 'pass' };
  return { type: 'guess', text: pick(random, best) };
}

const engine: GameEngine<State, Action, View, Options> = {
  id: 'justone',
  minPlayers: 3,
  maxPlayers: 7,
  options: {
    defaults: { words: 'ko' },
    sanitize: (raw, prev) => {
      const w = (raw as Partial<Options> | null)?.words;
      return { words: w === 'ko' || w === 'en' ? w : prev.words };
    },
  },

  setup(players, options, ctx) {
    const list = shuffle(ctx.random, WORDS[options.words]).slice(0, CARDS * WORDS_PER_CARD);
    const pile = Array.from({ length: CARDS }, (_, i) => list.slice(i * WORDS_PER_CARD, (i + 1) * WORDS_PER_CARD).map((e) => e.word));
    const n = players.length;
    const s: State = {
      lang: options.words,
      names: players.map((p) => p.name),
      perGiver: n === 3 ? 2 : 1,
      pile,
      card: null,
      refused: [],
      num: null,
      guesser: 0,
      phase: 'pick',
      clues: [],
      done: Array(n).fill(false),
      guess: null,
      votes: Array(n).fill(null),
      won: [],
      lostCount: 0,
      history: [],
    };
    return nextCard(s, randomInt(ctx.random, n));
  },

  pending(s) {
    switch (s.phase) {
      case 'pick':
      case 'guess':
        return [s.guesser];
      case 'clue':
      case 'review':
        return givers(s).filter((i) => !s.done[i]);
      case 'judge':
        return givers(s).filter((i) => s.votes[i] === null);
      default:
        return [];
    }
  },

  act(s, seat, action) {
    const a = action as Record<string, unknown> | null;
    if (!a || typeof a !== 'object' || typeof a.type !== 'string') return err('bad-action');
    const guesser = seat === s.guesser;
    switch (a.type) {
      case 'pick': {
        if (s.phase !== 'pick' || !guesser) return err('not-now');
        const num = a.num;
        if (typeof num !== 'number' || !Number.isInteger(num) || num < 1 || num > WORDS_PER_CARD) return err('bad-action');
        if (s.refused.includes(num)) return err('number-refused');
        return ok({ ...s, num, phase: 'clue', clues: [], done: s.names.map(() => false) });
      }
      case 'clue': {
        if (s.phase !== 'clue' || !isGiver(s, seat) || s.done[seat]) return err('not-now');
        if (!Array.isArray(a.words) || a.words.length !== s.perGiver) return err('bad-action');
        const words = a.words.map((w) => cleanText(w, MAX_CLUE));
        if (words.some((w) => !w || !fold(w))) return err('clue-empty');
        if (words.some((w) => /\s/.test(w))) return err('one-word');
        if (words.length === 2 && near(words[0], words[1])) return err('clue-twice');
        const clues = [...s.clues, ...words.map((text) => ({ seat, text, auto: null, struck: false }))];
        const done = s.done.map((d, i) => d || i === seat);
        const next = { ...s, clues, done };
        if (givers(s).some((i) => !done[i])) return ok(next);
        // Everyone has written: mark matches and open the review.
        const sorted = [...clues].sort((x, y) => x.seat - y.seat);
        const marks = autoMarks(
          sorted.map((c) => c.text),
          wordOf(s)!,
        );
        return ok({ ...next, phase: 'review', clues: sorted.map((c, i) => ({ ...c, auto: marks[i], struck: marks[i] !== null })), done: s.names.map(() => false) });
      }
      case 'unknown': {
        if (s.phase !== 'clue' || !isGiver(s, seat) || s.done[seat]) return err('not-now');
        if (s.refused.length + 1 >= WORDS_PER_CARD) return err('last-number');
        return ok({ ...s, refused: [...s.refused, s.num!], num: null, phase: 'pick', clues: [], done: s.names.map(() => false) });
      }
      case 'strike': {
        if (s.phase !== 'review' || !isGiver(s, seat) || s.done[seat]) return err('not-now');
        const { index, on } = a;
        if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= s.clues.length || typeof on !== 'boolean') return err('bad-action');
        return ok({ ...s, clues: s.clues.map((c, i) => (i === index ? { ...c, struck: on } : c)) });
      }
      case 'confirm': {
        if (s.phase !== 'review' || !isGiver(s, seat) || s.done[seat]) return err('not-now');
        const done = s.done.map((d, i) => d || i === seat);
        const next = { ...s, done };
        return ok(givers(s).every((i) => done[i]) ? afterReview(next) : next);
      }
      case 'guess': {
        if (s.phase !== 'guess' || !guesser) return err('not-now');
        const text = cleanText(a.text, MAX_GUESS);
        if (!fold(text)) return err('guess-empty');
        const next = { ...s, guess: text };
        // The exact word needs no judging; anything else goes to the clue givers.
        if (fold(text) === fold(wordOf(s)!)) return ok(finish(next, 'right'));
        return ok({ ...next, phase: 'judge', votes: s.names.map(() => null) });
      }
      case 'pass': {
        if (s.phase !== 'guess' || !guesser) return err('not-now');
        return ok(finish(s, 'pass'));
      }
      case 'vote': {
        if (s.phase !== 'judge' || !isGiver(s, seat) || s.votes[seat] !== null) return err('not-now');
        if (typeof a.right !== 'boolean') return err('bad-action');
        const votes = s.votes.map((v, i) => (i === seat ? (a.right as boolean) : v));
        const next = { ...s, votes };
        return ok(givers(s).every((i) => votes[i] !== null) ? judged(next) : next);
      }
      default:
        return err('bad-action');
    }
  },

  autoStep: {
    // Everyone sees how the card went, then the next player clockwise guesses.
    delay: (s) => (s.phase === 'reveal' ? 2000 : null),
    run: (s) => nextCard(s, (s.guesser + 1) % s.names.length),
  },

  view(s, seat) {
    const giver = isGiver(s, seat);
    const over = s.phase === 'reveal' || s.phase === 'done';
    const word = over ? (s.history.at(-1)?.word ?? null) : giver ? wordOf(s) : null;
    const seen = s.phase === 'review' || s.phase === 'guess' || s.phase === 'judge';
    let clues: ViewClue[] | null = null;
    if (seen && giver) clues = s.clues.map((c) => ({ ...c }));
    else if ((s.phase === 'guess' || s.phase === 'judge') && !giver)
      clues = s.clues.map((c) => ({ seat: c.seat, text: c.struck ? null : c.text, auto: null, struck: c.struck }));
    return {
      lang: s.lang,
      names: s.names,
      perGiver: s.perGiver,
      phase: s.phase,
      guesser: s.guesser,
      giver,
      pileLeft: s.pile.length,
      won: [...s.won],
      lostCount: s.lostCount,
      cardNo: Math.min(CARDS, s.won.length + s.lostCount + (s.phase === 'reveal' || s.phase === 'done' ? 0 : 1)),
      num: s.num,
      refused: [...s.refused],
      word,
      done: s.phase === 'judge' ? s.votes.map((v) => v !== null) : [...s.done],
      myClues: s.phase === 'clue' && giver && s.done[seat] ? s.clues.filter((c) => c.seat === seat).map((c) => c.text) : null,
      clues,
      guess: s.phase === 'judge' ? s.guess : null,
      votes: s.phase === 'judge' ? [...s.votes] : null,
      guessClose: s.phase === 'judge' && giver ? near(s.guess!, wordOf(s)!) : null,
      canUnknown: s.phase === 'clue' && giver && !s.done[seat] && s.refused.length + 1 < WORDS_PER_CARD,
      history: s.history,
    };
  },

  bot(s, seat, ctx) {
    switch (s.phase) {
      case 'pick': {
        const free = [1, 2, 3, 4, 5].filter((n) => !s.refused.includes(n));
        return { type: 'pick', num: pick(ctx.random, free) };
      }
      case 'clue':
        return { type: 'clue', words: botClues(s, seat, wordOf(s)!, ctx.random) };
      case 'review':
        return { type: 'confirm' };
      case 'guess':
        return botGuess(s, ctx.random);
      case 'judge':
        return { type: 'vote', right: near(s.guess!, wordOf(s)!) };
      default:
        return { type: 'confirm' };
    }
  },

  legalActions(s, seat) {
    if (!engine.pending(s).includes(seat)) return [];
    const word = wordOf(s);
    switch (s.phase) {
      case 'pick':
        return [1, 2, 3, 4, 5].filter((n) => !s.refused.includes(n)).map((num) => ({ type: 'pick' as const, num }));
      case 'clue': {
        const pair = (a: string, b: string) => (s.perGiver === 2 ? [a, b] : [a]);
        const out: Action[] = [
          { type: 'clue', words: pair('same', 'other') },
          { type: 'clue', words: pair(word!, 'twin') },
          { type: 'clue', words: pair(`c${seat}`, `d${seat}`) },
        ];
        if (s.refused.length + 1 < WORDS_PER_CARD) out.push({ type: 'unknown' });
        return out;
      }
      case 'review':
        return [{ type: 'confirm' }, ...s.clues.map((c, index) => ({ type: 'strike' as const, index, on: !c.struck }))];
      case 'guess':
        return [{ type: 'guess', text: word! }, { type: 'guess', text: `${word}s` }, { type: 'guess', text: 'nope' }, { type: 'pass' }];
      case 'judge':
        return [
          { type: 'vote', right: true },
          { type: 'vote', right: false },
        ];
      default:
        return [];
    }
  },

  result(s): GameResult | null {
    if (s.phase !== 'done') return null;
    // Cooperative: everyone shares the team's score and the same place; the results read the score and its rating.
    const score = s.won.length;
    return {
      standings: s.names.map((_, seat) => ({ seat, rank: 1, score })),
      scoreLabel: 'justone.score',
      outcome: { kind: 'coop', title: 'justone.outcome', detail: ratingKey(score), params: { score, total: CARDS } },
    };
  },

  check(s) {
    const inPlay = s.card ? 1 : 0;
    if (s.pile.length + inPlay + s.won.length + s.lostCount !== CARDS) return `cards should add up to ${CARDS}`;
    if ([...s.pile, ...(s.card ? [s.card] : [])].some((c) => c.length !== WORDS_PER_CARD)) return 'every card has five words';
    if (s.phase === 'done' && (s.card || s.pile.length)) return 'the game ended with cards left';
    if (s.phase !== 'done' && s.phase !== 'reveal' && !s.card) return 'no card in play';
    if (s.guesser < 0 || s.guesser >= s.names.length) return 'guesser is not a seat';
    if (s.done[s.guesser] || s.votes[s.guesser] !== null) return 'the guesser took part in a clue step';
    if (['clue', 'review', 'guess', 'judge'].includes(s.phase) && s.num === null) return 'no number chosen';
    if (s.num !== null && s.refused.includes(s.num)) return 'a refused number is in play';
    if (s.phase === 'clue' && s.clues.length !== s.done.filter(Boolean).length * s.perGiver) return 'clue count does not match who has written';
    if (['review', 'guess', 'judge'].includes(s.phase) && s.clues.length !== (s.names.length - 1) * s.perGiver) return 'every giver should have written';
    if ((s.phase === 'guess' || s.phase === 'judge') && s.clues.every((c) => c.struck)) return 'the guesser must have a clue';
    if (s.history.filter((h) => h.outcome === 'right').length - s.history.filter((h) => h.lost === 'won').length !== s.won.length) return 'won cards do not match the history';
    if (new Set(s.won).size !== s.won.length) return 'a word was won twice';
    return null;
  },
};

export default engine;
