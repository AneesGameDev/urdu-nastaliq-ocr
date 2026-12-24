// The Urdu reader gives the letters of a line from left to right, as they are seen. Here they go back into reading order.

const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/;
const DIGIT = /[0-9\u0660-\u0669\u06f0-\u06f9]/;
const LATIN = /[A-Za-z\u00c0-\u024f]/;
const PAIR: Record<string, string> = { '(': ')', ')': '(', '[': ']', ']': '[', '{': '}', '}': '{', '<': '>', '>': '<' };

const isRtlLetter = (c: string) => RTL.test(c) && !DIGIT.test(c) && !/[\u060c\u061b\u061f\u06d4\u066a-\u066c]/.test(c);

/** Positions of `seen` (left to right) in reading order, with the character to write for each. */
export function readingIndexes(seen: string[], rtl = true): { at: number; c: string }[] {
  const n = seen.length;
  if (!rtl) return seen.map((c, at) => ({ at, c }));
  // Mark the stretches that run left to right: words in Latin letters and numbers.
  const run = new Int32Array(n).fill(-1);
  let id = 0;
  let i = 0;
  while (i < n) {
    const c = seen[i]!;
    if (!LATIN.test(c) && !DIGIT.test(c)) {
      i++;
      continue;
    }
    let last = i;
    let latin = LATIN.test(c);
    let j = i + 1;
    let gap = '';
    while (j < n) {
      const d = seen[j]!;
      if (isRtlLetter(d) || /[\u060c\u061b\u061f\u06d4]/.test(d)) break;
      if (LATIN.test(d) || DIGIT.test(d)) {
        // Latin words carry on over spaces and marks. Numbers only over a single mark such as 12-08 or 3.5.
        const glued = gap === '' || (gap.length === 1 && /[-+/:.,]/.test(gap));
        if (!glued && !latin) break;
        if (LATIN.test(d)) latin = true;
        last = j;
        gap = '';
      } else gap += d;
      j++;
    }
    let a = i;
    let b = last;
    if (b + 1 < n && seen[b + 1] === '%') b++;
    else if (a > 0 && seen[a - 1] === '%' && run[a - 1] === -1) a--;
    for (let k = a; k <= b; k++) run[k] = id;
    id++;
    i = b + 1;
  }
  const out: { at: number; c: string }[] = [];
  let k = n - 1;
  while (k >= 0) {
    if (run[k] === -1) {
      out.push({ at: k, c: PAIR[seen[k]!] ?? seen[k]! });
      k--;
    } else {
      let s = k;
      while (s > 0 && run[s - 1] === run[k]) s--;
      // A percent sign set before its number is still read after it.
      const sign = seen[s] === '%' ? 1 : 0;
      for (let m = s + sign; m <= k; m++) out.push({ at: m, c: seen[m]! });
      if (sign) out.push({ at: s, c: '%' });
      k = s - 1;
    }
  }
  return out;
}
