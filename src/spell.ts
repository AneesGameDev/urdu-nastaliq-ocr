// Mends Urdu words that were read wrong. A word the list does not know, or hardly, is compared with the known words one
// or two letters away; one of those takes its place only if the print itself (the reader's own chances, letter by letter)
// allows it. Tried on 400 unseen lines: 31 words mended, none spoiled.
import type { WordList } from './spaces';

/** The reader's answer for a line: for each step, the natural logarithm of each class's chance (0 is "nothing", then the letters). */
export interface Chances {
  log: Float32Array;
  classes: number;
}

const bit = (c: string) => 1 << (c.charCodeAt(0) % 31);
const letterSet = (w: string) => {
  let m = 0;
  for (const c of w) m |= bit(c);
  return m;
};
const count = (x: number) => {
  let n = 0;
  for (; x; x &= x - 1) n++;
  return n;
};

/** Whether two words are at most `k` letters added, dropped or changed apart. */
function close(a: string, b: string, k: number): boolean {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let least = i;
    for (let j = 1; j <= b.length; j++) {
      const v = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      cur.push(v);
      least = Math.min(least, v);
    }
    if (least > k) return false;
    prev = cur;
  }
  return prev[b.length]! <= k;
}

const add = (a: number, b: number) => {
  const m = Math.max(a, b);
  return m === -Infinity ? m : m + Math.log1p(Math.exp(Math.min(a, b) - m));
};

/** The chance (as a logarithm) that steps `from` to `to` say exactly these classes, with nothing or spaces between. */
export function chanceOf(c: Chances, from: number, to: number, seq: number[], space: number): number {
  const states = [0];
  for (const k of seq) states.push(k, 0);
  const n = states.length;
  const at = (t: number, k: number) => {
    const row = t * c.classes;
    return k ? c.log[row + k]! : add(c.log[row]!, c.log[row + space]!);
  };
  let now = new Float64Array(n).fill(-Infinity);
  let next = new Float64Array(n);
  now[0] = at(from, 0);
  if (n > 1) now[1] = at(from, states[1]!);
  for (let t = from + 1; t < to; t++) {
    const gap = at(t, 0);
    for (let i = 0; i < n; i++) {
      let v = now[i]!;
      if (i) v = add(v, now[i - 1]!);
      if (i > 1 && states[i] && states[i] !== states[i - 2]) v = add(v, now[i - 2]!);
      next[i] = v + (states[i] ? at(t, states[i]!) : gap);
    }
    [now, next] = [next, now];
  }
  return n > 1 ? add(now[n - 1]!, now[n - 2]!) : now[0]!;
}

/** Words rarer than this (as the logarithm of their share of all words) may be a misreading of another. */
const RARE = -12;
/** How much a known word speaks for itself. */
const likely = (share: number) => Math.min(0, share + 7);

export class Speller {
  private byLength: { word: string; set: number }[][] = [];
  private seen = new Map<string, string[]>();
  private classOf = new Map<string, number>();

  constructor(private words: WordList, chars: string[]) {
    chars.forEach((c, i) => this.classOf.set(c, i + 1));
    for (const word of words.keys()) (this.byLength[word.length] ??= []).push({ word, set: letterSet(word) });
  }

  private near(word: string): string[] {
    let out = this.seen.get(word);
    if (out) return out;
    out = [];
    const k = word.length < 5 ? 1 : 2;
    const set = letterSet(word);
    for (let n = word.length - k; n <= word.length + k; n++)
      for (const x of this.byLength[n] ?? []) if (count(x.set ^ set) <= 2 * k && close(word, x.word, k)) out.push(x.word);
    this.seen.set(word, out);
    return out;
  }

  /** The word that was probably printed, where `word` was read between two steps. */
  mend(word: string, c: Chances, from: number, to: number): string {
    if (word.length < 2 || to <= from || this.sure(word)) return word;
    const others = this.near(word);
    if (!others.length) return word;
    const says = this.sayer(c, from, to);
    return this.best(word, says(word) + this.worth(word) + 1, others, says);
  }

  /** How much a word speaks for itself (a logarithm: 0 for a common word, less for a rare one, much less for an unknown one). */
  worth(word: string): number {
    const known = this.words.get(word);
    return known === undefined ? -5 - word.length : likely(known);
  }

  /** Whether the list knows a word well enough to leave it alone. */
  sure(word: string): boolean {
    return (this.words.get(word) ?? -Infinity) > RARE;
  }

  /** Two "words" with hardly a gap between them may be one that was misread: that one, or null. `space` is the chance of the gap. */
  join(a: string, b: string, space: number, c: Chances, from: number, to: number): string | null {
    const x = this.words.get(a);
    const y = this.words.get(b);
    const word = a + b;
    if (word.length < 4 || x === undefined || y === undefined || to <= from) return null;
    const others = this.near(word);
    if (!others.length) return null;
    const says = this.sayer(c, from, to);
    const is = this.best(word, says(word) + likely(x) + likely(y) + Math.log(space + 0.003) + 1, others, says);
    return is === word ? null : is;
  }

  /** The letters of a word run from right to left, the steps from left to right. */
  private sayer(c: Chances, from: number, to: number): (w: string) => number {
    const space = this.classOf.get(' ') ?? 0;
    return (w) => chanceOf(c, from, to, [...w].reverse().map((x) => this.classOf.get(x) ?? 0), space);
  }

  private best(word: string, score: number, others: string[], says: (w: string) => number): string {
    let best = word;
    for (const w of others) {
      const common = likely(this.words.get(w)!);
      if (w === word || common <= score) continue;
      const s = says(w) + common;
      if (s > score) {
        best = w;
        score = s;
      }
    }
    return best;
  }
}
