// Runs our two small networks (the line finder and the line reader) on a tiny WebAssembly engine: engine/nn.c.

interface Exports {
  memory: WebAssembly.Memory;
  alloc(n: number): number;
  mark(): number;
  release(p: number): void;
  mm(x: number, rows: number, cin: number, cout: number, w: number, b: number, res: number, relu: number, out: number): void;
  dw(x: number, h: number, w: number, c: number, k: number, sy: number, sx: number, wt: number, b: number, out: number): number;
  conv(x: number, h: number, w: number, c: number, k: number, s: number, cout: number, wt: number, b: number, out: number): number;
  upadd(x: number, h: number, w: number, c: number, out: number, oh: number, ow: number): void;
  columns(x: number, h: number, w: number, c: number, out: number): void;
  lstm(x: number, t: number, ni: number, nh: number, wi: number, wh: number, b: number, back: number, out: number, stride: number, at: number): number;
  greedy(x: number, t: number, classes: number, stride: number, best: number, prob: number): void;
  sigmoid(x: number, n: number): void;
}

/** One tensor of the model file: `rows` outputs of `cols` whole-number weights (one or two bytes), with a scale per row; or plain floats. */
interface Tensor {
  kind: 'mm' | 'dw' | 'f';
  rows: number;
  cols: number;
  at: number;
  bytes?: 2;
}

export interface ModelHeader {
  version: number;
  chars: string;
  hidden: number;
  tensors: Record<string, Tensor>;
}

/** One line as read: at each step the likeliest class (0 is "nothing"), its chance, and the logarithm of every class's chance. */
export interface LineRead {
  best: Int32Array;
  prob: Float32Array;
  log: Float32Array;
  classes: number;
}

const pad8 = (n: number) => (n + 7) & ~7;

/** A picture inside the engine's memory: rows, columns, channels. */
interface Pic {
  p: number;
  h: number;
  w: number;
  c: number;
}

/** The description at the start of a model file. */
export function modelHeader(model: ArrayBuffer): ModelHeader & { start: number } {
  const view = new DataView(model);
  if (view.byteLength < 8 || view.getUint32(0, true) !== 0x4e504145) throw new Error('not a model file');
  const len = view.getUint32(4, true);
  return { ...(JSON.parse(new TextDecoder().decode(new Uint8Array(model, 8, len))) as ModelHeader), start: 8 + len };
}

export class Nets {
  readonly header: ModelHeader & { start: number };
  private e: Exports;
  private at: Record<string, { p: number; rows: number; cols: number }> = {};
  private base: number;

  constructor(module: WebAssembly.Module, model: ArrayBuffer) {
    this.e = new WebAssembly.Instance(module, {}).exports as unknown as Exports;
    this.header = modelHeader(model);
    const { tensors, start } = this.header;
    for (const [name, t] of Object.entries(tensors)) {
      const R = pad8(t.rows);
      const p = this.alloc((t.kind === 'f' ? R : R * t.cols) * 4);
      const out = new Float32Array(this.e.memory.buffer, p, t.kind === 'f' ? R : R * t.cols);
      if (t.kind === 'f') out.set(new Float32Array(model.slice(start + t.at, start + t.at + t.rows * 4)));
      else {
        const scale = new Float32Array(model.slice(start + t.at, start + t.at + t.rows * 4));
        const from = start + t.at + t.rows * 4;
        const q = t.bytes ? new Int16Array(model.slice(from, from + t.rows * t.cols * 2)) : new Int8Array(model, from, t.rows * t.cols);
        for (let r = 0; r < t.rows; r++) {
          const s = scale[r]!;
          // mm: panels of 8 outputs; dw: one row per place in the window.
          const panel = (r >> 3) * 8 * t.cols + (r & 7);
          for (let j = 0, i = r * t.cols; j < t.cols; j++, i++) out[t.kind === 'mm' ? panel + j * 8 : j * R + r] = q[i]! * s;
        }
      }
      this.at[name] = { p, rows: R, cols: t.cols };
    }
    this.base = this.e.mark();
  }

  private alloc(bytes: number): number {
    const p = this.e.alloc(bytes);
    if (!p) throw new Error('out of memory');
    return p;
  }

  private t(name: string) {
    const t = this.at[name];
    if (!t) throw new Error(`model has no ${name}`);
    return t;
  }

  private conv(x: Pic, name: string, k: number, s: number): Pic {
    const w = this.t(`${name}.w`);
    const o = { p: 0, h: Math.ceil(x.h / s), w: Math.ceil(x.w / s), c: w.rows };
    o.p = this.alloc(o.h * o.w * o.c * 4);
    if (this.e.conv(x.p, x.h, x.w, x.c, k, s, o.c, w.p, this.t(`${name}.b`).p, o.p)) throw new Error('out of memory');
    return o;
  }

  /** Depthwise then pointwise. */
  private ds(x: Pic, name: string, k: number, sy = 1, sx = 1): Pic {
    const w = this.t(`${name}.pw.w`);
    const h = Math.ceil(x.h / sy);
    const wd = Math.ceil(x.w / sx);
    const o = { p: this.alloc(h * wd * w.rows * 4), h, w: wd, c: w.rows };
    const m = this.e.mark();
    const t = this.alloc(h * wd * x.c * 4);
    if (this.e.dw(x.p, x.h, x.w, x.c, k, sy, sx, this.t(`${name}.dw.w`).p, this.t(`${name}.dw.b`).p, t)) throw new Error('out of memory');
    const res = x.c === o.c && sy === 1 && sx === 1 ? x.p : 0;
    this.e.mm(t, h * wd, x.c, o.c, w.p, this.t(`${name}.pw.b`).p, res, 1, o.p);
    this.e.release(m);
    return o;
  }

  private linear(x: number, rows: number, name: string, relu: boolean): number {
    const w = this.t(`${name}.w`);
    const o = this.alloc(rows * w.rows * 4);
    this.e.mm(x, rows, w.cols, w.rows, w.p, this.t(`${name}.b`).p, 0, relu ? 1 : 0, o);
    return o;
  }

  private bilstm(x: number, t: number, ni: number, nh: number, name: string): number {
    const o = this.alloc(t * 2 * nh * 4);
    for (const [d, back] of [['f', 0], ['r', 1]] as const)
      if (this.e.lstm(x, t, ni, nh, this.t(`${name}.${d}.wi`).p, this.t(`${name}.${d}.wh`).p, this.t(`${name}.${d}.b`).p, back, o, 2 * nh, back * nh)) throw new Error('out of memory');
    return o;
  }

  private input(px: Float32Array, h: number, w: number): Pic {
    const p = this.alloc(h * w * 4);
    new Float32Array(this.e.memory.buffer, p, h * w).set(px);
    return { p, h, w, c: 1 };
  }

  /** Reads one line: 64 rows of `w` ink values (w a multiple of 4). Gives the best class and its probability at each step, and the logarithm of every class's. */
  read(px: Float32Array, w: number): LineRead {
    this.e.release(this.base);
    let x = this.conv(this.input(px, 64, w), 'rec.stem', 3, 2);
    const plan: [number, number, number][] = [[3, 1, 1], [5, 2, 2], [5, 1, 1], [3, 2, 1], [5, 1, 1], [5, 1, 1], [3, 2, 1], [3, 1, 1]];
    plan.forEach(([k, sy, sx], i) => (x = this.ds(x, `rec.blocks.${i}`, k, sy, sx)));
    const t = x.w;
    const cols = this.alloc(t * x.h * x.c * 4);
    this.e.columns(x.p, x.h, x.w, x.c, cols);
    const H = this.header.hidden;
    let s = this.linear(cols, t, 'rec.neck', true);
    s = this.bilstm(s, t, H, H, 'rec.l1');
    s = this.bilstm(s, t, 2 * H, H, 'rec.l2');
    s = this.linear(s, t, 'rec.out', false);
    const best = this.alloc(t * 4);
    const prob = this.alloc(t * 4);
    this.e.greedy(s, t, this.header.chars.length + 1, this.t('rec.out.w').rows, best, prob);
    const stride = this.t('rec.out.w').rows;
    const classes = this.header.chars.length + 1;
    const all = new Float32Array(this.e.memory.buffer, s, t * stride);
    const log = new Float32Array(t * classes);
    for (let i = 0; i < t; i++) {
      const row = all.subarray(i * stride, i * stride + classes);
      let top = -Infinity;
      for (const v of row) if (v > top) top = v;
      let sum = 0;
      for (const v of row) sum += Math.exp(v - top);
      const less = top + Math.log(sum);
      for (let c = 0; c < classes; c++) log[i * classes + c] = row[c]! - less;
    }
    return { best: new Int32Array(this.e.memory.buffer, best, t).slice(), prob: new Float32Array(this.e.memory.buffer, prob, t).slice(), log, classes };
  }

  /** Finds print on a page of ink values (h and w multiples of 32). Returns, for each 4 x 4 cell, [likely, up, down, ...]. */
  find(px: Float32Array, h: number, w: number): { h: number; w: number; stride: number; data: Float32Array } {
    this.e.release(this.base);
    const x = this.conv(this.input(px, h, w), 'seg.stem', 3, 2);
    const run = (p: Pic, name: string, first: [number, number] = [5, 1], rest = 1): Pic => {
      let q = this.ds(p, `${name}.0`, first[0], first[1], first[1]);
      for (let i = 1; i <= rest; i++) q = this.ds(q, `${name}.${i}`, name === 'seg.d1' ? 3 : 5);
      return q;
    };
    const a = run(x, 'seg.e1', [3, 2]);
    const b = run(a, 'seg.e2', [5, 2]);
    const c = run(b, 'seg.e3', [5, 2], 2);
    const d = run(c, 'seg.e4', [5, 2], 2);
    const up = (from: Pic, to: Pic) => this.e.upadd(from.p, from.h, from.w, from.c, to.p, to.h, to.w);
    up(d, c);
    const c2 = run(c, 'seg.d3');
    up(c2, b);
    const b2 = run(b, 'seg.d2');
    up(b2, a);
    const a2 = run(a, 'seg.d1');
    const o = this.linear(a2.p, a2.h * a2.w, 'seg.out', false);
    return { h: a2.h, w: a2.w, stride: 8, data: new Float32Array(this.e.memory.buffer, o, a2.h * a2.w * 8).slice() };
  }
}
