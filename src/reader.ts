// A line finder and a line reader trained for Nastaliq, the slanting style Urdu is printed in. The reading is shared
// between a few workers where the platform has them.
import { bands, finderInput, lineInput, readingOrder, rejoin, SHAPES, shrink, withoutGrain, type Band, type Grey } from './lines';
import { readingIndexes } from './bidi';
import { modelHeader, Nets, type LineRead as Read } from './nets';
import { spacesOf, URDU_LETTER, type WordList } from './spaces';
import { Speller } from './spell';
import type { PreparedPage } from './prepare';

/** A word in page pixels. */
export interface RawWord {
  text: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  confidence: number;
}

export interface UrduFiles {
  module: WebAssembly.Module;
  /** The line reader. */
  model: ArrayBuffer;
  /** The line finder. */
  finder: ArrayBuffer;
  /** The commonest words. */
  words: WordList;
}

/** A module worker beside this file. From another site (a CDN) it has to be started through a small script of our own. */
function startWorker(): Worker {
  const url = new URL('./worker.js', import.meta.url);
  if (typeof location === 'undefined' || url.origin === location.origin) return new Worker(url, { type: 'module', name: 'urdu-ocr' });
  const script = URL.createObjectURL(new Blob([`import ${JSON.stringify(url.href)};`], { type: 'text/javascript' }));
  const w = new Worker(script, { type: 'module', name: 'urdu-ocr' });
  setTimeout(() => URL.revokeObjectURL(script), 60_000);
  return w;
}

/** A few workers that read lines. Falls back to reading here when a worker cannot start. */
class Readers {
  private workers: Worker[] = [];
  private waiting = new Map<number, (r: Read | null) => void>();
  private next = 0;
  private local: Nets | null = null;

  constructor(private files: UrduFiles, count: number) {
    for (let i = 0; i < count; i++) {
      try {
        const w = startWorker();
        w.onmessage = (e: MessageEvent<{ id: number } & Partial<Read>>) => {
          const done = this.waiting.get(e.data.id);
          this.waiting.delete(e.data.id);
          const { best, prob, log, classes } = e.data;
          done?.(best && prob && log && classes ? { best, prob, log, classes } : null);
        };
        w.onerror = (e) => {
          e.preventDefault();
          this.drop(w);
        };
        w.postMessage({ module: files.module, model: files.model });
        this.workers.push(w);
      } catch {
        break;
      }
    }
  }

  private drop(w: Worker) {
    this.workers = this.workers.filter((x) => x !== w);
    w.terminate();
    // Whatever it was doing is read again elsewhere.
    for (const done of this.waiting.values()) done(null);
    this.waiting.clear();
  }

  private here(px: Float32Array, w: number): Read {
    this.local ??= new Nets(this.files.module, this.files.model);
    return this.local.read(px, w);
  }

  /** Reads every line, the long ones first so no worker is left with one at the end. */
  async readAll(lines: { px: Float32Array; w: number }[], onEach?: (done: number) => void): Promise<Read[]> {
    const out: Read[] = [];
    const queue = lines.map((_, i) => i).sort((a, b) => lines[b]!.w - lines[a]!.w);
    let done = 0;
    const lane = async (w: Worker | null) => {
      for (;;) {
        const i = queue.shift();
        if (i === undefined) return;
        const l = lines[i]!;
        let r: Read | null = null;
        if (w && this.workers.includes(w)) {
          const id = this.next++;
          r = await new Promise<Read | null>((resolve) => {
            // A line takes milliseconds; a worker silent for this long is stuck.
            const t = setTimeout(() => this.waiting.has(id) && this.drop(w), 30_000);
            this.waiting.set(id, (v) => {
              clearTimeout(t);
              resolve(v);
            });
            w.postMessage({ id, px: l.px, w: l.w });
          });
        }
        out[i] = r ?? this.here(l.px, l.w);
        onEach?.(++done);
      }
    };
    await Promise.all(this.workers.length ? this.workers.map((w) => lane(w)) : [lane(null)]);
    return out;
  }

  close() {
    for (const w of this.workers) w.terminate();
    this.workers = [];
  }
}

interface Glyph {
  c: string;
  from: number;
  to: number;
  p: number;
}

/** The reader's answer, one letter at a time, left to right. `from` and `to` are steps of 4 pixels. */
function letters(r: Read, chars: string[]): Glyph[] {
  const out: Glyph[] = [];
  let prev = 0;
  for (let t = 0; t < r.best.length; t++) {
    const k = r.best[t]!;
    if (k && k !== prev) out.push({ c: chars[k - 1]!, from: t, to: t + 1, p: r.prob[t]! });
    else if (k && k === prev) {
      const g = out[out.length - 1]!;
      g.to = t + 1;
      g.p = Math.max(g.p, r.prob[t]!);
    }
    prev = k;
  }
  return out;
}

const LETTER = /\p{L}/u;
const URDU_WORD = new RegExp(`(?:${URDU_LETTER.source})+`, 'g');
const RTL_LETTER = /(?=\p{L})\p{Script=Arabic}/u;

type Mark = { at: number; c: string; space: number; had: boolean };
const textOf = (word: Mark[]) => word.map((m) => m.c).join('');

/** The steps of a word, and a little more up to the letters on either side. */
function span(word: Mark[], g: Glyph[], r: Read): [number, number] {
  const ends = word.map((m) => m.at);
  const first = Math.min(...ends);
  const last = Math.max(...ends);
  let from = Math.max(0, g[first]!.from - 6);
  let to = Math.min(r.best.length, g[last]!.to + 6);
  for (let i = first - 1; i >= 0; i--) {
    if (g[i]!.c === ' ') continue;
    from = Math.max(from, g[i]!.to);
    break;
  }
  for (let i = last + 1; i < g.length; i++) {
    if (g[i]!.c === ' ') continue;
    to = Math.min(to, g[i]!.from);
    break;
  }
  return [from, to];
}

export interface UrduLine {
  words: RawWord[];
  /** The line's box on the prepared page. */
  box: { x0: number; y0: number; x1: number; y1: number };
  text: string;
  confidence: number;
  /** Mostly letters of another script. */
  foreign: boolean;
  /** How likely the reading is (a logarithm), by the print and by the words themselves. */
  score: number;
  /** Some word is not a known one, or some letter was hard to tell. */
  doubtful: boolean;
}

/** Turns one read line into words in reading order, each with its place on the page. */
export function toLine(r: Read, b: Band, scale: number, chars: string[], list: WordList, speller: Speller): UrduLine | null {
  const g = letters(r, chars);
  while (g.length && g[0]!.c === ' ') g.shift();
  while (g.length && g[g.length - 1]!.c === ' ') g.pop();
  if (!g.length) return null;
  let rtl = 0;
  let other = 0;
  for (const x of g) if (RTL_LETTER.test(x.c)) rtl++; else if (LETTER.test(x.c)) other++;
  const order = readingIndexes(g.map((x) => x.c), rtl >= other || rtl > 2);
  const marks: Mark[] = [];
  const spaceAt = chars.indexOf(' ') + 1;
  let had = false;
  for (const { at, c } of order) {
    if (c === ' ') {
      had = true;
      continue;
    }
    const last = marks[marks.length - 1];
    let space = 0;
    if (last) {
      // The steps between this letter and the one before it, or where the two meet.
      const [a, z] = at < last.at ? [g[at]!, g[last.at]!] : [g[last.at]!, g[at]!];
      const [from, to] = a.to < z.from ? [a.to, z.from] : [a.to - 1, z.from + 1];
      for (let t = Math.max(0, from); t < Math.min(to, r.best.length); t++) space = Math.max(space, Math.exp(r.log[t * r.classes + spaceAt]!));
    }
    marks.push({ at, c, space, had: had && !!last });
    had = false;
  }
  const spaced = spacesOf(marks, list);
  const wordEnd = (i: number) => {
    let j = i;
    while (j < marks.length && URDU_LETTER.test(marks[j]!.c) && (j === i || !spaced[j])) j++;
    return j;
  };
  for (let i = 0; i < marks.length; ) {
    const j = wordEnd(i);
    if (j === i) {
      i++;
      continue;
    }
    const k = j < marks.length && spaced[j] && !marks[j]!.had && marks[j]!.space < 0.05 ? wordEnd(j) : j;
    const pair = marks.slice(i, k);
    const one = k > j ? speller.join(textOf(marks.slice(i, j)), textOf(marks.slice(j, k)), marks[j]!.space, r, ...span(pair, g, r)) : null;
    if (one) {
      spaced[j] = false;
      pair.forEach((m, n) => (m.c = n ? '' : one));
      i = k;
      continue;
    }
    const word = marks.slice(i, j);
    const was = textOf(word);
    const is = speller.mend(was, r, ...span(word, g, r));
    // The first mark of a mended word gets the whole of it, the others nothing.
    if (is !== was) word.forEach((m, n) => (m.c = n ? '' : is));
    i = j;
  }
  const side = (b.up + b.down) * 0.25;
  const len = Math.hypot(b.x1 - b.x0, b.y1 - b.y0) || 1;
  const place = (t: number) => {
    const u = t * 4 * scale - side;
    return { x: b.x0 + ((b.x1 - b.x0) / len) * u, y: b.y0 + ((b.y1 - b.y0) / len) * u };
  };
  const words: RawWord[] = [];
  let cur: { text: string; from: number; to: number; p: number[] } | null = null;
  const flush = () => {
    if (!cur) return;
    const a = place(cur.from);
    const z = place(cur.to);
    words.push({
      text: cur.text,
      x0: a.x,
      x1: Math.max(a.x + 1, z.x),
      y0: Math.min(a.y, z.y) - b.up,
      y1: Math.max(a.y, z.y) + b.down,
      confidence: (100 * cur.p.reduce((s, v) => s + v, 0)) / cur.p.length,
    });
    cur = null;
  };
  marks.forEach(({ at, c }, i) => {
    const x = g[at]!;
    if (spaced[i]) flush();
    cur ??= { text: '', from: x.from, to: x.to, p: [] };
    cur.text += c;
    cur.from = Math.min(cur.from, x.from);
    cur.to = Math.max(cur.to, x.to);
    cur.p.push(x.p);
  });
  flush();
  if (!words.length) return null;
  let score = 0;
  for (const v of r.prob) score += Math.log(v);
  let doubtful = score < -1;
  for (const w of words)
    for (const m of w.text.matchAll(URDU_WORD)) {
      score += speller.worth(m[0]);
      doubtful ||= !speller.sure(m[0]);
    }
  return {
    words,
    box: { x0: b.x0, y0: Math.min(b.y0, b.y1) - b.up, x1: b.x1, y1: Math.max(b.y0, b.y1) + b.down },
    text: words.map((w) => w.text).join(' '),
    confidence: words.reduce((s, w) => s + w.confidence, 0) / words.length,
    foreign: other > rtl && other >= 3,
    score,
    doubtful,
  };
}

/** Where the lines are on a page. */
export function findLines(nets: Nets, page: Grey): Band[] {
  const look = (longSide: number) => {
    const { px, w, h, scale } = finderInput(page, longSide);
    const found = withoutGrain(bands(nets.find(px, h, w)), px, w, h);
    return { found, scale };
  };
  let { found, scale } = look(1440);
  // Very small print: look again, closer.
  if (found.length > 3 && scale > 1.3) {
    const s = found.map((b) => b.up + b.down).sort((a, b) => a - b);
    if (s[s.length >> 1]! < 12) ({ found, scale } = look(2400));
  }
  return rejoin(found.map((b) => ({ x0: b.x0 * scale, y0: b.y0 * scale, x1: b.x1 * scale, y1: b.y1 * scale, up: b.up * scale, down: b.down * scale })));
}

export interface UrduEngine {
  /** `onProgress` hears how much of the page is done, from 0 to 1. `rows` holds lines that stand side by side together. */
  recognize(page: PreparedPage, onProgress?: (p: number) => void): Promise<{ text: string; confidence: number; lines: UrduLine[]; rows: UrduLine[][] }>;
  terminate(): void;
}

export function createUrdu(files: UrduFiles, workers: number): UrduEngine {
  const finder = new Nets(files.module, files.finder);
  const chars = [...modelHeader(files.model).chars];
  const speller = new Speller(files.words, chars);
  const readers = new Readers(files, workers);
  return {
    async recognize(page, onProgress) {
      const rows = readingOrder(findLines(finder, page), true);
      const flat = rows.flat();
      const half = shrink(page, page.width >> 1, page.height >> 1);
      const sizes: Grey[] = [page, half, shrink(half, half.width >> 1, half.height >> 1)];
      const readIn = async (list: Band[], shape: number, report: (p: number) => void) => {
        const inputs = list.map((b) => lineInput(sizes, b, SHAPES[shape]));
        const raw = await readers.readAll(inputs, (n) => report(n / list.length));
        return list.map((b, i) => toLine(raw[i]!, b, inputs[i]!.scale, chars, files.words, speller));
      };
      const found = await readIn(flat, 0, (p) => onProgress?.(p * 0.7));
      // Lines with a doubtful word are read again in another shape, and the likelier reading is kept.
      const doubtful = flat.map((_, i) => i).filter((i) => found[i]?.doubtful && !found[i]!.foreign);
      const again = await readIn(doubtful.map((i) => flat[i]!), 1, (p) => onProgress?.(0.7 + p * 0.3));
      doubtful.forEach((i, n) => {
        const other = again[n];
        if (other && other.score > found[i]!.score) found[i] = other;
      });
      let k = 0;
      const read = rows.map((row) => row.map(() => found[k++] ?? null).filter((l): l is UrduLine => l !== null && !(l.confidence < 45 && l.text.length < 12)));
      // Specks of dirt look like dots and zeros much smaller than the print, or on an empty page like tiny numbers.
      const tall = (l: UrduLine) => l.box.y1 - l.box.y0;
      const print = read.flat().filter((l) => LETTER.test(l.text) || l.text.length > 2).map(tall).sort((x, y) => x - y);
      const least = print.length ? print[print.length >> 1]! * 0.5 : page.height * 0.008;
      const speck = print.length ? /^[\p{P}\p{S}0\u06F0\u0660]{1,2}$/u : /^[\p{P}\p{S}\p{N}]{1,2}$/u;
      const out = read.map((r) => r.filter((l) => !speck.test(l.text) || tall(l) >= least)).filter((r) => r.length);
      const lines = out.flat();
      const n = lines.reduce((s, l) => s + l.text.length, 0) || 1;
      return {
        rows: out,
        lines,
        text: out.map((r) => r.map((l) => l.text).join('   ')).join('\n') + (out.length ? '\n' : ''),
        confidence: lines.reduce((s, l) => s + l.confidence * l.text.length, 0) / n,
      };
    },
    terminate() {
      readers.close();
    },
  };
}
