/**
 * The colour tab's scopes, worked out from a picture's own pixels: a
 * waveform, an RGB parade, a vectorscope with the skin line, and levels
 * (#665). Here is where the light falls; `scope-paint.ts` draws it. Pure
 * maths, so a unit test can check where a pixel lands.
 */

export const SCOPES = ["waveform", "parade", "vectorscope", "levels"] as const;
export type Scope = (typeof SCOPES)[number];

/** The canvas, and the field in it, in the page's px at full size. */
export const W = 262;
export const H = 192;
export const PAD = 14;
export const LEFT = 17;
export const FIELD = 228;
export const TALL = 164;
export const BAND = 68;
/** Left edges of the parade's three fields, from LEFT: */
export const BANDS = [0, 80, 160] as const;
/** The vectorscope's px per unit of Cb or Cr. */
export const SPREAD = 160;
/** A trace is worked out two to one. */
export const LAYER = 2;

export type Px = { data: Uint8ClampedArray; width: number; height: number };

/** Rec.709 luma of 8-bit R, G, B, from 0 to 1. */
export const luma = (r: number, g: number, b: number) =>
  (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

/** Rec.709 Cb and Cr of 8-bit R, G, B, each from -0.5 to 0.5. */
export function chroma(r: number, g: number, b: number): [number, number] {
  const y = luma(r, g, b);
  return [(b / 255 - y) / 1.8556, (r / 255 - y) / 1.5748];
}

/** Where a level of 0..1 is, down the canvas: 100 at PAD + 2, 0 at PAD + TALL - 2. */
export function levelAt(v: number): number {
  return PAD + 2 + (1 - v) * (TALL - 4);
}

/** Where chroma is on the canvas; the middle is (LEFT + FIELD / 2, PAD + TALL / 2). */
export function chromaAt(cb: number, cr: number): [number, number] {
  return [LEFT + FIELD / 2 + cb * SPREAD, PAD + TALL / 2 - cr * SPREAD];
}

const BARS = [
  ["R", 191, 0, 0],
  ["Yl", 191, 191, 0],
  ["G", 0, 191, 0],
  ["Cy", 0, 191, 191],
  ["B", 0, 0, 191],
  ["Mg", 191, 0, 191],
] as const;

/** The six targets at 75%, and the skin line's end (76 px out at 123 degrees from the Cb axis). */
export function targets() {
  const at = BARS.map(([name, r, g, b]) => {
    const [cb, cr] = chroma(r, g, b);
    const [x, y] = chromaAt(cb, cr);
    return { name, cb, cr, x, y };
  });
  const a = (123 * Math.PI) / 180;
  const [x, y] = chromaAt(0, 0);
  return { at, skin: { x: x + Math.cos(a) * 76, y: y - Math.sin(a) * 76 } };
}

/**
 * How much light falls on each pixel of a layer W * LAYER by H * LAYER, smoothed. `light` is one
 * array, or three for the parade; `colour` is the waveform's only: the mean R, G, B (0..255)
 * there, 3 per pixel, meaningful only where light is above 0.
 */
export type Trace = { light: Float32Array[]; colour?: Float32Array };

const WIDE = W * LAYER;
const HIGH = H * LAYER;

/** A plane of the layer being splatted on, and the box its light is in. */
type Plane = { a: Float32Array; n: number; x0: number; x1: number; y0: number; y1: number };

/** `n` numbers to a pixel: the first is the count, any others are summed beside it. */
const plane = (n: number): Plane => ({
  a: new Float32Array(WIDE * HIGH * n),
  n,
  x0: WIDE,
  x1: 0,
  y0: HIGH,
  y1: 0,
});

/** Shares one pixel between the four round (x, y), in layer pixels. */
function splat(p: Plane, x: number, y: number, r: number, g: number, b: number) {
  const fx = x - 0.5;
  const fy = y - 0.5;
  const i = fx | 0;
  const j = fy | 0;
  const u = fx - i;
  const t = fy - j;
  if (i < p.x0) p.x0 = i;
  if (i + 1 > p.x1) p.x1 = i + 1;
  if (j < p.y0) p.y0 = j;
  if (j + 1 > p.y1) p.y1 = j + 1;
  const { a, n } = p;
  const o = (j * WIDE + i) * n;
  const down = o + WIDE * n;
  const nw = (1 - u) * (1 - t);
  const ne = u * (1 - t);
  const sw = (1 - u) * t;
  const se = u * t;
  a[o] = (a[o] as number) + nw;
  a[o + n] = (a[o + n] as number) + ne;
  a[down] = (a[down] as number) + sw;
  a[down + n] = (a[down + n] as number) + se;
  if (n === 1) return;
  a[o + 1] = (a[o + 1] as number) + r * nw;
  a[o + 2] = (a[o + 2] as number) + g * nw;
  a[o + 3] = (a[o + 3] as number) + b * nw;
  a[o + 5] = (a[o + 5] as number) + r * ne;
  a[o + 6] = (a[o + 6] as number) + g * ne;
  a[o + 7] = (a[o + 7] as number) + b * ne;
  a[down + 1] = (a[down + 1] as number) + r * sw;
  a[down + 2] = (a[down + 2] as number) + g * sw;
  a[down + 3] = (a[down + 3] as number) + b * sw;
  a[down + 5] = (a[down + 5] as number) + r * se;
  a[down + 6] = (a[down + 6] as number) + g * se;
  a[down + 7] = (a[down + 7] as number) + b * se;
}

/** A gaussian of spread `s`, reaching 2.6 of them each way, adding up to 1. */
function gaussian(s: number): Float32Array {
  const reach = Math.ceil(s * 2.6);
  const k = Float32Array.from({ length: reach * 2 + 1 }, (_, i) =>
    Math.exp(-((i - reach) ** 2) / (2 * s * s)),
  );
  const sum = k.reduce((a, b) => a + b);
  return k.map((v) => v / sum);
}

/** Blurs a plane across, then down, going only where there's light and skipping empty pixels. */
function blur(p: Plane, s: number): Float32Array {
  const { a, n } = p;
  const out = new Float32Array(a.length);
  if (p.x1 < p.x0) return out;
  const k = gaussian(s);
  const reach = (k.length - 1) / 2;
  const x0 = Math.max(0, p.x0 - reach);
  const x1 = Math.min(WIDE - 1, p.x1 + reach);
  const y0 = Math.max(0, p.y0 - reach);
  const y1 = Math.min(HIGH - 1, p.y1 + reach);
  const across = new Float32Array(a.length);
  spread(a, across, n, k, p.x0, p.x1, p.y0, p.y1, 1, x0, x1);
  spread(across, out, n, k, x0, x1, p.y0, p.y1, WIDE, y0, y1);
  return out;
}

/**
 * One pass: each lit pixel of the box adds itself to those `step` apart, staying between `lo`
 * and `hi` (columns when step is 1, rows when it's WIDE).
 */
function spread(
  from: Float32Array,
  to: Float32Array,
  n: number,
  k: Float32Array,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  step: number,
  lo: number,
  hi: number,
) {
  const reach = (k.length - 1) / 2;
  const by = step * n;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const i = (y * WIDE + x) * n;
      const v = from[i] as number;
      if (v === 0) continue;
      const at = step === 1 ? x : y;
      const first = Math.max(-reach, lo - at);
      const last = Math.min(reach, hi - at);
      let q = i + first * by;
      if (n === 1) {
        for (let d = first; d <= last; d++, q += by) {
          to[q] = (to[q] as number) + v * (k[d + reach] as number);
        }
        continue;
      }
      const r = from[i + 1] as number;
      const g = from[i + 2] as number;
      const b = from[i + 3] as number;
      for (let d = first; d <= last; d++, q += by) {
        const w = k[d + reach] as number;
        to[q] = (to[q] as number) + v * w;
        to[q + 1] = (to[q + 1] as number) + r * w;
        to[q + 2] = (to[q + 2] as number) + g * w;
        to[q + 3] = (to[q + 3] as number) + b * w;
      }
    }
  }
}

/** A blurred plane as light: each pixel's count over `unit`, so a picture's size doesn't matter. */
function lit(p: Plane, s: number, unit: number): Float32Array {
  const soft = blur(p, s);
  for (let i = 0; i < soft.length; i++) soft[i] = (soft[i] as number) / unit;
  return soft;
}

/** The light across a picture: its luma, keeping the mean colour of what lands at each place. */
function waveTrace(src: Px): Trace {
  const { data, width, height } = src;
  const p = plane(4);
  const unit = (width * height) / (FIELD * LAYER) / 52;
  for (let x = 0; x < width; x++) {
    const across = (LEFT + ((x + 0.5) / width) * FIELD) * LAYER;
    for (let i = x * 4; i < data.length; i += width * 4) {
      const r = data[i] as number;
      const g = data[i + 1] as number;
      const b = data[i + 2] as number;
      splat(p, across, levelAt(luma(r, g, b)) * LAYER, r, g, b);
    }
  }
  const soft = blur(p, 2.1);
  const light = new Float32Array(WIDE * HIGH);
  const colour = new Float32Array(WIDE * HIGH * 3);
  for (let i = 0; i < light.length; i++) {
    const n = soft[i * 4] as number;
    if (n === 0) continue;
    light[i] = n / unit;
    colour[i * 3] = (soft[i * 4 + 1] as number) / n;
    colour[i * 3 + 1] = (soft[i * 4 + 2] as number) / n;
    colour[i * 3 + 2] = (soft[i * 4 + 3] as number) / n;
  }
  return { light: [light], colour };
}

/** Red, green and blue levels across the picture, each in its own band. */
function paradeTrace(src: Px): Trace {
  const { data, width, height } = src;
  const unit = (width * height) / (BAND * LAYER) / 52;
  const down = Float32Array.from({ length: 256 }, (_, v) => levelAt(v / 255) * LAYER);
  const light = BANDS.map((left, c) => {
    const p = plane(1);
    for (let x = 0; x < width; x++) {
      const across = (LEFT + left + ((x + 0.5) / width) * BAND) * LAYER;
      for (let i = x * 4 + c; i < data.length; i += width * 4) {
        splat(p, across, down[data[i] as number] as number, 0, 0, 0);
      }
    }
    return lit(p, 2.1, unit);
  });
  return { light };
}

/** Each pixel where its chroma is. */
function vectorTrace(src: Px): Trace {
  const { data, width, height } = src;
  const p = plane(1);
  for (let i = 0; i < data.length; i += 4) {
    const [cb, cr] = chroma(data[i] as number, data[i + 1] as number, data[i + 2] as number);
    const [x, y] = chromaAt(cb, cr);
    splat(p, x * LAYER, y * LAYER, 0, 0, 0);
  }
  return { light: [lit(p, 2.6, (width * height) / 2600)] };
}

export function traceOf(scope: "waveform" | "parade" | "vectorscope", src: Px): Trace {
  if (scope === "waveform") return waveTrace(src);
  return scope === "parade" ? paradeTrace(src) : vectorTrace(src);
}

/** The spread of the gaussian a level is smoothed by, in brightnesses, and how far it reaches. */
const SIGMA = 4;
const REACH = SIGMA * 3;
const KERNEL = Array.from({ length: REACH * 2 + 1 }, (_, i) =>
  Math.exp(-((i - REACH) ** 2) / (2 * SIGMA ** 2)),
);

/**
 * Levels: how full each of 256 brightnesses is for red, green and blue, smoothed, 1 at the
 * fullest of all.
 */
export function levelsOf(src: Px): [Float32Array, Float32Array, Float32Array] {
  const bins = [new Float32Array(256), new Float32Array(256), new Float32Array(256)] as const;
  const [red, green, blue] = bins;
  const { data } = src;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i] as number;
    const g = data[i + 1] as number;
    const b = data[i + 2] as number;
    red[r] = (red[r] as number) + 1;
    green[g] = (green[g] as number) + 1;
    blue[b] = (blue[b] as number) + 1;
  }
  let most = 0;
  const soft = bins.map((bin) =>
    Float32Array.from({ length: 256 }, (_, x) => {
      let sum = 0;
      let n = 0;
      for (let d = -REACH; d <= REACH; d++) {
        const v = bin[x + d];
        if (v === undefined) continue;
        const k = KERNEL[d + REACH] as number;
        sum += v * k;
        n += k;
      }
      most = Math.max(most, sum / n);
      return sum / n;
    }),
  );
  for (const s of soft) for (let x = 0; x < 256; x++) s[x] = (s[x] as number) / (most || 1);
  return soft as [Float32Array, Float32Array, Float32Array];
}
