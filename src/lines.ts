// From a page to lines of print: where the lines are, in what order to read them, and the picture of each one.

export interface Grey {
  width: number;
  height: number;
  grey: Uint8Array;
}

/** A line of print: its middle runs from (x0, y0) to (x1, y1); ink reaches `up` above and `down` below it. */
export interface Band {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  up: number;
  down: number;
}

/** Shrinks by averaging. `f` is at least 1. */
export function shrink(g: Grey, width: number, height: number): Grey {
  const o = new Uint8Array(width * height);
  const fx = g.width / width;
  const fy = g.height / height;
  const x0 = new Int32Array(width + 1);
  for (let x = 0; x <= width; x++) x0[x] = Math.min(g.width, Math.round(x * fx));
  const row = new Uint32Array(width);
  for (let y = 0; y < height; y++) {
    const a = Math.round(y * fy);
    const b = Math.max(a + 1, Math.min(g.height, Math.round((y + 1) * fy)));
    row.fill(0);
    for (let k = a; k < b; k++) {
      const at = k * g.width;
      for (let x = 0; x < width; x++) {
        let s = 0;
        for (let i = at + x0[x]!, e = at + Math.max(x0[x]! + 1, x0[x + 1]!); i < e; i++) s += g.grey[i]!;
        row[x]! += s;
      }
    }
    for (let x = 0; x < width; x++) o[y * width + x] = row[x]! / ((b - a) * Math.max(1, x0[x + 1]! - x0[x]!));
  }
  return { width, height, grey: o };
}

function levels(values: Uint8Array, ps: number[], every = 1): number[] {
  const hist = new Uint32Array(256);
  let n = 0;
  for (let i = 0; i < values.length; i += every, n++) hist[values[i]!]!++;
  return ps.map((p) => {
    let seen = 0;
    for (let v = 0; v < 256; v++) if ((seen += hist[v]!) > p * (n - 1)) return v;
    return 255;
  });
}

/** The picture the line finder looks at: ink values, sides a multiple of 32. `scale` turns its pixels into the page's. */
export function finderInput(page: Grey, longSide: number): { px: Float32Array; w: number; h: number; scale: number } {
  const scale = Math.max(1, Math.max(page.width, page.height) / longSide);
  const s = scale > 1 ? shrink(page, Math.round(page.width / scale), Math.round(page.height / scale)) : page;
  const w = Math.ceil(s.width / 32) * 32;
  const h = Math.ceil(s.height / 32) * 32;
  const [lo, hi] = levels(s.grey, [0.02, 0.9], 13) as [number, number];
  const k = 1 / Math.max(40, hi - lo);
  const px = new Float32Array(w * h);
  for (let y = 0; y < s.height; y++)
    for (let x = 0; x < s.width; x++) px[y * w + x] = Math.max(-0.25, Math.min(1.25, (hi - s.grey[y * s.width + x]!) * k));
  return { px, w, h, scale };
}

const median = (a: number[]) => (a.length ? a.slice().sort((x, y) => x - y)[a.length >> 1]! : 0);

/**
 * Leaves out the "lines" that are only grain: in a noisy photo, rows of faint specks look like very small print to the
 * finder. They are both much paler than the page's real lines and much lower. `px` is what the finder was shown.
 */
export function withoutGrain(found: Band[], px: Float32Array, w: number, h: number): Band[] {
  const size = (b: Band) => b.up + b.down;
  const ink = found.map((b) => {
    const seen: number[] = [];
    for (let x = Math.max(0, Math.ceil(b.x0)); x < Math.min(w, b.x1); x++) {
      const y = b.y0 + ((b.y1 - b.y0) * (x - b.x0)) / Math.max(1, b.x1 - b.x0);
      for (let k = Math.max(0, Math.round(y - b.up)); k < Math.min(h, y + b.down); k++) seen.push(px[k * w + x]!);
    }
    return seen.sort((a, c) => a - c)[Math.floor(seen.length * 0.95)] ?? 0;
  });
  const enough = Math.max(0, ...ink) * 0.45;
  const strong = found.filter((_, i) => ink[i]! >= enough).sort((a, c) => size(a) - size(c));
  // The height of the line that has half the length of all the real lines below it.
  let half = strong.reduce((s, b) => s + b.x1 - b.x0, 0) / 2;
  const usual = strong.find((b) => (half -= b.x1 - b.x0) <= 0);
  return usual ? found.filter((b, i) => ink[i]! >= enough || size(b) > size(usual) * 0.75) : found;
}

/** Joins the finder's cells into lines. Coordinates are in the finder's own pixels (4 to a cell). */
export function bands(map: { h: number; w: number; stride: number; data: Float32Array }): Band[] {
  const { h, w, stride, data } = map;
  const seen = new Uint8Array(w * h);
  const out: Band[] = [];
  const stack: number[] = [];
  for (let i = 0; i < w * h; i++) {
    if (seen[i] || data[i * stride]! <= 0) continue;
    const cells: number[] = [];
    seen[i] = 1;
    stack.push(i);
    while (stack.length) {
      const k = stack.pop()!;
      cells.push(k);
      const x = k % w;
      const y = (k / w) | 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const n = ny * w + nx;
          if (!seen[n] && data[n * stride]! > 0) {
            seen[n] = 1;
            stack.push(n);
          }
        }
    }
    if (cells.length < 3) continue;
    // A straight line through the cells, weighted by how sure the finder is.
    let sw = 0;
    let sx = 0;
    let sy = 0;
    let x0 = 1e9;
    let x1 = -1;
    let best = 0;
    for (const k of cells) {
      const p = Math.min(4, data[k * stride]!);
      const x = (k % w) + 0.5;
      const y = ((k / w) | 0) + 0.5;
      sw += p;
      sx += p * x;
      sy += p * y;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      best = Math.max(best, p);
    }
    if (best < 1) continue;
    const mx = sx / sw;
    const my = sy / sw;
    let xx = 0;
    let xy = 0;
    for (const k of cells) {
      const p = Math.min(4, data[k * stride]!);
      const dx = (k % w) + 0.5 - mx;
      xx += p * dx * dx;
      xy += p * dx * (((k / w) | 0) + 0.5 - my);
    }
    const tall = cells.length / Math.max(1, x1 - x0 + 1);
    const slope = x1 - x0 > tall * 4 && xx > 0 ? Math.max(-0.12, Math.min(0.12, xy / xx)) : 0;
    // How far the ink reaches, measured from that line.
    const ups: number[] = [];
    const downs: number[] = [];
    for (const k of cells) {
      if (data[k * stride]! < 0.5) continue;
      const x = (k % w) + 0.5;
      const off = (((k / w) | 0) + 0.5 - (my + slope * (x - mx))) * 4;
      ups.push(data[k * stride + 1]! * 16 - off);
      downs.push(data[k * stride + 2]! * 16 + off);
    }
    const up = median(ups);
    const down = median(downs);
    if (up + down < 5) continue;
    out.push({ x0: (x0 - 0.5) * 4, x1: (x1 + 0.5) * 4, y0: (my + slope * (x0 - 0.5 - mx)) * 4, y1: (my + slope * (x1 + 0.5 - mx)) * 4, up, down });
  }
  return out;
}

const midY = (b: Band) => (b.y0 + b.y1) / 2;
const tall = (b: Band) => b.up + b.down;

/** Two pieces of one line of print, broken by a wide space or a speck: put them back together. */
export function rejoin(list: Band[]): Band[] {
  const out = list.slice().sort((a, b) => b.x1 - a.x1);
  for (let i = 0; i < out.length; i++)
    for (let j = i + 1; j < out.length; j++) {
      const a = out[i]!;
      const b = out[j]!;
      const h = Math.min(tall(a), tall(b));
      const gap = a.x0 - b.x1;
      if (gap > h * 0.45 || gap < -h * 0.3) continue;
      if (Math.abs(a.y0 - b.y1) > h * 0.2 || Math.max(tall(a), tall(b)) > h * 1.7) continue;
      const wa = a.x1 - a.x0;
      const wb = b.x1 - b.x0;
      out[i] = { x0: b.x0, y0: b.y0, x1: a.x1, y1: a.y1, up: wa > wb ? a.up : b.up, down: wa > wb ? a.down : b.down };
      out.splice(j, 1);
      j = i;
    }
  return out;
}

/** Reading order for a right-to-left page: columns from the right, each from top to bottom. Each group is one row or line. */
export function readingOrder(list: Band[], rtl = true): Band[][] {
  if (list.length < 2) return list.map((b) => [b]);
  const h = median(list.map(tall)) || 1;
  // Columns: a clear gutter from top to bottom, with several lines of some length on both sides.
  const cut = (items: Band[], vertical: boolean): Band[][] | null => {
    const lo = (b: Band) => (vertical ? b.x0 : Math.min(b.y0, b.y1) - b.up * 0.4);
    const hi = (b: Band) => (vertical ? b.x1 : Math.max(b.y0, b.y1) + b.down * 0.4);
    const s = items.slice().sort((a, b) => lo(a) - lo(b));
    const groups: Band[][] = [[s[0]!]];
    let end = hi(s[0]!);
    for (const b of s.slice(1)) {
      if (lo(b) > end + (vertical ? h * 0.5 : 0)) groups.push([]);
      groups[groups.length - 1]!.push(b);
      end = Math.max(end, hi(b));
    }
    return groups.length > 1 ? groups : null;
  };
  const isColumn = (g: Band[]) => {
    const ys = g.map(midY);
    return g.length >= 3 && Math.max(...ys) - Math.min(...ys) > 3 * h && median(g.map((b) => b.x1 - b.x0)) > h * 5;
  };
  const go = (items: Band[], depth: number): Band[][] => {
    if (items.length < 2 || depth > 12) return items.map((b) => [b]);
    const cols = cut(items, true);
    if (cols && cols.every(isColumn)) {
      if (rtl) cols.reverse();
      return cols.flatMap((g) => go(g, depth + 1));
    }
    const rows = cut(items, false);
    if (rows) {
      // Look for columns inside a run of rows: keep rows together while their gutter holds.
      const whole: Band[][] = [];
      let k = 0;
      while (k < rows.length) {
        let best = k;
        let parts: Band[][] | null = null;
        let acc: Band[] = [];
        for (let m = k; m < rows.length; m++) {
          acc = acc.concat(rows[m]!);
          const c = cut(acc, true);
          if (!c) break;
          if (c.every(isColumn)) {
            best = m;
            parts = c;
          }
        }
        if (parts) {
          if (rtl) parts.reverse();
          for (const g of parts) whole.push(...go(g, depth + 1));
          k = best + 1;
        } else {
          const r = rows[k]!;
          whole.push(...(r.length === items.length ? [r] : go(r, depth + 1)));
          k++;
        }
      }
      return whole;
    }
    // One row: pieces from the right (or left).
    return [items.slice().sort((a, b) => (rtl ? b.x1 - a.x1 : a.x0 - b.x0))];
  };
  return go(list, 0);
}

/** How a line is cut out: its height (1 is from the top of the print to the bottom) and how far it is stretched sideways. */
export interface LineShape {
  high: number;
  wide: number;
}
/** The usual shape, and another to read a doubtful line in: each gets some words right that the other does not. */
export const SHAPES: LineShape[] = [
  { high: 1.12, wide: 0.9 },
  { high: 1.25, wide: 1 },
];

/** Cuts one line out of the page as 64 rows of ink values (0 paper, 1 ink). `levelsOf` are the page at full, half and quarter size. */
export function lineInput(sizes: Grey[], b: Band, shape: LineShape = SHAPES[0]!, maxWidth = 3200): { px: Float32Array; w: number; scale: number } {
  const H = 64;
  const len = Math.hypot(b.x1 - b.x0, b.y1 - b.y0) || 1;
  const ux = (b.x1 - b.x0) / len;
  const uy = (b.y1 - b.y0) / len;
  const high = (b.up + b.down) * shape.high;
  const side = (b.up + b.down) * 0.25;
  const scale = high / H; // page pixels to a pixel of the line
  const full = len + 2 * side;
  let w = Math.min(maxWidth, Math.max(16, Math.round((full / scale) * shape.wide)));
  w = Math.ceil(w / 4) * 4;
  const sx = full / w;
  let level = 0;
  while (level + 1 < sizes.length && scale / 2 ** level > 1.5) level++;
  const src = sizes[level]!;
  const k = 1 / 2 ** level;
  const grey = new Uint8Array(w * H);
  const top = -(b.up + (b.up + b.down) * ((shape.high - 1) / 2));
  for (let y = 0; y < H; y++) {
    const v = top + (y + 0.5) * scale;
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) * sx - side;
      const px = (b.x0 + ux * u - uy * v) * k - 0.5;
      const py = (b.y0 + uy * u + ux * v) * k - 0.5;
      const xi = Math.floor(px);
      const yi = Math.floor(py);
      if (xi < 0 || yi < 0 || xi >= src.width - 1 || yi >= src.height - 1) {
        grey[y * w + x] = 255;
        continue;
      }
      const fx = px - xi;
      const fy = py - yi;
      const i = yi * src.width + xi;
      grey[y * w + x] = (src.grey[i]! * (1 - fx) + src.grey[i + 1]! * fx) * (1 - fy) + (src.grey[i + src.width]! * (1 - fx) + src.grey[i + src.width + 1]! * fx) * fy + 0.5;
    }
  }
  return { px: inkOf(grey, w), w, scale: sx };
}

/** Grey line to ink values, the same way the reader was trained. */
export function inkOf(grey: Uint8Array, w: number): Float32Array {
  const h = grey.length / w;
  const some = new Uint8Array(Math.ceil(h / 2) * Math.ceil(w / 2));
  let n = 0;
  for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) some[n++] = grey[y * w + x]!;
  const [a0, m, c0] = levels(some.subarray(0, n), [0.02, 0.5, 0.98]) as [number, number, number];
  let a = a0;
  let c = c0;
  const flip = m - a0 < c0 - m;
  if (flip) {
    a = 255 - c0;
    c = 255 - a0;
  }
  const k = 1 / Math.max(24, c - a);
  const px = new Float32Array(grey.length);
  for (let i = 0; i < grey.length; i++) px[i] = Math.max(-0.25, Math.min(1.25, (c - (flip ? 255 - grey[i]! : grey[i]!)) * k));
  return px;
}
