// Puts the spaces between Urdu words right. Nastaliq print hardly shows them, so the reader misses some and imagines
// others; a list of the 40,000 commonest words (model/words.txt) settles where one word ends.

export type WordList = Map<string, number>;

/** One line per group of equally common words: how rare they are, then each word as a digit (letters shared with the word before) and the rest. */
export function parseWords(text: string): WordList {
  const out: WordList = new Map();
  for (const line of text.split('\n')) {
    const at = line.indexOf(':');
    if (at < 0) continue;
    const rare = -Number(line.slice(0, at));
    let word = '';
    for (const m of line.slice(at + 1).matchAll(/([0-9a-z])([^0-9a-z]*)/g)) {
      word = word.slice(0, parseInt(m[1]!, 36)) + m[2]!;
      out.set(word, rare);
    }
  }
  return out;
}

/** A letter of the line; `space` is how sure the reader was of a space before it (0 to 1), `had` whether it put one. */
export interface Spaced {
  c: string;
  space: number;
  had: boolean;
}

export const URDU_LETTER = /[\u0621-\u064A\u0671-\u06D3\u06D5]|\u0654|\u0670/;
const DIGIT = /[0-9\u06F0-\u06F9]/;
const LONGEST = 18;

/** For letters in reading order: whether each one has a space before it. */
export function spacesOf(letters: Spaced[], words: WordList): boolean[] {
  const out = letters.map((l) => l.had);
  for (let i = 0; i < letters.length; ) {
    if (!URDU_LETTER.test(letters[i]!.c)) {
      i++;
      continue;
    }
    let j = i;
    while (j < letters.length && URDU_LETTER.test(letters[j]!.c)) j++;
    const n = j - i;
    // The likeliest way to cut letters i to j into words: best[k] is the likelihood of the first k, from[k] where the last of those words starts.
    const best = new Float64Array(n + 1).fill(-Infinity);
    const from = new Int32Array(n + 1);
    best[0] = 0;
    for (let b = 1; b <= n; b++) {
      let word = '';
      let joined = 0;
      let seam = false;
      for (let a = b - 1; a >= 0 && b - a <= LONGEST; a--) {
        word = letters[i + a]!.c + word;
        if (a + 1 < b) {
          joined += Math.log(1.003 - letters[i + a + 1]!.space);
          seam ||= letters[i + a + 1]!.had;
        }
        const rare = words.get(word);
        // An unknown word (a name, say) is fine, but never a reason to close up a space.
        if (rare === undefined && seam) continue;
        const s = best[a]! + joined + (rare === undefined ? -5 - word.length : Math.min(0, rare + 7)) + (a ? Math.log(letters[i + a]!.space + 0.003) : 0);
        if (s > best[b]!) {
          best[b] = s;
          from[b] = a;
        }
      }
    }
    if (best[n]! > -Infinity) {
      for (let k = i + 1; k < j; k++) out[k] = false;
      for (let b = n; b > 0; b = from[b]!) if (from[b]!) out[i + from[b]!] = true;
    }
    i = j;
  }
  // A number stands apart from the word before it.
  for (let i = 1; i < letters.length; i++) if (DIGIT.test(letters[i]!.c) && URDU_LETTER.test(letters[i - 1]!.c)) out[i] = true;
  // A full stop or comma sits against the word before it, with the space after.
  for (let i = 1; i < letters.length; i++) {
    if (!/[\u060C\u06D4\u061B\u061F]/.test(letters[i]!.c) || !out[i]) continue;
    out[i] = false;
    if (i + 1 < letters.length && /\p{L}/u.test(letters[i + 1]!.c)) out[i + 1] = true;
  }
  return out;
}
