/**
 * A picture as a film grade reads it (docs/COLOUR_FILM.md): where its tones
 * sit, the colour of its light, how colourful it is, and its faces.
 */

import { displayToOklab, isSkinRgb, luma, SKIN_MIN, toLch, toLinear } from "./colour.ts";
import type { Grade } from "./index.ts";
import type { V3 } from "./inputs.ts";
import { unrolled } from "./pixel.ts";
import { some } from "./solve.ts";
import { median, quantiles } from "./stats.ts";
import type { Face, Samples } from "./types.ts";

/** The luma percentiles the tone curve is fitted at. */
const QS = [0.01, 0.05, 0.25, 0.5, 0.75, 0.95, 0.99];

/**
 * The colour of the light, in stops off neutral: `warm` is red over blue,
 * `green` is green over both. `sure`, 0 to 1, is how much of the picture says so.
 */
export type Light = { warm: number; green: number; sure: number };
/**
 * `light` is `cameraLight`'s. `shown` is the picture's as it is, near white and all: what light
 * "auto" and `sameLight` go by (docs/COLOUR_FILM.md).
 */
export type FilmRead = Tones & { light: Light; shown: Light };
export type Tones = {
  /** Luma at `QS`, and the brightest channel of the brightest things in it: a lamp, a glint, a red coat. */
  q: number[];
  peak: number;
  /** The 95th percentile of OkLCh chroma. */
  chroma: number;
  /**
   * Skin's median colour, its OkLCh hue and chroma and its luma. `face` is
   * the height of the biggest face, of the picture's: 0 is skin's colour
   * with no face found.
   */
  skin?: { rgb: V3; hue: number; chroma: number; luma: number; face: number };
};

/** Pixels read of the picture, and of its faces. */
const [MOST, FACES] = [5000, 600];
/** `n` of the picture's own pixels, then its faces': a small face has too few among the first to read. */
export type Pixels = {
  rgb: Float64Array;
  n: number;
  faces: { i: number[]; face: Face }[];
  /** How far down the frame each of the `n` is, 0 to 1, when all above it is light and smooth, as under a sky's edge; otherwise -1. */
  open: Float64Array;
};

export function pixels(s: Samples): Pixels {
  const own = some(s, MOST);
  const n = own.length / 3;
  const ends = smooth(s);
  const open = Float64Array.from({ length: n }, (_, k) => {
    const i = Math.floor(((k + 0.5) * s.rgb.length) / 3 / n);
    const y = Math.floor(i / s.width) % s.height;
    const column = Math.floor(i / s.width / s.height) * s.width + (i % s.width);
    return y < (ends[column] as number) ? y / s.height : -1;
  });
  const more: number[] = [];
  const all = s.faces ?? [];
  const faces = all.map((f) => {
    // Brow to chin, inside the hair and the ears.
    const x0 = Math.round((f.x + 0.2 * f.w) * s.width);
    const x1 = Math.round((f.x + 0.8 * f.w) * s.width);
    const y0 = Math.round((f.y + 0.3 * f.h) * s.height);
    const y1 = Math.round((f.y + 0.85 * f.h) * s.height);
    const i: number[] = [];
    const each = Math.max(1, Math.sqrt((((x1 - x0) * (y1 - y0)) / FACES) * all.length));
    // From half a step in: with one pixel to a face, that's its middle and not its fringe.
    const half = (each - 1) / 2;
    for (let y = Math.max(0, y0) + half; y < Math.min(s.height, y1); y += each)
      for (let x = Math.max(0, x0) + half; x < Math.min(s.width, x1); x += each) {
        const p = ((f.frame * s.height + Math.floor(y)) * s.width + Math.floor(x)) * 3;
        i.push(n + more.length / 3);
        more.push(s.rgb[p] as number, s.rgb[p + 1] as number, s.rgb[p + 2] as number);
      }
    return { i, face: s.cut ? uncut(f, s.cut) : f };
  });
  return { rgb: Float64Array.from([...own, ...more]), n, faces, open };
}

/** Where `f`, found in the picture inside black bars, is in the frame they're part of. */
const uncut = (f: Face, c: NonNullable<Samples["cut"]>): Face => ({
  ...{ frame: f.frame, x: c.x + f.x * c.w, y: c.y + f.y * c.h, w: f.w * c.w, h: f.h * c.h },
});

/** The row each column of each frame stops being light and smooth at, from the top down. A log clip's sky is light and smooth in its own values too. */
function smooth({ rgb, width, height, shots }: Samples): Int32Array {
  const each = Math.max(1, Math.round(height / 90));
  return Int32Array.from({ length: width * shots.length }, (_, column) => {
    const at = (y: number) => {
      const i = ((Math.floor(column / width) * height + y) * width + (column % width)) * 3;
      return [rgb[i], rgb[i + 1], rgb[i + 2]] as V3;
    };
    let y = 0;
    for (let last = at(0); y < height; y += each) {
      const c = at(y);
      if (Math.max(...c) < 0.45 || c.some((v, k) => Math.abs(v - (last[k] as number)) > 0.045))
        break;
      last = c;
    }
    return y;
  });
}

/** Several shots' pixels as one picture's, as many from each and none twice from the same place. */
export function pool(shots: Pixels[]): Pixels {
  if (shots.length === 1) return shots[0] as Pixels;
  const rgb: number[] = [];
  const open: number[] = [];
  const add = (p: Pixels, i: number) => rgb.push(...at(p.rgb, i));
  const each = Math.ceil(MOST / shots.length);
  for (const [j, p] of shots.entries())
    for (let k = 0; k < each; k++) {
      const i = Math.floor(((k + (j + 0.5) / shots.length) * p.n) / each);
      add(p, i);
      open.push(p.open[i] as number);
    }
  const n = rgb.length / 3;
  const faces = shots.flatMap((p) =>
    p.faces.map(({ i, face }) => {
      // Spread over the face, and one at least: many cuts of one take mustn't lose who's in it.
      const m = Math.min(i.length, Math.max(1, Math.round(i.length / shots.length)));
      const from = (k: number) => i[Math.floor(((k + 0.5) * i.length) / m)] as number;
      return { i: Array.from({ length: m }, (_, k) => add(p, from(k)) / 3 - 1), face };
    }),
  );
  return { rgb: Float64Array.from(rgb), n, faces, open: Float64Array.from(open) };
}

const at = (rgb: ArrayLike<number>, i: number) =>
  [rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]] as V3;

/** A colour a face can be, once something else says it is one: any skin, in light that's a good way off. */
function flesh(c: V3): boolean {
  const [L, C, h] = toLch(displayToOklab(c));
  return L > 0.18 && L < 0.97 && C > 0.012 && C < 0.2 && (h < 100 || h > 345);
}

/** `c`'s OkLCh hue, a red just past magenta as a little below 0 and not nearly 360. */
export function skinHue(c: V3): number {
  const h = toLch(displayToOklab(c))[2];
  return h > 300 ? h - 360 : h;
}

/** Which pixels are skin, followed through every try, and the faces they're in: none when it's only skin's colour. */
export type Skin = { i: number[]; faces: Face[] };

/** The pixels of the faces found, less any that isn't the colour of one: a cloud, a clock. */
export function pickFaces(rgb: ArrayLike<number>, p: Pixels): Skin {
  const real = p.faces
    .map(({ i, face }) => ({ i: i.filter((k) => flesh(at(rgb, k))), of: i.length, face }))
    .filter((f) => f.i.length > 0.5 * f.of);
  return { i: real.flatMap((f) => f.i), faces: real.map((f) => f.face) };
}

/** With no face to go by, whatever has skin's colour in balanced light: hands, or warm wood. */
export function pickSkin(rgb: ArrayLike<number>, p: Pixels): Skin {
  const i = Array.from({ length: p.n }, (_, k) => k).filter((k) => isSkinRgb(at(rgb, k)));
  return { i: i.length >= SKIN_MIN * p.n ? i : [], faces: [] };
}

/** A display colour's warmth and green, in stops off neutral. */
function stops(c: V3): [number, number] {
  const [r, g, b] = c.map((v) => Math.log2(toLinear(Math.max(0.01, v)))) as V3;
  return [r - b, g - (r + b) / 2];
}

/** The light, read off pixels of something white. */
export function lightOf(rgb: ArrayLike<number>): Light {
  const all = Array.from({ length: rgb.length / 3 }, (_, i) => stops(at(rgb, i)));
  const mid = (k: 0 | 1) => median(Float64Array.from(all, (v) => v[k]));
  return { warm: mid(0), green: mid(1), sure: 1 };
}

/** From here up a channel is burnt. */
export const BURNT = 0.985;
/**
 * A camera's curve hides colour near white, and a reading is worked back out of that (`unrolled`).
 * From here up cameras differ enough for it to be a third off (docs/COLOUR_FILM.md).
 */
export const NEAR_WHITE = 0.9;
/** The least of a picture that can say what its light is, and as much of it as can be sure. */
const [SOME, PLENTY] = [0.02, 0.2];
/** The luma percentile the light is read above. */
const BRIGHT = 0.65;
/** How far from the light its own pixels fall, in stops of warmth and of green. */
const ROUND = [0.12, 0.05] as const;
/** How far off neutral a light usually is, in stops of warmth and of green, and one somebody says is off. */
const [FAR, FARTHER] = [
  [0.5, 0.2],
  [1, 0.35],
] as const;
/** The share of the bright pixels that must gather for a light, and of the picture for a sure one. */
const [FEW, SURE] = [0.01, 0.05];
/** The warmth, in stops, below which a pixel is blue, and by which the top of a sky is bluer than its foot. */
const BLUE = -0.12;

/**
 * The warmth, in stops, a pixel needs to say anything of the light. A clear
 * sky is no white thing in a blue light, and taking its blue out turns it
 * grey, so with one in the picture nothing blue counts. It fills the frame
 * from the top down, light and smooth, and gets bluer the higher it is,
 * which a white wall in a cast never does, or it's bluer than any camera is
 * off. `wide` says there is a cast, so what's less blue than the sky counts.
 */
function leastWarm(rgb: ArrayLike<number>, open: ArrayLike<number>, wide: boolean): number {
  const sky: { y: number; warm: number }[] = [];
  for (let i = 0; i < open.length; i++) {
    const y = open[i] as number;
    const [warm, green] = y < 0 ? [0, 0] : stops(at(rgb, i));
    if (warm < BLUE && green < -warm / 2) sky.push({ y, warm });
  }
  if (sky.length < 0.05 * open.length) return -Infinity;
  const warm = (px: typeof sky, q = 0.5) =>
    quantiles(
      px.map((p) => p.warm),
      [q],
    )[0] as number;
  const [high, low] = quantiles(
    sky.map((p) => p.y),
    [0.2, 0.8],
  ) as [number, number];
  const up = warm(sky.filter((p) => p.y <= high)) - warm(sky.filter((p) => p.y >= low));
  if (up > BLUE && warm(sky) > -1.2) return -Infinity;
  return wide ? warm(sky, 0.98) + 0.03 : BLUE;
}

/**
 * The light, from the brightest pixels: that's where a cast shows, and the
 * midtones add nothing (docs/COLOUR_FILM.md). A cast moves every pixel's
 * warmth and green, in stops, by the same amount, so the light is where most
 * of them gather, given that it's seldom far off neutral. `wide` when
 * something says the camera's off, so a light far from neutral is likelier.
 * Over `top` a pixel is burnt.
 */
function readLight(
  rgb: ArrayLike<number>,
  p: Pick<Pixels, "n" | "open">,
  wide = false,
  top = BURNT,
): Light {
  const far = wide ? FARTHER : FAR;
  const least = leastWarm(rgb, p.open, wide);
  const all = Array.from({ length: p.n }, (_, i) => at(rgb, i))
    .map((c) => ({ c, y: luma(c), stops: stops(c) }))
    .filter((v) => v.stops[0] >= least);
  const none = { warm: 0, green: 0, sure: 0 };
  if (all.length < SOME * p.n) return none;
  const [bright] = quantiles(
    all.map((v) => v.y),
    [BRIGHT],
  ) as [number];
  // Clipped white says nothing: it's white in any light.
  const px = all
    .filter((v) => v.y >= Math.max(0.12, bright) && Math.max(...v.c) <= top)
    .map((v) => v.stops);
  if (!px.length) return none;
  /** How many gather round this light, and their middle. */
  const near = (warm: number, green: number) => {
    let [w, a, b] = [0, 0, 0];
    for (const [pw, pg] of px) {
      const k = Math.exp(-(((pw - warm) / ROUND[0]) ** 2 + ((pg - green) / ROUND[1]) ** 2) / 2);
      w += k;
      a += k * pw;
      b += k * pg;
    }
    return { w: w / px.length, warm: a / (w || 1), green: b / (w || 1) };
  };
  let [best, from] = [Math.log(FEW), [0, 0] as [number, number]];
  for (let warm = -2; warm <= 2; warm += 0.1)
    for (let green = -0.6; green <= 0.6; green += 0.05) {
      const off = (warm / far[0]) ** 2 + (green / far[1]) ** 2;
      const e = Math.log(near(warm, green).w + 1e-9) - off / 2;
      if (e > best) [best, from] = [e, [warm, green]];
    }
  let light = { w: 0, warm: from[0], green: from[1] };
  for (let k = 0; k < 4; k++) light = near(light.warm, light.green);
  const { w, warm, green } = light;
  return { warm, green, sure: Math.min(1, (w * px.length) / all.length / SURE) };
}

/**
 * The light of a picture, `rgb` as it's shown: what `color_read` and `color_grade` say it is, and
 * what light "white" takes out. It's read behind the curve that hides colour near white, and goes
 * by what's bright, so what's near white is left out when a fifth of the picture isn't
 * (docs/COLOUR_FILM.md). `wide` as `readLight` has it.
 */
export function cameraLight(
  rgb: ArrayLike<number>,
  p: Pixels,
  input: Grade["input"] = "rec709",
  wide = false,
): Light {
  const under = (most: number) =>
    Array.from({ length: p.n }, (_, i) => i).filter((i) => Math.max(...at(rgb, i)) < most);
  const dim = under(NEAR_WHITE);
  const seen = dim.length < PLENTY * p.n ? under(BURNT) : dim;
  if (seen.length < SOME * p.n) return { warm: 0, green: 0, sure: 0 };
  const open = Float64Array.from(seen, (i) => p.open[i] as number);
  const back = seen.flatMap((i) => at(rgb, i).map(unrolled(input)));
  const light = readLight(back, { n: seen.length, open }, wide, Infinity);
  // Of a picture that's nearly all burnt, what's left can't be as sure.
  return { ...light, sure: light.sure * Math.min(1, seen.length / (PLENTY * p.n)) };
}

/** The skin's own colour, off `skin`'s pixels of `rgb`. */
export function readSkin(rgb: ArrayLike<number>, skin: Skin): Tones["skin"] {
  if (!skin.i.length) return;
  const mid = (k: number) => median(Float64Array.from(skin.i, (i) => rgb[i * 3 + k] as number));
  const c: V3 = [mid(0), mid(1), mid(2)];
  return {
    rgb: c,
    hue: skinHue(c),
    chroma: toLch(displayToOklab(c))[1],
    luma: luma(c),
    face: Math.max(0, ...skin.faces.map((f) => f.h)),
  };
}

/**
 * `rgb`, `p`'s pixels as display RGB, as the film grade reads them; `skin` from `pickFaces` or
 * `pickSkin`, and `input` what a log clip came through.
 */
export const readFilm = (
  rgb: ArrayLike<number>,
  p: Pixels,
  skin: Skin,
  input: Grade["input"] = "rec709",
): FilmRead => ({
  ...readTones(rgb, p, skin),
  light: cameraLight(rgb, p, input),
  shown: readLight(rgb, p),
});

/** `readFilm` without the light, which takes the longest. */
export function readTones(rgb: ArrayLike<number>, p: Pixels, skin: Skin): Tones {
  const y = new Float64Array(p.n);
  const top = new Float64Array(p.n);
  const chroma = new Float64Array(p.n);
  for (let i = 0; i < p.n; i++) {
    const c = at(rgb, i);
    y[i] = luma(c);
    top[i] = Math.max(...c);
    chroma[i] = toLch(displayToOklab(c))[1];
  }
  return {
    q: quantiles(y, QS),
    peak: quantiles(top, [0.998])[0] as number,
    chroma: quantiles(chroma, [0.95])[0] as number,
    skin: readSkin(rgb, skin),
  };
}

/**
 * Whether two shots, read as they came, are in the same light, so one tone
 * curve and one balance suit both. Measured on 107 shots of a finished film
 * (docs/COLOUR_FILM.md): sharing a grade between these, with each shot's
 * faces fitted on their own, sits nearest its colourist's.
 */
export function sameLight(a: FilmRead, b: FilmRead): boolean {
  const stops = (i: number) =>
    Math.abs(Math.log2(((a.q[i] as number) + 0.02) / ((b.q[i] as number) + 0.02)));
  return (
    Math.abs(a.shown.warm - b.shown.warm) < 0.3 &&
    Math.abs(a.shown.green - b.shown.green) < 0.12 &&
    stops(3) < 0.9 &&
    stops(5) < 0.5
  );
}

/**
 * The middle, 75th and 95th percentiles of luma of most clips as their cameras
 * made them: the medians of 79 ordinary ones (docs/COLOUR_FILM.md).
 */
const MOST_CLIPS = [
  [3, 0.43],
  [4, 0.61],
  [5, 0.835],
] as const;
/**
 * How many stops lighter than most clips a picture is, or darker, under 0. It's
 * counted where light adds up, behind the curve its `input` is shown through, so
 * it's what `exposure` takes, and one that's sent moves it by as much. Only
 * somebody who sees the picture knows whether it's a camera set wrong, a night,
 * or a white room.
 */
export function stopsOff({ q }: Pick<Tones, "q">, input: Grade["input"] = "rec709"): number {
  const light = unrolled(input);
  const off = MOST_CLIPS.map(
    ([i, y]) => 2.4 * Math.log2(Math.max(0.01, light(q[i] as number)) / light(y)),
  );
  return off.reduce((a, b) => a + b) / off.length;
}

/** How much of `rgb`'s first `n` is as light as paper, 1 from a sixteenth of it up: a blown sky or a white backdrop turns grey under a vignette. */
export function burnt(rgb: ArrayLike<number>, n: number): number {
  let white = 0;
  for (let i = 0; i < n; i++) if (luma(at(rgb, i)) > 0.94) white++;
  return Math.min(1, (16 * white) / n);
}
