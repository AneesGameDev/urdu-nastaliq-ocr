// The few neural-network steps our Urdu OCR needs, as a tiny WebAssembly module (no libraries).
// Build: node engine/build.mjs (Zig's C compiler). Every array is float32; pictures are height x width x channels.
// Weights for `mm` and `lstm` come in panels of 8 outputs (see the constructor in src/nets.ts).
#include <wasm_simd128.h>
typedef float f32;
typedef int i32;
typedef v128_t v;
#define ld wasm_v128_load
#define st wasm_v128_store
#define add wasm_f32x4_add
#define sub wasm_f32x4_sub
#define mul wasm_f32x4_mul
#define vmax wasm_f32x4_pmax
#define vmin wasm_f32x4_pmin
#define splat wasm_f32x4_splat
#define ldsplat wasm_v128_load32_splat
#define EXPORT(name) __attribute__((export_name(#name)))

// ---------- memory: a simple stack ----------
extern unsigned char __heap_base;
static unsigned long top = 0;
EXPORT(alloc) void *alloc(unsigned long n) {
  if (!top) top = ((unsigned long)&__heap_base + 63) & ~63ul;
  unsigned long p = top;
  top = (top + n + 63) & ~63ul;
  unsigned long have = __builtin_wasm_memory_size(0) << 16;
  if (top > have && __builtin_wasm_memory_grow(0, (top - have + 65535) >> 16) == (unsigned long)-1) return 0;
  return (void *)p;
}
EXPORT(mark) unsigned long mark(void) { return top; }
EXPORT(release) void release(unsigned long p) { top = p; }

// ---------- matrix multiply ----------
// out[rows][cout] = in[rows][cin] * w + bias (+ res) ; relu when asked. cout is a multiple of 8.
EXPORT(mm) void mm(const f32 *in, i32 rows, i32 cin, i32 cout, const f32 *w, const f32 *bias, const f32 *res, i32 relu, f32 *out) {
  const v zero = splat(0);
  for (i32 p = 0; p < cout; p += 8) {
    const f32 *panel = w + (long)p * cin;
    const v b0 = ld(bias + p), b1 = ld(bias + p + 4);
    i32 r = 0;
    for (; r + 4 <= rows; r += 4) {
      const f32 *a = in + (long)r * cin, *wp = panel;
      v s00 = b0, s01 = b1, s10 = b0, s11 = b1, s20 = b0, s21 = b1, s30 = b0, s31 = b1;
      for (i32 j = 0; j < cin; j++, wp += 8) {
        const v w0 = ld(wp), w1 = ld(wp + 4);
        v x = ldsplat(a + j);
        s00 = add(s00, mul(x, w0)); s01 = add(s01, mul(x, w1));
        x = ldsplat(a + cin + j);
        s10 = add(s10, mul(x, w0)); s11 = add(s11, mul(x, w1));
        x = ldsplat(a + 2 * cin + j);
        s20 = add(s20, mul(x, w0)); s21 = add(s21, mul(x, w1));
        x = ldsplat(a + 3 * cin + j);
        s30 = add(s30, mul(x, w0)); s31 = add(s31, mul(x, w1));
      }
      f32 *o = out + (long)r * cout + p;
      if (res) {
        const f32 *q = res + (long)r * cout + p;
        s00 = add(s00, ld(q)); s01 = add(s01, ld(q + 4));
        s10 = add(s10, ld(q + cout)); s11 = add(s11, ld(q + cout + 4));
        s20 = add(s20, ld(q + 2 * cout)); s21 = add(s21, ld(q + 2 * cout + 4));
        s30 = add(s30, ld(q + 3 * cout)); s31 = add(s31, ld(q + 3 * cout + 4));
      }
      if (relu) {
        s00 = vmax(zero, s00); s01 = vmax(zero, s01); s10 = vmax(zero, s10); s11 = vmax(zero, s11);
        s20 = vmax(zero, s20); s21 = vmax(zero, s21); s30 = vmax(zero, s30); s31 = vmax(zero, s31);
      }
      st(o, s00); st(o + 4, s01); st(o + cout, s10); st(o + cout + 4, s11);
      st(o + 2 * cout, s20); st(o + 2 * cout + 4, s21); st(o + 3 * cout, s30); st(o + 3 * cout + 4, s31);
    }
    for (; r < rows; r++) {
      const f32 *a = in + (long)r * cin, *wp = panel;
      v s0 = b0, s1 = b1;
      for (i32 j = 0; j < cin; j++, wp += 8) {
        const v x = ldsplat(a + j);
        s0 = add(s0, mul(x, ld(wp))); s1 = add(s1, mul(x, ld(wp + 4)));
      }
      if (res) { const f32 *q = res + (long)r * cout + p; s0 = add(s0, ld(q)); s1 = add(s1, ld(q + 4)); }
      if (relu) { s0 = vmax(zero, s0); s1 = vmax(zero, s1); }
      f32 *o = out + (long)r * cout + p;
      st(o, s0); st(o + 4, s1);
    }
  }
}

// ---------- convolutions ----------
// A copy of in[h][w][c] with p zero cells all round.
static f32 *padded(const f32 *in, i32 h, i32 w, i32 c, i32 p) {
  const long W = w + 2 * p, row = W * c;
  f32 *o = alloc((unsigned long)(h + 2 * p) * row * 4);
  if (!o) return 0;
  __builtin_memset(o, 0, (unsigned long)p * row * 4);
  for (i32 y = 0; y < h; y++) {
    f32 *d = o + (y + p) * row;
    __builtin_memset(d, 0, (unsigned long)p * c * 4);
    __builtin_memcpy(d + (long)p * c, in + (long)y * w * c, (unsigned long)w * c * 4);
    __builtin_memset(d + (long)(p + w) * c, 0, (unsigned long)p * c * 4);
  }
  __builtin_memset(o + (h + p) * row, 0, (unsigned long)p * row * 4);
  return o;
}
// Depthwise k x k, then relu. Weights: [k*k][c]. c is a multiple of 8.
EXPORT(dw) i32 dw(const f32 *in, i32 h, i32 w, i32 c, i32 k, i32 sy, i32 sx, const f32 *wt, const f32 *bias, f32 *out) {
  const unsigned long m = top;
  const i32 p = k / 2;
  const long W = w + 2 * p;
  const f32 *src = padded(in, h, w, c, p);
  if (!src) return 1;
  const i32 oh = (h + sy - 1) / sy, ow = (w + sx - 1) / sx;
  const v zero = splat(0);
  for (i32 y = 0; y < oh; y++)
    for (i32 x = 0; x < ow; x++) {
      const f32 *a = src + ((long)y * sy * W + x * sx) * c;
      f32 *o = out + ((long)y * ow + x) * c;
      for (i32 q = 0; q < c; q += 8) {
        v s0 = ld(bias + q), s1 = ld(bias + q + 4);
        const f32 *t = wt + q;
        for (i32 ky = 0; ky < k; ky++) {
          const f32 *b = a + ky * W * c + q;
          for (i32 kx = 0; kx < k; kx++, b += c, t += c) {
            s0 = add(s0, mul(ld(b), ld(t)));
            s1 = add(s1, mul(ld(b + 4), ld(t + 4)));
          }
        }
        st(o + q, vmax(zero, s0)); st(o + q + 4, vmax(zero, s1));
      }
    }
  top = m;
  return 0;
}
// Ordinary k x k convolution with the same step both ways, then relu. Weights packed for `mm`, inputs in order y, x, channel.
EXPORT(conv) i32 conv(const f32 *in, i32 h, i32 w, i32 c, i32 k, i32 s, i32 cout, const f32 *wt, const f32 *bias, f32 *out) {
  const unsigned long m = top;
  const i32 p = k / 2, oh = (h + s - 1) / s, ow = (w + s - 1) / s;
  const long W = w + 2 * p;
  const i32 n = k * k * c;
  const f32 *src = padded(in, h, w, c, p);
  f32 *rows = alloc((unsigned long)ow * n * 4);
  if (!src || !rows) return 1;
  for (i32 y = 0; y < oh; y++) {
    for (i32 x = 0; x < ow; x++)
      for (i32 ky = 0; ky < k; ky++)
        __builtin_memcpy(rows + (long)x * n + ky * k * c, src + ((long)(y * s + ky) * W + x * s) * c, (unsigned long)k * c * 4);
    mm(rows, ow, n, cout, wt, bias, 0, 1, out + (long)y * ow * cout);
  }
  top = m;
  return 0;
}
// Doubles a picture's size (nearest) and adds it to another: out[2h][2w][c] += in, cut to oh x ow.
EXPORT(upadd) void upadd(const f32 *in, i32 h, i32 w, i32 c, f32 *out, i32 oh, i32 ow) {
  for (i32 y = 0; y < oh; y++)
    for (i32 x = 0; x < ow; x++) {
      const i32 sy = y / 2 < h ? y / 2 : h - 1, sx = x / 2 < w ? x / 2 : w - 1;
      const f32 *a = in + ((long)sy * w + sx) * c;
      f32 *o = out + ((long)y * ow + x) * c;
      for (i32 q = 0; q < c; q += 4) st(o + q, add(ld(o + q), ld(a + q)));
    }
}
// [h][w][c] -> [w][h*c], channel first as PyTorch's reshape has it: out[x][ch*h + y].
EXPORT(columns) void columns(const f32 *in, i32 h, i32 w, i32 c, f32 *out) {
  for (i32 y = 0; y < h; y++)
    for (i32 x = 0; x < w; x++)
      for (i32 q = 0; q < c; q++) out[(long)x * h * c + q * h + y] = in[((long)y * w + x) * c + q];
}

// ---------- LSTM ----------
static inline v vexp(v x) {
  x = vmax(splat(-87.f), vmin(splat(87.f), x));
  const v t = add(mul(x, splat(1.44269504f)), splat(0.5f));
  const v n = wasm_f32x4_floor(t);
  const v f = sub(sub(x, mul(n, splat(0.693359375f))), mul(n, splat(-2.12194440e-4f)));
  v y = splat(1.9875691500e-4f);
  y = add(mul(y, f), splat(1.3981999507e-3f));
  y = add(mul(y, f), splat(8.3334519073e-3f));
  y = add(mul(y, f), splat(4.1665795894e-2f));
  y = add(mul(y, f), splat(1.6666665459e-1f));
  y = add(mul(y, f), splat(5.0000001201e-1f));
  y = add(add(mul(mul(y, f), f), f), splat(1.f));
  const v e = wasm_i32x4_shl(wasm_i32x4_add(wasm_i32x4_trunc_sat_f32x4(n), wasm_i32x4_splat(127)), 23);
  return mul(y, e);
}
static inline v vsig(v x) { return wasm_f32x4_div(splat(1.f), add(splat(1.f), vexp(wasm_f32x4_neg(x)))); }
static inline v vtanh(v x) { return sub(mul(splat(2.f), vsig(add(x, x))), splat(1.f)); }

// One direction. in[t][ni]; wi, wh packed for 4*nh outputs (input, forget, cell, output gates); out[t][stride], written from column `at`.
EXPORT(lstm) i32 lstm(const f32 *in, i32 t, i32 ni, i32 nh, const f32 *wi, const f32 *wh, const f32 *bias, i32 back, f32 *out, i32 stride, i32 at) {
  const unsigned long m = top;
  const i32 ng = 4 * nh;
  f32 *pre = alloc((unsigned long)t * ng * 4), *c = alloc((unsigned long)nh * 4), *zero = alloc((unsigned long)nh * 4), *g = alloc((unsigned long)ng * 4);
  if (!pre || !c || !zero || !g) return 1;
  mm(in, t, ni, ng, wi, bias, 0, 0, pre);
  __builtin_memset(c, 0, (unsigned long)nh * 4);
  __builtin_memset(zero, 0, (unsigned long)nh * 4);
  const f32 *h = zero;
  for (i32 s = 0; s < t; s++) {
    const i32 k = back ? t - 1 - s : s;
    const f32 *b = pre + (long)k * ng;
    for (i32 p = 0; p + 16 <= ng; p += 16) {
      const f32 *w0 = wh + (long)p * nh, *w1 = w0 + 8 * nh;
      v a0 = ld(b + p), a1 = ld(b + p + 4), a2 = ld(b + p + 8), a3 = ld(b + p + 12);
      for (i32 j = 0; j < nh; j++, w0 += 8, w1 += 8) {
        const v x = ldsplat(h + j);
        a0 = add(a0, mul(x, ld(w0))); a1 = add(a1, mul(x, ld(w0 + 4)));
        a2 = add(a2, mul(x, ld(w1))); a3 = add(a3, mul(x, ld(w1 + 4)));
      }
      st(g + p, a0); st(g + p + 4, a1); st(g + p + 8, a2); st(g + p + 12, a3);
    }
    f32 *o = out + (long)k * stride + at;
    for (i32 j = 0; j < nh; j += 4) {
      const v i_ = vsig(ld(g + j)), f_ = vsig(ld(g + nh + j)), c_ = vtanh(ld(g + 2 * nh + j)), o_ = vsig(ld(g + 3 * nh + j));
      const v nc = add(mul(f_, ld(c + j)), mul(i_, c_));
      st(c + j, nc);
      st(o + j, mul(o_, vtanh(nc)));
    }
    h = o;
  }
  top = m;
  return 0;
}

// Best class and its probability at each step: best[t] (int), prob[t].
EXPORT(greedy) void greedy(const f32 *in, i32 t, i32 classes, i32 stride, i32 *best, f32 *prob) {
  for (i32 s = 0; s < t; s++) {
    const f32 *a = in + (long)s * stride;
    i32 b = 0;
    for (i32 k = 1; k < classes; k++) if (a[k] > a[b]) b = k;
    const v off = splat(a[b]);
    v sum = splat(0);
    i32 k = 0;
    for (; k + 4 <= classes; k += 4) sum = add(sum, vexp(sub(ld(a + k), off)));
    f32 total = wasm_f32x4_extract_lane(sum, 0) + wasm_f32x4_extract_lane(sum, 1) + wasm_f32x4_extract_lane(sum, 2) + wasm_f32x4_extract_lane(sum, 3);
    for (; k < classes; k++) total += wasm_f32x4_extract_lane(vexp(splat(a[k] - a[b])), 0);
    best[s] = b;
    prob[s] = 1.f / total;
  }
}
EXPORT(sigmoid) void sigmoid(f32 *a, i32 n) {
  for (i32 k = 0; k < n; k += 4) st(a + k, vsig(ld(a + k)));
}
