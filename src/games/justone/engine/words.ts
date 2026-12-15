/**
 * The built-in word lists and the associations the computer player uses.
 * DOM-free.
 */
import { fold, givesAway } from './match.ts';
import { EN } from './words-en.ts';
import { KO } from './words-ko.ts';

export type WordLang = 'ko' | 'en';

export interface Entry {
  word: string;
  /** Clues the computer may write for this word (none of them gives the word away). */
  clues: string[];
}

function parse(text: string): Entry[] {
  const seen = new Set<string>();
  const out: Entry[] = [];
  for (const line of text.split('\n')) {
    const [word, rest] = line.split(':').map((x) => x?.trim());
    if (!word || !rest || seen.has(fold(word))) continue;
    seen.add(fold(word));
    const clues = [...new Set(rest.split(',').map((c) => c.trim()))].filter((c) => c && !/\s/.test(c) && !givesAway(c, word));
    if (clues.length >= 2) out.push({ word, clues });
  }
  return out;
}

export const WORDS: Record<WordLang, Entry[]> = { ko: parse(KO), en: parse(EN) };

const index: Record<WordLang, Map<string, Entry>> = {
  ko: new Map(WORDS.ko.map((e) => [e.word, e])),
  en: new Map(WORDS.en.map((e) => [e.word, e])),
};

export const entryOf = (lang: WordLang, word: string): Entry | undefined => index[lang].get(word);
