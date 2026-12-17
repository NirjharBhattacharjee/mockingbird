/**
 * The colour tab's scopes, worked out from a picture's own pixels: a
 * waveform, an RGB parade, a vectorscope with the skin line, and levels
 * (a line per channel over soft shading, #665). Each draws into an `ImageData` of the scope's size as light on
 * black, so it reads like the instruments it's named after. Pure maths, so
 * a unit test can check where a pixel lands.
 */

export const SCOPES = ["waveform", "parade", "vectorscope", "levels"] as const;
export type Scope = (typeof SCOPES)[number];

type Px = { data: Uint8ClampedArray; width: number; height: number };

/** Rec.709 luma of 8-bit R, G, B, from 0 to 1. */
export const luma = (r: number, g: number, b: number) =>
  (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

/** Rec.709 Cb and Cr of 8-bit R, G, B, each from -0.5 to 0.5. */
export function chroma(r: number, g: number, b: number): [number, number] {
  const y = luma(r, g, b);
  return [(b / 255 - y) / 1.8556, (r / 255 - y) / 1.5748];
}

/** Light on black: each channel's count in `acc`, scaled so a busy spot is bright and a lone pixel still shows. */
function paint(out: Px, acc: Float32Array[], tint: [number, number, number][], gain: number) {
  const n = out.width * out.height;
  for (let i = 0; i < n; i++) {
    let r = 0;
    let g = 0;
    let b = 0;
    for (let c = 0; c < acc.length; c++) {
      const v = (acc[c] as Float32Array)[i] as number;
      if (!v) continue;
      const k = Math.min(1, Math.sqrt(v * gain));
      const t = tint[c] as [number, number, number];
      r += t[0] * k;
      g += t[1] * k;
      b += t[2] * k;
    }
    out.data[i * 4] = r;
    out.data[i * 4 + 1] = g;
    out.data[i * 4 + 2] = b;
    out.data[i * 4 + 3] = 255;
  }
}

const bump = (a: Float32Array | undefined, i: number, by: number) => {
  if (a) a[i] = (a[i] ?? 0) + by;
};

/** Pure red, green and blue: the parade, and the levels' lines. */
export const RGB: [number, number, number][] = [
  [255, 70, 70],
  [70, 255, 110],
  [80, 140, 255],
];

type Rgb = [number, number, number];

/** Draws `scope` of `src` into `out`; `shades` tint the levels' shading, from the theme. */
export function drawScope(scope: Scope, src: Px, out: Px, shades: Rgb[] = RGB) {
  const { width: W, height: H } = out;
  const gain = 600 / (src.width * src.height);
  if (scope === "waveform" || scope === "parade") {
    const parade = scope === "parade";
    const acc = parade ? [0, 1, 2].map(() => new Float32Array(W * H)) : [new Float32Array(W * H)];
    const band = parade ? W / 3 : W;
    for (let y = 0; y < src.height; y++) {
      for (let x = 0; x < src.width; x++) {
        const i = (y * src.width + x) * 4;
        const [r, g, b] = [src.data[i] ?? 0, src.data[i + 1] ?? 0, src.data[i + 2] ?? 0];
        const col = Math.floor((x / src.width) * band);
        if (parade) {
          for (let c = 0; c < 3; c++) {
            const v = [r, g, b][c] as number;
            const row = Math.round((1 - v / 255) * (H - 1));
            bump(acc[c], row * W + Math.floor(c * band) + col, W / band);
          }
        } else {
          const row = Math.round((1 - luma(r, g, b)) * (H - 1));
          bump(acc[0], row * W + col, 1);
        }
      }
    }
    paint(out, acc, parade ? RGB : [[150, 255, 170]], (gain * H) / 4);
  } else if (scope === "vectorscope") {
    const acc = [new Float32Array(W * H)];
    const r0 = Math.min(W, H) / 2 - 2;
    for (let i = 0; i < src.data.length; i += 4) {
      const [cb, cr] = chroma(src.data[i] ?? 0, src.data[i + 1] ?? 0, src.data[i + 2] ?? 0);
      const x = Math.round(W / 2 + cb * 2 * r0);
      const y = Math.round(H / 2 - cr * 2 * r0);
      if (x >= 0 && x < W && y >= 0 && y < H) bump(acc[0], y * W + x, 1);
    }
    paint(out, acc, [[200, 255, 210]], gain * 40);
  } else {
    drawLevels(src, out, shades);
  }
}

/** The spread of the gaussian a level is smoothed by, in columns, and how far it reaches. */
const SIGMA = 4;
const REACH = SIGMA * 3;
const KERNEL = Array.from({ length: REACH * 2 + 1 }, (_, i) =>
  Math.exp(-((i - REACH) ** 2) / (2 * SIGMA ** 2)),
);

/**
 * Levels: how many pixels each channel has at each brightness, dark on the left, as a line per
 * channel in pure red, green and blue over a shade in `shades` (the theme's own red, green and
 * blue) that fades towards the bottom. Where the shades cross they add up.
 */
export function drawLevels(src: Px, out: Px, shades: Rgb[] = RGB) {
  const { width: W, height: H } = out;
  const bins = [0, 1, 2].map(() => new Float32Array(W));
  for (let i = 0; i < src.data.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      const v = src.data[i + c] ?? 0;
      bump(bins[c], Math.min(W - 1, Math.floor((v / 256) * W)), 1);
    }
  }
  const tops = bins.map((b) =>
    Array.from({ length: W }, (_, x) => {
      let sum = 0;
      let n = 0;
      for (let d = -REACH; d <= REACH; d++) {
        const v = b[x + d];
        if (v === undefined) continue;
        const k = KERNEL[d + REACH] as number;
        sum += v * k;
        n += k;
      }
      return sum / n;
    }),
  );
  const most = Math.max(...tops.flat()) || 1;
  const rows = tops.map((t) => t.map((v) => Math.round((1 - v / most) * (H - 2)) + 1));
  out.data.fill(0);
  for (let i = 3; i < out.data.length; i += 4) out.data[i] = 255;
  const add = (x: number, y: number, t: Rgb, k: number) => {
    const i = (y * W + x) * 4;
    for (let n = 0; n < 3; n++) out.data[i + n] = (out.data[i + n] ?? 0) + (t[n] ?? 0) * k;
  };
  for (let c = 0; c < 3; c++) {
    const line = RGB[c] as Rgb;
    const shade = (shades[c] ?? line) as Rgb;
    const row = rows[c] as number[];
    for (let x = 0; x < W; x++) {
      const top = row[x] as number;
      // The shade, strongest under the line, then the line, joined to the column before so a
      // steep rise stays unbroken.
      for (let y = top; y < H; y++) add(x, y, shade, 0.55 - (0.4 * (y - top)) / (H - top));
      const prev = row[x - 1] ?? top;
      for (let y = Math.min(prev, top); y <= Math.max(prev, top); y++) add(x, y, line, 0.85);
    }
  }
}

/** Where the vectorscope's targets sit for 75% red, yellow, green, cyan, blue and magenta, and the skin line's angle. */
export function targets(W: number, H: number) {
  const r0 = Math.min(W, H) / 2 - 2;
  const bars: [string, number, number, number][] = [
    ["R", 191, 0, 0],
    ["Yl", 191, 191, 0],
    ["G", 0, 191, 0],
    ["Cy", 0, 191, 191],
    ["B", 0, 0, 191],
    ["Mg", 191, 0, 191],
  ];
  const at = bars.map(([name, r, g, b]) => {
    const [cb, cr] = chroma(r, g, b);
    return { name, x: W / 2 + cb * 2 * r0, y: H / 2 - cr * 2 * r0 };
  });
  // Skin tones fall along a line about 123° from the Cb axis, between red and yellow.
  const skin = (123 * Math.PI) / 180;
  return { at, r0, skin: { x: W / 2 + Math.cos(skin) * r0, y: H / 2 - Math.sin(skin) * r0 } };
}
