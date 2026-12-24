// Gets a scanned or photographed page ready for reading: evens out shadows, removes grain, and turns a crooked page
// straight. A clean print comes through untouched. Pure arithmetic on grey pixels, so it runs in any worker.

export interface PreparedPage {
  width: number;
  height: number;
  /** One byte per pixel, 0 black to 255 white. */
  grey: Uint8Array;
  /** How far the page was turned, in radians. */
  angle: number;
  /** Where a point of this picture is in the original one. */
  toSource(x: number, y: number): { x: number; y: number };
}

const B = 16;

export function greyOf(rgba: Uint8Array | Uint8ClampedArray, n: number): Uint8Array {
  const g = new Uint8Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) g[i] = (rgba[j]! * 77 + rgba[j + 1]! * 150 + rgba[j + 2]! * 29) >> 8;
  return g;
}

function percentile(values: ArrayLike<number>, p: number): number {
  const s = Float32Array.from(values).sort();
  return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))]! : 0;
}

/** Brightness of the paper in each 16-pixel block, and how grainy the empty blocks are. */
function blocks(g: Uint8Array, w: number, h: number) {
  const bw = Math.ceil(w / B);
  const bh = Math.ceil(h / B);
  const paper = new Float32Array(bw * bh);
  const grain: number[] = [];
  for (let by = 0; by < bh; by++) {
    const y1 = Math.min(h, (by + 1) * B);
    for (let bx = 0; bx < bw; bx++) {
      const x0 = bx * B;
      const x1 = Math.min(w, x0 + B);
      let sum = 0;
      let n = 0;
      let min = 255;
      for (let y = by * B; y < y1; y++)
        for (let i = y * w + x0, e = y * w + x1; i < e; i++) {
          const v = g[i]!;
          sum += v;
          n++;
          if (v < min) min = v;
        }
      const mean = sum / n;
      let up = 0;
      let nu = 0;
      for (let y = by * B; y < y1; y++)
        for (let i = y * w + x0, e = y * w + x1; i < e; i++) {
          const v = g[i]!;
          if (v >= mean) {
            up += v;
            nu++;
          }
        }
      const p = nu ? up / nu : mean;
      paper[by * bw + bx] = p;
      // An empty block: nothing in it is much darker than the paper.
      if (min > p * 0.6 && p > 60) grain.push(p - mean);
    }
  }
  // For bell-shaped grain the bright half lies 0.8 standard deviations above the middle.
  const noise = grain.length > bw * bh * 0.02 ? percentile(grain, 0.5) / 0.8 : 0;
  return { paper, noise, bw, bh };
}

/** Highest (or lowest) value within r cells, along both directions. */
function spread(a: Float32Array, w: number, h: number, r: number, pick: (x: number, y: number) => number): Float32Array {
  const t = new Float32Array(a.length);
  const o = new Float32Array(a.length);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let v = a[y * w + x]!;
      for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r); k++) v = pick(v, a[y * w + k]!);
      t[y * w + x] = v;
    }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let v = t[y * w + x]!;
      for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r); k++) v = pick(v, t[k * w + x]!);
      o[y * w + x] = v;
    }
  return o;
}

/** Divides every pixel by the paper's brightness there, so shadows go and paper becomes white. */
function flatten(g: Uint8Array, w: number, h: number, bg: Float32Array, bw: number, bh: number): void {
  const row = new Float32Array(bw);
  const at = new Int32Array(w);
  const frac = new Float32Array(w);
  for (let x = 0; x < w; x++) {
    const f = Math.min(bw - 1, Math.max(0, (x + 0.5) / B - 0.5));
    at[x] = Math.min(bw - 2, Math.floor(f));
    if (at[x]! < 0) at[x] = 0;
    frac[x] = f - at[x]!;
  }
  for (let y = 0; y < h; y++) {
    const f = Math.min(bh - 1, Math.max(0, (y + 0.5) / B - 0.5));
    const y0 = Math.max(0, Math.min(bh - 2, Math.floor(f)));
    const y1 = Math.min(bh - 1, y0 + 1);
    const t = f - y0;
    for (let x = 0; x < bw; x++) row[x] = bg[y0 * bw + x]! * (1 - t) + bg[y1 * bw + x]! * t;
    for (let x = 0, i = y * w; x < w; x++, i++) {
      const a = at[x]!;
      const p = row[a]! + (row[a + 1 < bw ? a + 1 : a]! - row[a]!) * frac[x]!;
      const v = (g[i]! * 255) / p;
      g[i] = v > 255 ? 255 : v;
    }
  }
}

/** A light blur: 1-2-1, or 1-4-6-4-1 when `wide`. */
function soften(g: Uint8Array, w: number, h: number, wide: boolean): Uint8Array {
  const t = new Uint8Array(g.length);
  const o = new Uint8Array(g.length);
  const pass = (src: Uint8Array, dst: Uint8Array, step: number) => {
    const m = wide ? 2 * step : step;
    dst.set(src);
    for (let i = m, e = src.length - m; i < e; i++)
      dst[i] = wide
        ? (src[i - m]! + src[i + m]! + 4 * (src[i - step]! + src[i + step]!) + 6 * src[i]! + 8) >> 4
        : (src[i - step]! + 2 * src[i]! + src[i + step]! + 2) >> 2;
  };
  pass(g, t, 1);
  pass(t, o, w);
  void h;
  return o;
}

/** The slope of the text lines in radians (0 when the page is straight or there is too little to go by). */
export function skewOf(g: Uint8Array, w: number, h: number): number {
  const S = Math.max(2, Math.round(Math.max(w, h) / 900));
  const sw = Math.floor(w / S);
  const sh = Math.floor(h / S);
  if (sw < 60 || sh < 40) return 0;
  const small = new Uint8Array(sw * sh);
  for (let y = 0; y < sh; y++)
    for (let x = 0; x < sw; x++) {
      let sum = 0;
      for (let k = 0; k < S; k++) {
        const r = (y * S + k) * w + x * S;
        for (let m = 0; m < S; m++) sum += g[r + m]!;
      }
      small[y * sw + x] = sum / (S * S) < 170 ? 1 : 0;
    }
  // The undersides of the letters: along a straight line of print they share one height.
  const xs: number[] = [];
  const ys: number[] = [];
  for (let y = 1; y < sh - 1; y++)
    for (let x = 1; x < sw - 1; x++)
      if (small[y * sw + x] && !small[(y + 1) * sw + x]) {
        xs.push(x - sw / 2);
        ys.push(y - sh / 2);
      }
  const every = Math.max(1, Math.ceil(xs.length / 40_000));
  if (xs.length < 200) return 0;
  const size = sw + sh;
  const score = (a: number) => {
    const c = Math.cos(a);
    const s = Math.sin(a);
    const hist = new Float32Array(size + 2);
    for (let i = 0; i < xs.length; i += every) {
      const v = ys[i]! * c - xs[i]! * s + size / 2;
      const k = v | 0;
      const f = v - k;
      hist[k]! += 1 - f;
      hist[k + 1]! += f;
    }
    let t = 0;
    for (const v of hist) t += v * v;
    return t;
  };
  const DEG = Math.PI / 180;
  let best = 0;
  const flat = score(0);
  let top = flat;
  const look = (from: number, to: number, step: number) => {
    for (let a = from; a <= to + 1e-9; a += step) {
      const v = score(a * DEG);
      if (v > top) {
        top = v;
        best = a;
      }
    }
  };
  look(-8, 8, 0.5);
  look(best - 0.4, best + 0.4, 0.1);
  look(best - 0.08, best + 0.08, 0.02);
  return Math.abs(best) >= 0.2 && Math.abs(best) < 8 && top > flat * 1.05 ? best * DEG : 0;
}

function turn(g: Uint8Array, w: number, h: number, a: number): { grey: Uint8Array; width: number; height: number } {
  const c = Math.cos(a);
  const s = Math.sin(a);
  const W = Math.round(w * Math.abs(c) + h * Math.abs(s));
  const H = Math.round(h * Math.abs(c) + w * Math.abs(s));
  const o = new Uint8Array(W * H).fill(255);
  for (let y = 0; y < H; y++) {
    const dy = y + 0.5 - H / 2;
    for (let x = 0, i = y * W; x < W; x++, i++) {
      const dx = x + 0.5 - W / 2;
      const sx = dx * c - dy * s + w / 2 - 0.5;
      const sy = dx * s + dy * c + h / 2 - 0.5;
      if (sx < 0 || sy < 0 || sx >= w - 1 || sy >= h - 1) continue;
      const x0 = sx | 0;
      const y0 = sy | 0;
      const fx = sx - x0;
      const fy = sy - y0;
      const k = y0 * w + x0;
      o[i] = (g[k]! * (1 - fx) + g[k + 1]! * fx) * (1 - fy) + (g[k + w]! * (1 - fx) + g[k + w + 1]! * fx) * fy + 0.5;
    }
  }
  return { grey: o, width: W, height: H };
}

export function preparePage(rgba: Uint8Array | Uint8ClampedArray, w: number, h: number): PreparedPage {
  let g = greyOf(rgba, w * h);
  const { paper, noise, bw, bh } = blocks(g, w, h);
  const white = percentile(paper, 0.95);
  const dull = percentile(paper, 0.25);
  if (white > 60 && (white < 246 || white - dull > 10 || noise > 2)) {
    // Text fills whole blocks here and there: borrow the paper's brightness from next door.
    let bg = spread(paper, bw, bh, 2, Math.max);
    bg = spread(bg, bw, bh, 2, Math.min);
    for (let i = 0; i < bg.length; i++) bg[i] = Math.max(bg[i]!, white * 0.4);
    flatten(g, w, h, bg, bw, bh);
    const rough = (noise * 255) / white;
    if (rough > 2.5) g = soften(g, w, h, rough > 5);
    const left = rough * (rough > 5 ? 0.45 : rough > 2.5 ? 0.6 : 1);
    const hist = new Uint32Array(256);
    for (let i = 0; i < g.length; i += 7) hist[g[i]!]!++;
    let seen = 0;
    let black = 0;
    while (black < 120 && (seen += hist[black]!) < (g.length / 7) * 0.004) black++;
    const top = Math.max(black + 60, 250 - 2.5 * left);
    const lut = new Uint8Array(256);
    for (let v = 0; v < 256; v++) lut[v] = Math.max(0, Math.min(255, Math.round(((v - black) * 255) / (top - black))));
    for (let i = 0; i < g.length; i++) g[i] = lut[g[i]!]!;
  }
  const angle = skewOf(g, w, h);
  if (!angle) return { width: w, height: h, grey: g, angle: 0, toSource: (x, y) => ({ x, y }) };
  const t = turn(g, w, h, angle);
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return {
    ...t,
    angle,
    toSource: (x, y) => {
      const dx = x - t.width / 2;
      const dy = y - t.height / 2;
      return { x: dx * c - dy * s + w / 2, y: dx * s + dy * c + h / 2 };
    },
  };
}
