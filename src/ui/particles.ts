/**
 * Korean particles that depend on the word before them (이/가, 을/를, 은/는, ...).
 *
 * Korean text writes the pair the usual way, `{card}을(를)`, `{space}(으)로`, `“{guess}”(이)라고`, and
 * `translate` resolves each pair once the values are filled in, from the sound the text ends on just
 * before it. So a text never needs to know what will go into its slot, and a fixed word can use the
 * same notation or simply the right particle.
 *
 * Pairs resolved (form after a final consonant first, form after a vowel second):
 *   이(가) 을(를) 은(는) 과(와) 아(야) 이에요(예요), in either order;
 *   (으)로… : 으로 after a consonant, 로 after a vowel or ㄹ (로, 로서, 로써, 로부터 …);
 *   (이)…   : 이… after a consonant, … after a vowel (이라고/라고, 이나/나, 이랑/랑, 이야/야 …),
 *             with 에요 → 예요, 었 → 였 after a vowel (이에요/예요, 이었어요/였어요).
 *
 * How the word before is read:
 *   Hangul       by its last syllable's final consonant (ㄹ counts as a vowel for (으)로).
 *   Numbers      as read aloud, by the last word: 22 → 이, 50 → 십, 100 → 백, 1,500 → 백, 10000 → 만,
 *                0 → 영; thousands separators are ignored, a decimal is read digit by digit.
 *   Latin        a single letter or an all-capital word (HKG, AB3K) by the English letter name of its
 *                last letter: L 엘 and R 알 end in ㄹ, M 엠 and N 엔 in a consonant, every other letter
 *                name in a vowel. Any other word by its spelling: ending in l (or l + silent e) → ㄹ;
 *                in m, n, ng, ck (or m/n + silent e) → consonant; anything else → vowel
 *                (Robo, Dana, Theo → vowel; Jun, Sam, iPhone → consonant; Paul, Kyle → ㄹ).
 *   Closing brackets, quotes, emoji, spaces and other symbols after the word are looked past (% reads 퍼센트).
 *   Anything else (nothing before, other scripts): the consonant form, which reads acceptably either way.
 */

type Ending = 'vowel' | 'rieul' | 'consonant';

/** Written pair → [after a consonant, after a vowel]. */
const PAIRS: Record<string, [string, string]> = {};
for (const [c, v] of [['이', '가'], ['을', '를'], ['은', '는'], ['과', '와'], ['아', '야'], ['이에요', '예요']] as const) {
  PAIRS[`${c}(${v})`] = [c, v];
  PAIRS[`${v}(${c})`] = [c, v];
}

const escape = (s: string) => s.replace(/[()]/g, '\\$&');
// Longer spellings first so 이에요(예요) is not taken as 이 + something.
const PAIR_RE = Object.keys(PAIRS).sort((a, b) => b.length - a.length).map(escape).join('|');
const PARTICLE_RE = new RegExp(`(${PAIR_RE})|\\(으\\)로|\\(이\\)([가-힣])`, 'g');

const HANGUL_FIRST = 0xac00;
const HANGUL_LAST = 0xd7a3;
const RIEUL_FINAL = 8;

/** The last spoken digit word for a digit 0–9: 영 일 이 삼 사 오 육 칠 팔 구. */
const DIGIT: Ending[] = ['consonant', 'rieul', 'vowel', 'consonant', 'vowel', 'vowel', 'consonant', 'rieul', 'rieul', 'vowel'];
/** 만 억 조 경: the word a number ends on when its last four-digit group is all zeros. */
const MYRIAD: Ending[] = ['consonant', 'consonant', 'vowel', 'consonant'];

function numberEnding(digits: string, decimal: boolean): Ending {
  const last = Number(digits[digits.length - 1]);
  if (decimal || last !== 0) return DIGIT[last];
  const zeros = digits.length - digits.replace(/0+$/, '').length;
  if (zeros === digits.length) return DIGIT[0]; // 0, 00 → 영
  if (zeros >= 4) return MYRIAD[Math.min(Math.floor(zeros / 4), MYRIAD.length) - 1]; // 10000 만, 10^8 억 …
  return 'consonant'; // 십 백 천
}

/** L 엘, R 알 → ㄹ; M 엠, N 엔 → consonant; every other letter name ends in a vowel. */
function letterEnding(letter: string): Ending {
  const l = letter.toUpperCase();
  return l === 'L' || l === 'R' ? 'rieul' : l === 'M' || l === 'N' ? 'consonant' : 'vowel';
}

function wordEnding(word: string): Ending {
  if (word.length === 1 || word === word.toUpperCase()) return letterEnding(word[word.length - 1]);
  const w = word.toLowerCase().replace(/([^aeiouy])e$/, '$1'); // silent e: Kyle, Jane, Anne
  if (/l$/.test(w)) return 'rieul';
  if (/(m|n|ng|ck)$/.test(w)) return 'consonant';
  return 'vowel';
}

/** How the text before a particle ends when read aloud, or null when it cannot be told. */
export function endingOf(before: string): Ending | null {
  const chars = Array.from(before);
  let i = chars.length - 1;
  // Look past closing brackets, quotes, emoji, spaces and other marks.
  while (i >= 0 && !/[\p{L}\p{N}%]/u.test(chars[i])) i--;
  if (i < 0) return null;
  const c = chars[i];
  if (c === '%') return 'vowel'; // 퍼센트
  const code = c.codePointAt(0)!;
  if (code >= HANGUL_FIRST && code <= HANGUL_LAST) {
    const final = (code - HANGUL_FIRST) % 28;
    return final === 0 ? 'vowel' : final === RIEUL_FINAL ? 'rieul' : 'consonant';
  }
  if (code >= 0x3131 && code <= 0x314e) return c === 'ㄹ' ? 'rieul' : 'consonant'; // ㄱ…ㅎ on their own
  if (code >= 0x314f && code <= 0x3163) return 'vowel'; // ㅏ…ㅣ on their own
  if (/[0-9]/.test(c)) {
    let j = i;
    while (j > 0 && /[0-9,]/.test(chars[j - 1])) j--;
    const decimal = j > 1 && chars[j - 1] === '.' && /[0-9]/.test(chars[j - 2]);
    return numberEnding(chars.slice(j, i + 1).join('').replace(/,/g, ''), decimal);
  }
  if (/[A-Za-z]/.test(c)) {
    let j = i;
    while (j > 0 && /[A-Za-z]/.test(chars[j - 1])) j--;
    return wordEnding(chars.slice(j, i + 1).join(''));
  }
  return null;
}

/** Resolve every particle pair in a finished Korean text to the form its preceding word takes. */
export function resolveParticles(text: string): string {
  if (!text.includes('(')) return text;
  return text.replace(PARTICLE_RE, (_match: string, pair: string | undefined, after: string | undefined, offset: number) => {
    const end = endingOf(text.slice(0, offset));
    const vowel = end === 'vowel';
    if (pair) return PAIRS[pair][vowel ? 1 : 0];
    if (after === undefined) return vowel || end === 'rieul' ? '로' : '으로'; // (으)로: ㄹ takes 로
    if (!vowel) return `이${after}`;
    return after === '에' ? '예' : after === '었' ? '였' : after;
  });
}
