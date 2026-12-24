/*! Urdu Nastaliq OCR | MIT licence | PIXO LABS (SMC-Private) Limited, https://editallpdf.com */

// src/nets.ts
var pad8 = (n) => n + 7 & -8;
function modelHeader(model) {
  let view = new DataView(model);
  if (view.byteLength < 8 || view.getUint32(0, !0) !== 1313882437) throw new Error("not a model file");
  let len = view.getUint32(4, !0);
  return { ...JSON.parse(new TextDecoder().decode(new Uint8Array(model, 8, len))), start: 8 + len };
}
var Nets = class {
  header;
  e;
  at = {};
  base;
  constructor(module, model) {
    this.e = new WebAssembly.Instance(module, {}).exports, this.header = modelHeader(model);
    let { tensors, start } = this.header;
    for (let [name, t] of Object.entries(tensors)) {
      let R = pad8(t.rows), p = this.alloc((t.kind === "f" ? R : R * t.cols) * 4), out = new Float32Array(this.e.memory.buffer, p, t.kind === "f" ? R : R * t.cols);
      if (t.kind === "f") out.set(new Float32Array(model.slice(start + t.at, start + t.at + t.rows * 4)));
      else {
        let scale = new Float32Array(model.slice(start + t.at, start + t.at + t.rows * 4)), from = start + t.at + t.rows * 4, q = t.bytes ? new Int16Array(model.slice(from, from + t.rows * t.cols * 2)) : new Int8Array(model, from, t.rows * t.cols);
        for (let r = 0; r < t.rows; r++) {
          let s = scale[r], panel = (r >> 3) * 8 * t.cols + (r & 7);
          for (let j = 0, i = r * t.cols; j < t.cols; j++, i++) out[t.kind === "mm" ? panel + j * 8 : j * R + r] = q[i] * s;
        }
      }
      this.at[name] = { p, rows: R, cols: t.cols };
    }
    this.base = this.e.mark();
  }
  alloc(bytes) {
    let p = this.e.alloc(bytes);
    if (!p) throw new Error("out of memory");
    return p;
  }
  t(name) {
    let t = this.at[name];
    if (!t) throw new Error(`model has no ${name}`);
    return t;
  }
  conv(x, name, k, s) {
    let w = this.t(`${name}.w`), o = { p: 0, h: Math.ceil(x.h / s), w: Math.ceil(x.w / s), c: w.rows };
    if (o.p = this.alloc(o.h * o.w * o.c * 4), this.e.conv(x.p, x.h, x.w, x.c, k, s, o.c, w.p, this.t(`${name}.b`).p, o.p)) throw new Error("out of memory");
    return o;
  }
  /** Depthwise then pointwise. */
  ds(x, name, k, sy = 1, sx = 1) {
    let w = this.t(`${name}.pw.w`), h = Math.ceil(x.h / sy), wd = Math.ceil(x.w / sx), o = { p: this.alloc(h * wd * w.rows * 4), h, w: wd, c: w.rows }, m = this.e.mark(), t = this.alloc(h * wd * x.c * 4);
    if (this.e.dw(x.p, x.h, x.w, x.c, k, sy, sx, this.t(`${name}.dw.w`).p, this.t(`${name}.dw.b`).p, t)) throw new Error("out of memory");
    let res = x.c === o.c && sy === 1 && sx === 1 ? x.p : 0;
    return this.e.mm(t, h * wd, x.c, o.c, w.p, this.t(`${name}.pw.b`).p, res, 1, o.p), this.e.release(m), o;
  }
  linear(x, rows, name, relu) {
    let w = this.t(`${name}.w`), o = this.alloc(rows * w.rows * 4);
    return this.e.mm(x, rows, w.cols, w.rows, w.p, this.t(`${name}.b`).p, 0, relu ? 1 : 0, o), o;
  }
  bilstm(x, t, ni, nh, name) {
    let o = this.alloc(t * 2 * nh * 4);
    for (let [d, back] of [["f", 0], ["r", 1]])
      if (this.e.lstm(x, t, ni, nh, this.t(`${name}.${d}.wi`).p, this.t(`${name}.${d}.wh`).p, this.t(`${name}.${d}.b`).p, back, o, 2 * nh, back * nh)) throw new Error("out of memory");
    return o;
  }
  input(px, h, w) {
    let p = this.alloc(h * w * 4);
    return new Float32Array(this.e.memory.buffer, p, h * w).set(px), { p, h, w, c: 1 };
  }
  /** Reads one line: 64 rows of `w` ink values (w a multiple of 4). Gives the best class and its probability at each step, and the logarithm of every class's. */
  read(px, w) {
    this.e.release(this.base);
    let x = this.conv(this.input(px, 64, w), "rec.stem", 3, 2);
    [[3, 1, 1], [5, 2, 2], [5, 1, 1], [3, 2, 1], [5, 1, 1], [5, 1, 1], [3, 2, 1], [3, 1, 1]].forEach(([k, sy, sx], i) => x = this.ds(x, `rec.blocks.${i}`, k, sy, sx));
    let t = x.w, cols = this.alloc(t * x.h * x.c * 4);
    this.e.columns(x.p, x.h, x.w, x.c, cols);
    let H = this.header.hidden, s = this.linear(cols, t, "rec.neck", !0);
    s = this.bilstm(s, t, H, H, "rec.l1"), s = this.bilstm(s, t, 2 * H, H, "rec.l2"), s = this.linear(s, t, "rec.out", !1);
    let best = this.alloc(t * 4), prob = this.alloc(t * 4);
    this.e.greedy(s, t, this.header.chars.length + 1, this.t("rec.out.w").rows, best, prob);
    let stride = this.t("rec.out.w").rows, classes = this.header.chars.length + 1, all = new Float32Array(this.e.memory.buffer, s, t * stride), log = new Float32Array(t * classes);
    for (let i = 0; i < t; i++) {
      let row = all.subarray(i * stride, i * stride + classes), top = -1 / 0;
      for (let v of row) v > top && (top = v);
      let sum = 0;
      for (let v of row) sum += Math.exp(v - top);
      let less = top + Math.log(sum);
      for (let c = 0; c < classes; c++) log[i * classes + c] = row[c] - less;
    }
    return { best: new Int32Array(this.e.memory.buffer, best, t).slice(), prob: new Float32Array(this.e.memory.buffer, prob, t).slice(), log, classes };
  }
  /** Finds print on a page of ink values (h and w multiples of 32). Returns, for each 4 x 4 cell, [likely, up, down, ...]. */
  find(px, h, w) {
    this.e.release(this.base);
    let x = this.conv(this.input(px, h, w), "seg.stem", 3, 2), run = (p, name, first = [5, 1], rest = 1) => {
      let q = this.ds(p, `${name}.0`, first[0], first[1], first[1]);
      for (let i = 1; i <= rest; i++) q = this.ds(q, `${name}.${i}`, name === "seg.d1" ? 3 : 5);
      return q;
    }, a = run(x, "seg.e1", [3, 2]), b = run(a, "seg.e2", [5, 2]), c = run(b, "seg.e3", [5, 2], 2), d = run(c, "seg.e4", [5, 2], 2), up = (from, to) => this.e.upadd(from.p, from.h, from.w, from.c, to.p, to.h, to.w);
    up(d, c);
    let c2 = run(c, "seg.d3");
    up(c2, b);
    let b2 = run(b, "seg.d2");
    up(b2, a);
    let a2 = run(a, "seg.d1"), o = this.linear(a2.p, a2.h * a2.w, "seg.out", !1);
    return { h: a2.h, w: a2.w, stride: 8, data: new Float32Array(this.e.memory.buffer, o, a2.h * a2.w * 8).slice() };
  }
};

// src/worker.ts
var nets = null;
self.onmessage = (e) => {
  let m = e.data;
  if ("module" in m) {
    try {
      nets = new Nets(m.module, m.model);
    } catch {
      nets = null;
    }
    return;
  }
  try {
    let r = nets.read(m.px, m.w);
    self.postMessage({ id: m.id, ...r }, [r.best.buffer, r.prob.buffer, r.log.buffer]);
  } catch {
    self.postMessage({ id: m.id });
  }
};
