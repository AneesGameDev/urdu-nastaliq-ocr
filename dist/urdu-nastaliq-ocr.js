/*! Urdu Nastaliq OCR | MIT licence | PIXO LABS (SMC-Private) Limited, https://editallpdf.com */

// src/prepare.ts
function greyOf(rgba, n) {
  let g = new Uint8Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) g[i] = rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29 >> 8;
  return g;
}
function percentile(values, p) {
  let s = Float32Array.from(values).sort();
  return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : 0;
}
function blocks(g, w, h) {
  let bw = Math.ceil(w / 16), bh = Math.ceil(h / 16), paper = new Float32Array(bw * bh), grain = [];
  for (let by = 0; by < bh; by++) {
    let y1 = Math.min(h, (by + 1) * 16);
    for (let bx = 0; bx < bw; bx++) {
      let x0 = bx * 16, x1 = Math.min(w, x0 + 16), sum = 0, n = 0, min = 255;
      for (let y = by * 16; y < y1; y++)
        for (let i = y * w + x0, e = y * w + x1; i < e; i++) {
          let v = g[i];
          sum += v, n++, v < min && (min = v);
        }
      let mean = sum / n, up = 0, nu = 0;
      for (let y = by * 16; y < y1; y++)
        for (let i = y * w + x0, e = y * w + x1; i < e; i++) {
          let v = g[i];
          v >= mean && (up += v, nu++);
        }
      let p = nu ? up / nu : mean;
      paper[by * bw + bx] = p, min > p * 0.6 && p > 60 && grain.push(p - mean);
    }
  }
  let noise = grain.length > bw * bh * 0.02 ? percentile(grain, 0.5) / 0.8 : 0;
  return { paper, noise, bw, bh };
}
function spread(a, w, h, r, pick) {
  let t = new Float32Array(a.length), o = new Float32Array(a.length);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let v = a[y * w + x];
      for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r); k++) v = pick(v, a[y * w + k]);
      t[y * w + x] = v;
    }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let v = t[y * w + x];
      for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r); k++) v = pick(v, t[k * w + x]);
      o[y * w + x] = v;
    }
  return o;
}
function flatten(g, w, h, bg, bw, bh) {
  let row = new Float32Array(bw), at = new Int32Array(w), frac = new Float32Array(w);
  for (let x = 0; x < w; x++) {
    let f = Math.min(bw - 1, Math.max(0, (x + 0.5) / 16 - 0.5));
    at[x] = Math.min(bw - 2, Math.floor(f)), at[x] < 0 && (at[x] = 0), frac[x] = f - at[x];
  }
  for (let y = 0; y < h; y++) {
    let f = Math.min(bh - 1, Math.max(0, (y + 0.5) / 16 - 0.5)), y0 = Math.max(0, Math.min(bh - 2, Math.floor(f))), y1 = Math.min(bh - 1, y0 + 1), t = f - y0;
    for (let x = 0; x < bw; x++) row[x] = bg[y0 * bw + x] * (1 - t) + bg[y1 * bw + x] * t;
    for (let x = 0, i = y * w; x < w; x++, i++) {
      let a = at[x], p = row[a] + (row[a + 1 < bw ? a + 1 : a] - row[a]) * frac[x], v = g[i] * 255 / p;
      g[i] = v > 255 ? 255 : v;
    }
  }
}
function soften(g, w, h, wide) {
  let t = new Uint8Array(g.length), o = new Uint8Array(g.length), pass = (src, dst, step) => {
    let m = wide ? 2 * step : step;
    dst.set(src);
    for (let i = m, e = src.length - m; i < e; i++)
      dst[i] = wide ? src[i - m] + src[i + m] + 4 * (src[i - step] + src[i + step]) + 6 * src[i] + 8 >> 4 : src[i - step] + 2 * src[i] + src[i + step] + 2 >> 2;
  };
  return pass(g, t, 1), pass(t, o, w), o;
}
function skewOf(g, w, h) {
  let S = Math.max(2, Math.round(Math.max(w, h) / 900)), sw = Math.floor(w / S), sh = Math.floor(h / S);
  if (sw < 60 || sh < 40) return 0;
  let small = new Uint8Array(sw * sh);
  for (let y = 0; y < sh; y++)
    for (let x = 0; x < sw; x++) {
      let sum = 0;
      for (let k = 0; k < S; k++) {
        let r = (y * S + k) * w + x * S;
        for (let m = 0; m < S; m++) sum += g[r + m];
      }
      small[y * sw + x] = sum / (S * S) < 170 ? 1 : 0;
    }
  let xs = [], ys = [];
  for (let y = 1; y < sh - 1; y++)
    for (let x = 1; x < sw - 1; x++)
      small[y * sw + x] && !small[(y + 1) * sw + x] && (xs.push(x - sw / 2), ys.push(y - sh / 2));
  let every = Math.max(1, Math.ceil(xs.length / 4e4));
  if (xs.length < 200) return 0;
  let size = sw + sh, score = (a) => {
    let c = Math.cos(a), s = Math.sin(a), hist = new Float32Array(size + 2);
    for (let i = 0; i < xs.length; i += every) {
      let v = ys[i] * c - xs[i] * s + size / 2, k = v | 0, f = v - k;
      hist[k] += 1 - f, hist[k + 1] += f;
    }
    let t = 0;
    for (let v of hist) t += v * v;
    return t;
  }, DEG = Math.PI / 180, best = 0, flat = score(0), top = flat, look = (from, to, step) => {
    for (let a = from; a <= to + 1e-9; a += step) {
      let v = score(a * DEG);
      v > top && (top = v, best = a);
    }
  };
  return look(-8, 8, 0.5), look(best - 0.4, best + 0.4, 0.1), look(best - 0.08, best + 0.08, 0.02), Math.abs(best) >= 0.2 && Math.abs(best) < 8 && top > flat * 1.05 ? best * DEG : 0;
}
function turn(g, w, h, a) {
  let c = Math.cos(a), s = Math.sin(a), W = Math.round(w * Math.abs(c) + h * Math.abs(s)), H = Math.round(h * Math.abs(c) + w * Math.abs(s)), o = new Uint8Array(W * H).fill(255);
  for (let y = 0; y < H; y++) {
    let dy = y + 0.5 - H / 2;
    for (let x = 0, i = y * W; x < W; x++, i++) {
      let dx = x + 0.5 - W / 2, sx = dx * c - dy * s + w / 2 - 0.5, sy = dx * s + dy * c + h / 2 - 0.5;
      if (sx < 0 || sy < 0 || sx >= w - 1 || sy >= h - 1) continue;
      let x0 = sx | 0, y0 = sy | 0, fx = sx - x0, fy = sy - y0, k = y0 * w + x0;
      o[i] = (g[k] * (1 - fx) + g[k + 1] * fx) * (1 - fy) + (g[k + w] * (1 - fx) + g[k + w + 1] * fx) * fy + 0.5;
    }
  }
  return { grey: o, width: W, height: H };
}
function preparePage(rgba, w, h) {
  let g = greyOf(rgba, w * h), { paper, noise, bw, bh } = blocks(g, w, h), white = percentile(paper, 0.95), dull = percentile(paper, 0.25);
  if (white > 60 && (white < 246 || white - dull > 10 || noise > 2)) {
    let bg = spread(paper, bw, bh, 2, Math.max);
    bg = spread(bg, bw, bh, 2, Math.min);
    for (let i = 0; i < bg.length; i++) bg[i] = Math.max(bg[i], white * 0.4);
    flatten(g, w, h, bg, bw, bh);
    let rough = noise * 255 / white;
    rough > 2.5 && (g = soften(g, w, h, rough > 5));
    let left = rough * (rough > 5 ? 0.45 : rough > 2.5 ? 0.6 : 1), hist = new Uint32Array(256);
    for (let i = 0; i < g.length; i += 7) hist[g[i]]++;
    let seen = 0, black = 0;
    for (; black < 120 && (seen += hist[black]) < g.length / 7 * 4e-3; ) black++;
    let top = Math.max(black + 60, 250 - 2.5 * left), lut = new Uint8Array(256);
    for (let v = 0; v < 256; v++) lut[v] = Math.max(0, Math.min(255, Math.round((v - black) * 255 / (top - black))));
    for (let i = 0; i < g.length; i++) g[i] = lut[g[i]];
  }
  let angle = skewOf(g, w, h);
  if (!angle) return { width: w, height: h, grey: g, angle: 0, toSource: (x, y) => ({ x, y }) };
  let t = turn(g, w, h, angle), c = Math.cos(angle), s = Math.sin(angle);
  return {
    ...t,
    angle,
    toSource: (x, y) => {
      let dx = x - t.width / 2, dy = y - t.height / 2;
      return { x: dx * c - dy * s + w / 2, y: dx * s + dy * c + h / 2 };
    }
  };
}

// src/lines.ts
function shrink(g, width, height) {
  let o = new Uint8Array(width * height), fx = g.width / width, fy = g.height / height, x0 = new Int32Array(width + 1);
  for (let x = 0; x <= width; x++) x0[x] = Math.min(g.width, Math.round(x * fx));
  let row = new Uint32Array(width);
  for (let y = 0; y < height; y++) {
    let a = Math.round(y * fy), b = Math.max(a + 1, Math.min(g.height, Math.round((y + 1) * fy)));
    row.fill(0);
    for (let k = a; k < b; k++) {
      let at = k * g.width;
      for (let x = 0; x < width; x++) {
        let s = 0;
        for (let i = at + x0[x], e = at + Math.max(x0[x] + 1, x0[x + 1]); i < e; i++) s += g.grey[i];
        row[x] += s;
      }
    }
    for (let x = 0; x < width; x++) o[y * width + x] = row[x] / ((b - a) * Math.max(1, x0[x + 1] - x0[x]));
  }
  return { width, height, grey: o };
}
function levels(values, ps, every = 1) {
  let hist = new Uint32Array(256), n = 0;
  for (let i = 0; i < values.length; i += every, n++) hist[values[i]]++;
  return ps.map((p) => {
    let seen = 0;
    for (let v = 0; v < 256; v++) if ((seen += hist[v]) > p * (n - 1)) return v;
    return 255;
  });
}
function finderInput(page, longSide) {
  let scale = Math.max(1, Math.max(page.width, page.height) / longSide), s = scale > 1 ? shrink(page, Math.round(page.width / scale), Math.round(page.height / scale)) : page, w = Math.ceil(s.width / 32) * 32, h = Math.ceil(s.height / 32) * 32, [lo, hi] = levels(s.grey, [0.02, 0.9], 13), k = 1 / Math.max(40, hi - lo), px = new Float32Array(w * h);
  for (let y = 0; y < s.height; y++)
    for (let x = 0; x < s.width; x++) px[y * w + x] = Math.max(-0.25, Math.min(1.25, (hi - s.grey[y * s.width + x]) * k));
  return { px, w, h, scale };
}
var median = (a) => a.length ? a.slice().sort((x, y) => x - y)[a.length >> 1] : 0;
function withoutGrain(found, px, w, h) {
  let size = (b) => b.up + b.down, ink = found.map((b) => {
    let seen = [];
    for (let x = Math.max(0, Math.ceil(b.x0)); x < Math.min(w, b.x1); x++) {
      let y = b.y0 + (b.y1 - b.y0) * (x - b.x0) / Math.max(1, b.x1 - b.x0);
      for (let k = Math.max(0, Math.round(y - b.up)); k < Math.min(h, y + b.down); k++) seen.push(px[k * w + x]);
    }
    return seen.sort((a, c) => a - c)[Math.floor(seen.length * 0.95)] ?? 0;
  }), enough = Math.max(0, ...ink) * 0.45, strong = found.filter((_, i) => ink[i] >= enough).sort((a, c) => size(a) - size(c)), half = strong.reduce((s, b) => s + b.x1 - b.x0, 0) / 2, usual = strong.find((b) => (half -= b.x1 - b.x0) <= 0);
  return usual ? found.filter((b, i) => ink[i] >= enough || size(b) > size(usual) * 0.75) : found;
}
function bands(map) {
  let { h, w, stride, data } = map, seen = new Uint8Array(w * h), out = [], stack = [];
  for (let i = 0; i < w * h; i++) {
    if (seen[i] || data[i * stride] <= 0) continue;
    let cells = [];
    for (seen[i] = 1, stack.push(i); stack.length; ) {
      let k = stack.pop();
      cells.push(k);
      let x = k % w, y = k / w | 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          let nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          let n = ny * w + nx;
          !seen[n] && data[n * stride] > 0 && (seen[n] = 1, stack.push(n));
        }
    }
    if (cells.length < 3) continue;
    let sw = 0, sx = 0, sy = 0, x0 = 1e9, x1 = -1, best = 0;
    for (let k of cells) {
      let p = Math.min(4, data[k * stride]), x = k % w + 0.5, y = (k / w | 0) + 0.5;
      sw += p, sx += p * x, sy += p * y, x0 = Math.min(x0, x), x1 = Math.max(x1, x), best = Math.max(best, p);
    }
    if (best < 1) continue;
    let mx = sx / sw, my = sy / sw, xx = 0, xy = 0;
    for (let k of cells) {
      let p = Math.min(4, data[k * stride]), dx = k % w + 0.5 - mx;
      xx += p * dx * dx, xy += p * dx * ((k / w | 0) + 0.5 - my);
    }
    let tall2 = cells.length / Math.max(1, x1 - x0 + 1), slope = x1 - x0 > tall2 * 4 && xx > 0 ? Math.max(-0.12, Math.min(0.12, xy / xx)) : 0, ups = [], downs = [];
    for (let k of cells) {
      if (data[k * stride] < 0.5) continue;
      let x = k % w + 0.5, off = ((k / w | 0) + 0.5 - (my + slope * (x - mx))) * 4;
      ups.push(data[k * stride + 1] * 16 - off), downs.push(data[k * stride + 2] * 16 + off);
    }
    let up = median(ups), down = median(downs);
    up + down < 5 || out.push({ x0: (x0 - 0.5) * 4, x1: (x1 + 0.5) * 4, y0: (my + slope * (x0 - 0.5 - mx)) * 4, y1: (my + slope * (x1 + 0.5 - mx)) * 4, up, down });
  }
  return out;
}
var midY = (b) => (b.y0 + b.y1) / 2, tall = (b) => b.up + b.down;
function rejoin(list) {
  let out = list.slice().sort((a, b) => b.x1 - a.x1);
  for (let i = 0; i < out.length; i++)
    for (let j = i + 1; j < out.length; j++) {
      let a = out[i], b = out[j], h = Math.min(tall(a), tall(b)), gap = a.x0 - b.x1;
      if (gap > h * 0.45 || gap < -h * 0.3 || Math.abs(a.y0 - b.y1) > h * 0.2 || Math.max(tall(a), tall(b)) > h * 1.7) continue;
      let wa = a.x1 - a.x0, wb = b.x1 - b.x0;
      out[i] = { x0: b.x0, y0: b.y0, x1: a.x1, y1: a.y1, up: wa > wb ? a.up : b.up, down: wa > wb ? a.down : b.down }, out.splice(j, 1), j = i;
    }
  return out;
}
function readingOrder(list, rtl = !0) {
  if (list.length < 2) return list.map((b) => [b]);
  let h = median(list.map(tall)) || 1, cut = (items, vertical) => {
    let lo = (b) => vertical ? b.x0 : Math.min(b.y0, b.y1) - b.up * 0.4, hi = (b) => vertical ? b.x1 : Math.max(b.y0, b.y1) + b.down * 0.4, s = items.slice().sort((a, b) => lo(a) - lo(b)), groups = [[s[0]]], end = hi(s[0]);
    for (let b of s.slice(1))
      lo(b) > end + (vertical ? h * 0.5 : 0) && groups.push([]), groups[groups.length - 1].push(b), end = Math.max(end, hi(b));
    return groups.length > 1 ? groups : null;
  }, isColumn = (g) => {
    let ys = g.map(midY);
    return g.length >= 3 && Math.max(...ys) - Math.min(...ys) > 3 * h && median(g.map((b) => b.x1 - b.x0)) > h * 5;
  }, go = (items, depth) => {
    if (items.length < 2 || depth > 12) return items.map((b) => [b]);
    let cols = cut(items, !0);
    if (cols && cols.every(isColumn))
      return rtl && cols.reverse(), cols.flatMap((g) => go(g, depth + 1));
    let rows = cut(items, !1);
    if (rows) {
      let whole2 = [], k = 0;
      for (; k < rows.length; ) {
        let best = k, parts = null, acc = [];
        for (let m = k; m < rows.length; m++) {
          acc = acc.concat(rows[m]);
          let c = cut(acc, !0);
          if (!c) break;
          c.every(isColumn) && (best = m, parts = c);
        }
        if (parts) {
          rtl && parts.reverse();
          for (let g of parts) whole2.push(...go(g, depth + 1));
          k = best + 1;
        } else {
          let r = rows[k];
          whole2.push(...r.length === items.length ? [r] : go(r, depth + 1)), k++;
        }
      }
      return whole2;
    }
    return [items.slice().sort((a, b) => rtl ? b.x1 - a.x1 : a.x0 - b.x0)];
  };
  return go(list, 0);
}
var SHAPES = [
  { high: 1.12, wide: 0.9 },
  { high: 1.25, wide: 1 }
];
function lineInput(sizes, b, shape = SHAPES[0], maxWidth = 3200) {
  let len = Math.hypot(b.x1 - b.x0, b.y1 - b.y0) || 1, ux = (b.x1 - b.x0) / len, uy = (b.y1 - b.y0) / len, high = (b.up + b.down) * shape.high, side = (b.up + b.down) * 0.25, scale = high / 64, full = len + 2 * side, w = Math.min(maxWidth, Math.max(16, Math.round(full / scale * shape.wide)));
  w = Math.ceil(w / 4) * 4;
  let sx = full / w, level = 0;
  for (; level + 1 < sizes.length && scale / 2 ** level > 1.5; ) level++;
  let src = sizes[level], k = 1 / 2 ** level, grey = new Uint8Array(w * 64), top = -(b.up + (b.up + b.down) * ((shape.high - 1) / 2));
  for (let y = 0; y < 64; y++) {
    let v = top + (y + 0.5) * scale;
    for (let x = 0; x < w; x++) {
      let u = (x + 0.5) * sx - side, px = (b.x0 + ux * u - uy * v) * k - 0.5, py = (b.y0 + uy * u + ux * v) * k - 0.5, xi = Math.floor(px), yi = Math.floor(py);
      if (xi < 0 || yi < 0 || xi >= src.width - 1 || yi >= src.height - 1) {
        grey[y * w + x] = 255;
        continue;
      }
      let fx = px - xi, fy = py - yi, i = yi * src.width + xi;
      grey[y * w + x] = (src.grey[i] * (1 - fx) + src.grey[i + 1] * fx) * (1 - fy) + (src.grey[i + src.width] * (1 - fx) + src.grey[i + src.width + 1] * fx) * fy + 0.5;
    }
  }
  return { px: inkOf(grey, w), w, scale: sx };
}
function inkOf(grey, w) {
  let h = grey.length / w, some = new Uint8Array(Math.ceil(h / 2) * Math.ceil(w / 2)), n = 0;
  for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) some[n++] = grey[y * w + x];
  let [a0, m, c0] = levels(some.subarray(0, n), [0.02, 0.5, 0.98]), a = a0, c = c0, flip = m - a0 < c0 - m;
  flip && (a = 255 - c0, c = 255 - a0);
  let k = 1 / Math.max(24, c - a), px = new Float32Array(grey.length);
  for (let i = 0; i < grey.length; i++) px[i] = Math.max(-0.25, Math.min(1.25, (c - (flip ? 255 - grey[i] : grey[i])) * k));
  return px;
}

// src/bidi.ts
var RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/, DIGIT = /[0-9\u0660-\u0669\u06f0-\u06f9]/, LATIN = /[A-Za-z\u00c0-\u024f]/, PAIR = { "(": ")", ")": "(", "[": "]", "]": "[", "{": "}", "}": "{", "<": ">", ">": "<" }, isRtlLetter = (c) => RTL.test(c) && !DIGIT.test(c) && !/[\u060c\u061b\u061f\u06d4\u066a-\u066c]/.test(c);
function readingIndexes(seen, rtl = !0) {
  let n = seen.length;
  if (!rtl) return seen.map((c, at) => ({ at, c }));
  let run = new Int32Array(n).fill(-1), id = 0, i = 0;
  for (; i < n; ) {
    let c = seen[i];
    if (!LATIN.test(c) && !DIGIT.test(c)) {
      i++;
      continue;
    }
    let last = i, latin = LATIN.test(c), j = i + 1, gap = "";
    for (; j < n; ) {
      let d = seen[j];
      if (isRtlLetter(d) || /[\u060c\u061b\u061f\u06d4]/.test(d)) break;
      if (LATIN.test(d) || DIGIT.test(d)) {
        if (!(gap === "" || gap.length === 1 && /[-+/:.,]/.test(gap)) && !latin) break;
        LATIN.test(d) && (latin = !0), last = j, gap = "";
      } else gap += d;
      j++;
    }
    let a = i, b = last;
    b + 1 < n && seen[b + 1] === "%" ? b++ : a > 0 && seen[a - 1] === "%" && run[a - 1] === -1 && a--;
    for (let k2 = a; k2 <= b; k2++) run[k2] = id;
    id++, i = b + 1;
  }
  let out = [], k = n - 1;
  for (; k >= 0; )
    if (run[k] === -1)
      out.push({ at: k, c: PAIR[seen[k]] ?? seen[k] }), k--;
    else {
      let s = k;
      for (; s > 0 && run[s - 1] === run[k]; ) s--;
      let sign = seen[s] === "%" ? 1 : 0;
      for (let m = s + sign; m <= k; m++) out.push({ at: m, c: seen[m] });
      sign && out.push({ at: s, c: "%" }), k = s - 1;
    }
  return out;
}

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

// src/spaces.ts
function parseWords(text) {
  let out = /* @__PURE__ */ new Map();
  for (let line of text.split(`
`)) {
    let at = line.indexOf(":");
    if (at < 0) continue;
    let rare = -Number(line.slice(0, at)), word = "";
    for (let m of line.slice(at + 1).matchAll(/([0-9a-z])([^0-9a-z]*)/g))
      word = word.slice(0, parseInt(m[1], 36)) + m[2], out.set(word, rare);
  }
  return out;
}
var URDU_LETTER = /[\u0621-\u064A\u0671-\u06D3\u06D5]|\u0654|\u0670/, DIGIT2 = /[0-9\u06F0-\u06F9]/, LONGEST = 18;
function spacesOf(letters2, words) {
  let out = letters2.map((l) => l.had);
  for (let i = 0; i < letters2.length; ) {
    if (!URDU_LETTER.test(letters2[i].c)) {
      i++;
      continue;
    }
    let j = i;
    for (; j < letters2.length && URDU_LETTER.test(letters2[j].c); ) j++;
    let n = j - i, best = new Float64Array(n + 1).fill(-1 / 0), from = new Int32Array(n + 1);
    best[0] = 0;
    for (let b = 1; b <= n; b++) {
      let word = "", joined = 0, seam = !1;
      for (let a = b - 1; a >= 0 && b - a <= LONGEST; a--) {
        word = letters2[i + a].c + word, a + 1 < b && (joined += Math.log(1.003 - letters2[i + a + 1].space), seam ||= letters2[i + a + 1].had);
        let rare = words.get(word);
        if (rare === void 0 && seam) continue;
        let s = best[a] + joined + (rare === void 0 ? -5 - word.length : Math.min(0, rare + 7)) + (a ? Math.log(letters2[i + a].space + 3e-3) : 0);
        s > best[b] && (best[b] = s, from[b] = a);
      }
    }
    if (best[n] > -1 / 0) {
      for (let k = i + 1; k < j; k++) out[k] = !1;
      for (let b = n; b > 0; b = from[b]) from[b] && (out[i + from[b]] = !0);
    }
    i = j;
  }
  for (let i = 1; i < letters2.length; i++) DIGIT2.test(letters2[i].c) && URDU_LETTER.test(letters2[i - 1].c) && (out[i] = !0);
  for (let i = 1; i < letters2.length; i++)
    !/[\u060C\u06D4\u061B\u061F]/.test(letters2[i].c) || !out[i] || (out[i] = !1, i + 1 < letters2.length && /\p{L}/u.test(letters2[i + 1].c) && (out[i + 1] = !0));
  return out;
}

// src/spell.ts
var bit = (c) => 1 << c.charCodeAt(0) % 31, letterSet = (w) => {
  let m = 0;
  for (let c of w) m |= bit(c);
  return m;
}, count = (x) => {
  let n = 0;
  for (; x; x &= x - 1) n++;
  return n;
};
function close(a, b, k) {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let cur = [i], least = i;
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      cur.push(v), least = Math.min(least, v);
    }
    if (least > k) return !1;
    prev = cur;
  }
  return prev[b.length] <= k;
}
var add = (a, b) => {
  let m = Math.max(a, b);
  return m === -1 / 0 ? m : m + Math.log1p(Math.exp(Math.min(a, b) - m));
};
function chanceOf(c, from, to, seq, space) {
  let states = [0];
  for (let k of seq) states.push(k, 0);
  let n = states.length, at = (t, k) => {
    let row = t * c.classes;
    return k ? c.log[row + k] : add(c.log[row], c.log[row + space]);
  }, now = new Float64Array(n).fill(-1 / 0), next = new Float64Array(n);
  now[0] = at(from, 0), n > 1 && (now[1] = at(from, states[1]));
  for (let t = from + 1; t < to; t++) {
    let gap = at(t, 0);
    for (let i = 0; i < n; i++) {
      let v = now[i];
      i && (v = add(v, now[i - 1])), i > 1 && states[i] && states[i] !== states[i - 2] && (v = add(v, now[i - 2])), next[i] = v + (states[i] ? at(t, states[i]) : gap);
    }
    [now, next] = [next, now];
  }
  return n > 1 ? add(now[n - 1], now[n - 2]) : now[0];
}
var RARE = -12, likely = (share) => Math.min(0, share + 7), Speller = class {
  constructor(words, chars) {
    this.words = words;
    chars.forEach((c, i) => this.classOf.set(c, i + 1));
    for (let word of words.keys()) (this.byLength[word.length] ??= []).push({ word, set: letterSet(word) });
  }
  words;
  byLength = [];
  seen = /* @__PURE__ */ new Map();
  classOf = /* @__PURE__ */ new Map();
  near(word) {
    let out = this.seen.get(word);
    if (out) return out;
    out = [];
    let k = word.length < 5 ? 1 : 2, set = letterSet(word);
    for (let n = word.length - k; n <= word.length + k; n++)
      for (let x of this.byLength[n] ?? []) count(x.set ^ set) <= 2 * k && close(word, x.word, k) && out.push(x.word);
    return this.seen.set(word, out), out;
  }
  /** The word that was probably printed, where `word` was read between two steps. */
  mend(word, c, from, to) {
    if (word.length < 2 || to <= from || this.sure(word)) return word;
    let others = this.near(word);
    if (!others.length) return word;
    let says = this.sayer(c, from, to);
    return this.best(word, says(word) + this.worth(word) + 1, others, says);
  }
  /** How much a word speaks for itself (a logarithm: 0 for a common word, less for a rare one, much less for an unknown one). */
  worth(word) {
    let known = this.words.get(word);
    return known === void 0 ? -5 - word.length : likely(known);
  }
  /** Whether the list knows a word well enough to leave it alone. */
  sure(word) {
    return (this.words.get(word) ?? -1 / 0) > RARE;
  }
  /** Two "words" with hardly a gap between them may be one that was misread: that one, or null. `space` is the chance of the gap. */
  join(a, b, space, c, from, to) {
    let x = this.words.get(a), y = this.words.get(b), word = a + b;
    if (word.length < 4 || x === void 0 || y === void 0 || to <= from) return null;
    let others = this.near(word);
    if (!others.length) return null;
    let says = this.sayer(c, from, to), is = this.best(word, says(word) + likely(x) + likely(y) + Math.log(space + 3e-3) + 1, others, says);
    return is === word ? null : is;
  }
  /** The letters of a word run from right to left, the steps from left to right. */
  sayer(c, from, to) {
    let space = this.classOf.get(" ") ?? 0;
    return (w) => chanceOf(c, from, to, [...w].reverse().map((x) => this.classOf.get(x) ?? 0), space);
  }
  best(word, score, others, says) {
    let best = word;
    for (let w of others) {
      let common = likely(this.words.get(w));
      if (w === word || common <= score) continue;
      let s = says(w) + common;
      s > score && (best = w, score = s);
    }
    return best;
  }
};

// src/reader.ts
function startWorker() {
  let url = new URL("./worker.js", import.meta.url);
  if (typeof location > "u" || url.origin === location.origin) return new Worker(url, { type: "module", name: "urdu-ocr" });
  let script = URL.createObjectURL(new Blob([`import ${JSON.stringify(url.href)};`], { type: "text/javascript" })), w = new Worker(script, { type: "module", name: "urdu-ocr" });
  return setTimeout(() => URL.revokeObjectURL(script), 6e4), w;
}
var Readers = class {
  constructor(files, count2) {
    this.files = files;
    for (let i = 0; i < count2; i++)
      try {
        let w = startWorker();
        w.onmessage = (e) => {
          let done = this.waiting.get(e.data.id);
          this.waiting.delete(e.data.id);
          let { best, prob, log, classes } = e.data;
          done?.(best && prob && log && classes ? { best, prob, log, classes } : null);
        }, w.onerror = (e) => {
          e.preventDefault(), this.drop(w);
        }, w.postMessage({ module: files.module, model: files.model }), this.workers.push(w);
      } catch {
        break;
      }
  }
  files;
  workers = [];
  waiting = /* @__PURE__ */ new Map();
  next = 0;
  local = null;
  drop(w) {
    this.workers = this.workers.filter((x) => x !== w), w.terminate();
    for (let done of this.waiting.values()) done(null);
    this.waiting.clear();
  }
  here(px, w) {
    return this.local ??= new Nets(this.files.module, this.files.model), this.local.read(px, w);
  }
  /** Reads every line, the long ones first so no worker is left with one at the end. */
  async readAll(lines, onEach) {
    let out = [], queue = lines.map((_, i) => i).sort((a, b) => lines[b].w - lines[a].w), done = 0, lane = async (w) => {
      for (; ; ) {
        let i = queue.shift();
        if (i === void 0) return;
        let l = lines[i], r = null;
        if (w && this.workers.includes(w)) {
          let id = this.next++;
          r = await new Promise((resolve) => {
            let t = setTimeout(() => this.waiting.has(id) && this.drop(w), 3e4);
            this.waiting.set(id, (v) => {
              clearTimeout(t), resolve(v);
            }), w.postMessage({ id, px: l.px, w: l.w });
          });
        }
        out[i] = r ?? this.here(l.px, l.w), onEach?.(++done);
      }
    };
    return await Promise.all(this.workers.length ? this.workers.map((w) => lane(w)) : [lane(null)]), out;
  }
  close() {
    for (let w of this.workers) w.terminate();
    this.workers = [];
  }
};
function letters(r, chars) {
  let out = [], prev = 0;
  for (let t = 0; t < r.best.length; t++) {
    let k = r.best[t];
    if (k && k !== prev) out.push({ c: chars[k - 1], from: t, to: t + 1, p: r.prob[t] });
    else if (k && k === prev) {
      let g = out[out.length - 1];
      g.to = t + 1, g.p = Math.max(g.p, r.prob[t]);
    }
    prev = k;
  }
  return out;
}
var LETTER = /\p{L}/u, URDU_WORD = new RegExp(`(?:${URDU_LETTER.source})+`, "g"), RTL_LETTER = /(?=\p{L})\p{Script=Arabic}/u, textOf = (word) => word.map((m) => m.c).join("");
function span(word, g, r) {
  let ends = word.map((m) => m.at), first = Math.min(...ends), last = Math.max(...ends), from = Math.max(0, g[first].from - 6), to = Math.min(r.best.length, g[last].to + 6);
  for (let i = first - 1; i >= 0; i--)
    if (g[i].c !== " ") {
      from = Math.max(from, g[i].to);
      break;
    }
  for (let i = last + 1; i < g.length; i++)
    if (g[i].c !== " ") {
      to = Math.min(to, g[i].from);
      break;
    }
  return [from, to];
}
function toLine(r, b, scale, chars, list, speller) {
  let g = letters(r, chars);
  for (; g.length && g[0].c === " "; ) g.shift();
  for (; g.length && g[g.length - 1].c === " "; ) g.pop();
  if (!g.length) return null;
  let rtl = 0, other = 0;
  for (let x of g) RTL_LETTER.test(x.c) ? rtl++ : LETTER.test(x.c) && other++;
  let order = readingIndexes(g.map((x) => x.c), rtl >= other || rtl > 2), marks = [], spaceAt = chars.indexOf(" ") + 1, had = !1;
  for (let { at, c } of order) {
    if (c === " ") {
      had = !0;
      continue;
    }
    let last = marks[marks.length - 1], space = 0;
    if (last) {
      let [a, z] = at < last.at ? [g[at], g[last.at]] : [g[last.at], g[at]], [from, to] = a.to < z.from ? [a.to, z.from] : [a.to - 1, z.from + 1];
      for (let t = Math.max(0, from); t < Math.min(to, r.best.length); t++) space = Math.max(space, Math.exp(r.log[t * r.classes + spaceAt]));
    }
    marks.push({ at, c, space, had: had && !!last }), had = !1;
  }
  let spaced = spacesOf(marks, list), wordEnd = (i) => {
    let j = i;
    for (; j < marks.length && URDU_LETTER.test(marks[j].c) && (j === i || !spaced[j]); ) j++;
    return j;
  };
  for (let i = 0; i < marks.length; ) {
    let j = wordEnd(i);
    if (j === i) {
      i++;
      continue;
    }
    let k = j < marks.length && spaced[j] && !marks[j].had && marks[j].space < 0.05 ? wordEnd(j) : j, pair = marks.slice(i, k), one = k > j ? speller.join(textOf(marks.slice(i, j)), textOf(marks.slice(j, k)), marks[j].space, r, ...span(pair, g, r)) : null;
    if (one) {
      spaced[j] = !1, pair.forEach((m, n) => m.c = n ? "" : one), i = k;
      continue;
    }
    let word = marks.slice(i, j), was = textOf(word), is = speller.mend(was, r, ...span(word, g, r));
    is !== was && word.forEach((m, n) => m.c = n ? "" : is), i = j;
  }
  let side = (b.up + b.down) * 0.25, len = Math.hypot(b.x1 - b.x0, b.y1 - b.y0) || 1, place = (t) => {
    let u = t * 4 * scale - side;
    return { x: b.x0 + (b.x1 - b.x0) / len * u, y: b.y0 + (b.y1 - b.y0) / len * u };
  }, words = [], cur = null, flush = () => {
    if (!cur) return;
    let a = place(cur.from), z = place(cur.to);
    words.push({
      text: cur.text,
      x0: a.x,
      x1: Math.max(a.x + 1, z.x),
      y0: Math.min(a.y, z.y) - b.up,
      y1: Math.max(a.y, z.y) + b.down,
      confidence: 100 * cur.p.reduce((s, v) => s + v, 0) / cur.p.length
    }), cur = null;
  };
  if (marks.forEach(({ at, c }, i) => {
    let x = g[at];
    spaced[i] && flush(), cur ??= { text: "", from: x.from, to: x.to, p: [] }, cur.text += c, cur.from = Math.min(cur.from, x.from), cur.to = Math.max(cur.to, x.to), cur.p.push(x.p);
  }), flush(), !words.length) return null;
  let score = 0;
  for (let v of r.prob) score += Math.log(v);
  let doubtful = score < -1;
  for (let w of words)
    for (let m of w.text.matchAll(URDU_WORD))
      score += speller.worth(m[0]), doubtful ||= !speller.sure(m[0]);
  return {
    words,
    box: { x0: b.x0, y0: Math.min(b.y0, b.y1) - b.up, x1: b.x1, y1: Math.max(b.y0, b.y1) + b.down },
    text: words.map((w) => w.text).join(" "),
    confidence: words.reduce((s, w) => s + w.confidence, 0) / words.length,
    foreign: other > rtl && other >= 3,
    score,
    doubtful
  };
}
function findLines(nets, page) {
  let look = (longSide) => {
    let { px, w, h, scale: scale2 } = finderInput(page, longSide);
    return { found: withoutGrain(bands(nets.find(px, h, w)), px, w, h), scale: scale2 };
  }, { found, scale } = look(1440);
  if (found.length > 3 && scale > 1.3) {
    let s = found.map((b) => b.up + b.down).sort((a, b) => a - b);
    s[s.length >> 1] < 12 && ({ found, scale } = look(2400));
  }
  return rejoin(found.map((b) => ({ x0: b.x0 * scale, y0: b.y0 * scale, x1: b.x1 * scale, y1: b.y1 * scale, up: b.up * scale, down: b.down * scale })));
}
function createUrdu(files, workers) {
  let finder = new Nets(files.module, files.finder), chars = [...modelHeader(files.model).chars], speller = new Speller(files.words, chars), readers = new Readers(files, workers);
  return {
    async recognize(page, onProgress) {
      let rows = readingOrder(findLines(finder, page), !0), flat = rows.flat(), half = shrink(page, page.width >> 1, page.height >> 1), sizes = [page, half, shrink(half, half.width >> 1, half.height >> 1)], readIn = async (list, shape, report) => {
        let inputs = list.map((b) => lineInput(sizes, b, SHAPES[shape])), raw = await readers.readAll(inputs, (n2) => report(n2 / list.length));
        return list.map((b, i) => toLine(raw[i], b, inputs[i].scale, chars, files.words, speller));
      }, found = await readIn(flat, 0, (p) => onProgress?.(p * 0.7)), doubtful = flat.map((_, i) => i).filter((i) => found[i]?.doubtful && !found[i].foreign), again = await readIn(doubtful.map((i) => flat[i]), 1, (p) => onProgress?.(0.7 + p * 0.3));
      doubtful.forEach((i, n2) => {
        let other = again[n2];
        other && other.score > found[i].score && (found[i] = other);
      });
      let k = 0, read = rows.map((row) => row.map(() => found[k++] ?? null).filter((l) => l !== null && !(l.confidence < 45 && l.text.length < 12))), tall2 = (l) => l.box.y1 - l.box.y0, print = read.flat().filter((l) => LETTER.test(l.text) || l.text.length > 2).map(tall2).sort((x, y) => x - y), least = print.length ? print[print.length >> 1] * 0.5 : page.height * 8e-3, speck = print.length ? /^[\p{P}\p{S}0\u06F0\u0660]{1,2}$/u : /^[\p{P}\p{S}\p{N}]{1,2}$/u, out = read.map((r) => r.filter((l) => !speck.test(l.text) || tall2(l) >= least)).filter((r) => r.length), lines = out.flat(), n = lines.reduce((s, l) => s + l.text.length, 0) || 1;
      return {
        rows: out,
        lines,
        text: out.map((r) => r.map((l) => l.text).join("   ")).join(`
`) + (out.length ? `
` : ""),
        confidence: lines.reduce((s, l) => s + l.confidence * l.text.length, 0) / n
      };
    },
    terminate() {
      readers.close();
    }
  };
}

// src/index.ts
async function load(name, folder) {
  let url = new URL(name, folder);
  if (url.protocol === "file:")
    return (await import(
      /* webpackIgnore: true */
      /* @vite-ignore */
      "node:fs/promises"
    )).readFile(url);
  let r = await fetch(url);
  if (!r.ok) throw new Error(`${url.href} answered ${r.status}`);
  return new Uint8Array(await r.arrayBuffer());
}
var whole = (b) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
async function createReader(options = {}) {
  let here = new URL("../model/", import.meta.url), folder = options.models === void 0 ? here : new URL(String(options.models).replace(/\/?$/, "/"), typeof location > "u" ? here : location.href), [wasm, model, finder, words] = await Promise.all(["nn.wasm", "reader.bin", "finder.bin", "words.txt"].map((f) => load(f, folder))), files = {
    module: await WebAssembly.compile(whole(wasm)),
    model: whole(model),
    finder: whole(finder),
    words: parseWords(new TextDecoder().decode(words))
  }, cores = typeof navigator > "u" ? 1 : navigator.hardwareConcurrency ?? 2, engine = createUrdu(files, options.workers ?? Math.max(1, Math.min(4, cores - 1))), last = Promise.resolve();
  return {
    read(picture, onProgress) {
      let job = last.then(() => readPage(engine, picture, onProgress));
      return last = job.catch(() => {
      }), job;
    },
    close: () => engine.terminate()
  };
}
async function readPage(engine, picture, onProgress) {
  let { width, height, data } = picture;
  if (!(width > 0 && height > 0) || data.length < width * height * 4) throw new Error("expected width x height pixels of four bytes each");
  let page = preparePage(data, width, height), back = (b) => {
    if (!page.angle) return { x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1 };
    let at = [page.toSource(b.x0, b.y0), page.toSource(b.x1, b.y0), page.toSource(b.x0, b.y1), page.toSource(b.x1, b.y1)];
    return { x0: Math.min(...at.map((p) => p.x)), y0: Math.min(...at.map((p) => p.y)), x1: Math.max(...at.map((p) => p.x)), y1: Math.max(...at.map((p) => p.y)) };
  }, r = await engine.recognize(page, onProgress);
  return {
    text: r.text,
    confidence: r.confidence,
    lines: r.lines.map((l) => ({
      text: l.text,
      box: back(l.box),
      confidence: l.confidence,
      words: l.words.map((w) => ({ text: w.text, box: back(w), confidence: w.confidence }))
    }))
  };
}
async function pixelsOf(source, longestSide = 5e3) {
  let bitmap = await createImageBitmap(source), k = Math.min(1, longestSide / Math.max(bitmap.width, bitmap.height)), width = Math.max(1, Math.round(bitmap.width * k)), height = Math.max(1, Math.round(bitmap.height * k)), g = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: !0 });
  return g.fillStyle = "#fff", g.fillRect(0, 0, width, height), g.drawImage(bitmap, 0, 0, width, height), bitmap.close(), g.getImageData(0, 0, width, height);
}
export {
  createReader,
  pixelsOf
};
