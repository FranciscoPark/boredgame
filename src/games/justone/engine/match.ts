/**
 * Comparing typed words: the automatic part of "identical clues cancel".
 * Near-identical means the same word after folding case, spacing and marks,
 * a plural or other simple ending (English -s/-es/-ies/-ed/-ing, Korean
 * particles such as 들, 은, 는, 이, 가, 을, 를), or one small typo in a longer
 * word. The clue givers see the result as a suggestion and can change it.
 *
 * DOM-free.
 */

/** Lower case, width-folded, letters and digits only. */
export function fold(raw: string): string {
  return raw
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
}

const HANGUL = /[가-힣]/;
const LATIN = /^[a-z]+$/;
/** Korean endings that do not change the word, longest first. */
const KO_ENDINGS = ['스러운', '적인', '하다', '하기', '으로', '들', '은', '는', '이', '가', '을', '를', '의', '에', '도', '와', '과', '로', '적'];

/** The word with simple endings taken off (see the file comment). */
export function stem(raw: string): string {
  let w = fold(raw);
  if (LATIN.test(w)) {
    if (w.length > 4 && w.endsWith('ies')) w = `${w.slice(0, -3)}y`;
    else if (w.length > 4 && /(s|x|z|ch|sh)es$/.test(w)) w = w.slice(0, -2);
    else if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1);
    if (w.length > 5 && w.endsWith('ing')) w = w.slice(0, -3);
    else if (w.length > 4 && w.endsWith('ed')) w = w.slice(0, -2);
    if (w.length > 3 && /([b-df-hj-np-tv-z])\1$/.test(w)) w = w.slice(0, -1);
    if (w.length > 3 && w.endsWith('e')) w = w.slice(0, -1);
    return w;
  }
  if (HANGUL.test(w)) {
    for (let round = 0; round < 2; round++) {
      const end = KO_ENDINGS.find((e) => w.endsWith(e) && w.length - e.length >= 2);
      if (!end) break;
      w = w.slice(0, -end.length);
    }
  }
  return w;
}

/** Hangul syllables split into their letters, so one wrong letter is one edit. */
function letters(w: string): string[] {
  const out: string[] = [];
  for (const ch of w) {
    const c = ch.charCodeAt(0) - 0xac00;
    if (c >= 0 && c < 11172) {
      out.push(`L${Math.floor(c / 588)}`, `V${Math.floor((c % 588) / 28)}`);
      if (c % 28) out.push(`T${c % 28}`);
    } else out.push(ch);
  }
  return out;
}

/** Edit distance, stopping early past `limit`. */
function distance(a: string[], b: string[], limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur.push(Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)));
    prev = cur;
  }
  return prev[b.length];
}

/** Two words a player would call the same clue. */
export function near(a: string, b: string): boolean {
  const fa = fold(a);
  const fb = fold(b);
  if (!fa || !fb) return false;
  if (fa === fb || stem(a) === stem(b)) return true;
  const la = letters(fa);
  const lb = letters(fb);
  // One small slip in a longer word: "elephent" for "elephant", "고얀이" for "고양이".
  return Math.min(la.length, lb.length) >= 6 && distance(la, lb, 1) <= 1;
}

/** A clue too close to the mystery word: the same word in another form, or a word containing it (or contained in it). */
export function givesAway(clue: string, word: string): boolean {
  if (near(clue, word)) return true;
  const c = fold(clue);
  const w = fold(word);
  // In Korean a single syllable is already a word (뇌 in 두뇌); a clue hidden inside the word needs two.
  const ko = HANGUL.test(w);
  return (c.includes(w) && w.length >= (ko ? 1 : 3)) || (w.includes(c) && c.length >= (ko ? 2 : 3));
}
