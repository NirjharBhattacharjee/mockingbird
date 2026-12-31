/**
 * What a film grade aims for (docs/COLOUR_FILM.md): the moods, the white
 * balance, how much colour, and how a face and the edges are treated. The
 * numbers are measured off four finished films and 239 camera videos.
 */
import { displayToOklab, fromLch, luma, oklabToDisplay, toLch } from "./colour.ts";
import { type FilmRead, skinHue } from "./film-read.ts";
import type { ToneMood } from "./film-tone.ts";
import { warpError } from "./index.ts";
import type { V3 } from "./inputs.ts";
import type { Face } from "./types.ts";

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const round = (v: number, d = 4) => Number(v.toFixed(d));

export type FilmMood = ToneMood & {
  /** Of the film's colour, and of its dyes. */
  chroma: number;
  density: number;
  /** How warm the light is left, in stops off neutral. */
  warm: number;
  /** The tint of the shadows (Oklab a, b) and of the highlights (b). */
  shadows: [number, number];
  highs: number;
  /** Times the vignette. */
  edges: number;
};
/**
 * `natural` puts the light right and gives it film's contrast and colour, and
 * leaves whites white. The others go where one of the finished films does:
 * `warm` to Tears of Steel's golden skin and teal shade, `moody` to the low
 * key and thin, cold colour of Sparks and Valkaama, `crisp` to the bright,
 * clean neutrals of Pioneer One. How far was settled by blind rankings
 * (docs/COLOUR_FILM.md): a cast, burnt whites and shadows nobody can see
 * into are what lose them, and dyes so deep that a vivid colour goes dark.
 */
export const MOODS = {
  natural: {
    ...{ black: 0.62, mid: 1, dim: 1, top: 1, face: 1, edges: 0.7 },
    ...{ chroma: 1, density: 0.8, warm: 0.06, shadows: [-0.002, -0.005], highs: 0.003 },
  },
  warm: {
    ...{ black: 0.64, mid: 0.96, dim: 1, top: 1, face: 1, edges: 0.8 },
    ...{ chroma: 1, density: 0.8, warm: 0.3, shadows: [-0.01, -0.006], highs: 0.014 },
  },
  moody: {
    ...{ black: 0.58, mid: 0.75, dim: 0, top: 0.92, face: 0.84, edges: 1.2 },
    ...{ chroma: 0.68, density: 0.8, warm: -0.04, shadows: [-0.009, -0.013], highs: 0.003 },
  },
  crisp: {
    ...{ black: 0.56, mid: 1.05, dim: 1, top: 1.01, face: 1.03, edges: 0.3 },
    ...{ chroma: 0.95, density: 0.8, warm: 0, shadows: [0, -0.003], highs: 0 },
  },
} satisfies Record<string, FilmMood>;
export type Mood = keyof typeof MOODS;
export const FILM_MOODS = Object.keys(MOODS) as [Mood, ...Mood[]];

/**
 * What to do about the light's colour. No measurement tells a camera set
 * wrong from a lamp, sand or a hazy sky, so `auto` takes out only some of it.
 * Whoever can see the picture knows: `white` takes it all out, `keep` leaves
 * it, and pixels off something white in the shot settle it. A `cast` is what
 * the camera put in, in stops: what the clip's own temperature and tint
 * couldn't hold of it, so that and nothing the picture reads is taken out.
 */
export const FILM_LIGHTS = ["auto", "white", "keep"] as const;
export type FilmLight =
  | (typeof FILM_LIGHTS)[number]
  | { white: ArrayLike<number> }
  | { cast: { warm: number; green: number } };

/** `c` with each channel times its gain. */
const times = (c: V3, k: V3) => c.map((v, i) => v * (k[i] as number)) as V3;

/** The gains that take `warm` and `green`, in stops, out of a picture and keep its luma. */
export function gains(warm: number, green: number): V3 {
  const k: V3 = [
    2 ** (-warm / 2 + green / 3),
    2 ** ((-2 * green) / 3),
    2 ** (warm / 2 + green / 3),
  ];
  return k.map((v) => (v / luma(k)) ** (1 / 2.4)) as V3;
}

/** How far off each thing that speaks for a cast usually is, in stops: a camera's own balance, and the light as read. */
const CAMERA = { warm: 0.35, green: 0.12 };
const LIGHT = { warm: 0.21, green: 0.11 };
/** A face's hue, in degrees, and the hues film's faces sit between. It has a warp of its own, so it needn't move the whole picture far. */
const FACE = 10;
const FACE_HUE = [44, 56] as const;
/** How much of the likeliest cast `auto` takes out. Blind judges like half of it as well as none and better than all: most cameras had it right. */
const HALF = 0.5;
/** The most `auto` takes out, the most `white` does, and the most for a spot somebody says is white or a cast they give: daylight's balance under a lamp is 2.5 stops off. */
const AUTO = { warm: 0.225, green: 0.1 };
const ALL = { warm: 1.2, green: 0.6 };
const SPOT = { warm: 3, green: 1.5 };

/**
 * How much warmth and green to take out: the likeliest cast, given that most
 * cameras are nearly right, that most light is nearly neutral, and that a
 * face is a face's colour. The answer is their middle, each weighted by how
 * far off it usually is. `auto` goes by the light as it's shown, near white and
 * all: blind judges like that better (docs/COLOUR_FILM.md). `lean` is the
 * warmth the mood leaves in.
 */
export function whiteBalance(
  r: FilmRead,
  light: FilmLight,
  lean: number,
): { warm: number; green: number } {
  const most = light === "auto" ? AUTO : light === "white" ? ALL : SPOT;
  const held = (warm: number, green: number) => ({
    warm: clamp(warm, -most.warm, most.warm),
    green: clamp(green, -most.green, most.green),
  });
  if (light === "keep") return { warm: 0, green: 0 };
  if (typeof light === "object" && "cast" in light)
    return held(light.cast.warm - lean, light.cast.green);
  if (light !== "auto") return held(r.light.warm - lean, r.light.green);
  // The normal equations of a two-unknown least squares, a row at a time.
  let [a, b, d, x, y] = [0, 0, 0, 0, 0];
  const says = (dw: number, dg: number, want: number, spread: number) => {
    const w = 1 / spread ** 2;
    a += w * dw * dw;
    b += w * dw * dg;
    d += w * dg * dg;
    x += w * dw * want;
    y += w * dg * want;
  };
  says(1, 0, 0, CAMERA.warm);
  // Little light is really green or magenta, so the further off it reads, the surer it's the camera.
  says(0, 1, 0, CAMERA.green + 0.32 * Math.max(0, Math.abs(r.shown.green) - 0.1));
  if (r.shown.sure) {
    says(1, 0, r.shown.warm - lean, LIGHT.warm / Math.sqrt(r.shown.sure));
    says(0, 1, r.shown.green, LIGHT.green / Math.sqrt(r.shown.sure));
  }
  const face = r.skin?.face ? r.skin : undefined;
  if (face) {
    // Inside film's range a face says nothing. Outside it, take its hue to the edge, by how far each gain turns it.
    const off = face.hue - clamp(face.hue, ...FACE_HUE);
    const turn = (warm: number, green: number) =>
      face.hue - skinHue(times(face.rgb, gains(warm, green)));
    // One in shade has the sky's colour, or a wall's, and says little of the light on the rest.
    const lit = clamp(face.luma / (0.5 * Math.max(0.3, r.q[5] as number)), 0.05, 1);
    if (off) says(turn(0.1, 0) / 0.1, turn(0, 0.05) / 0.05, off, FACE / lit);
  }
  const det = a * d - b * b;
  const all = held((HALF * (x * d - y * b)) / det, (HALF * (a * y - b * x)) / det);
  if (!face) return all;
  // A face that's pale already isn't in a warm light: it keeps what colour it has.
  const part = (k: number) => ({ warm: k * all.warm, green: k * all.green });
  const left = (k: number) => {
    const { warm, green } = part(k);
    return toLch(displayToOklab(times(face.rgb, gains(warm, green))))[1];
  };
  return part([1, 0.75, 0.5, 0.25].find((k) => left(k) >= Math.min(face.chroma, 0.045)) ?? 0);
}

/** How vivid a picture of chroma `c` should be: a dull one a quarter more, a loud one as it is, and a very loud one less. */
export const filmChroma = (c: number) => c * (1.35 - 2 * c);

/** The least and the most chroma a face of chroma `c` may come out with: film's are thinner than a camera's. */
export const skinChroma = (c: number): [number, number] => [
  Math.min(0.05, 1.4 * c),
  clamp(1.1 * c, 0.06, 0.085),
];

/** Skin's OkLCh hue in finished films, dark skin and light. */
const SKIN_HUE = [47, 58] as const;
const hex = (c: V3) =>
  c
    .map((v) =>
      Math.round(255 * clamp(v, 0, 1))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("");

/**
 * The colour warp that puts a face right: its hue most of the way into
 * film's range and its colour between `least` and `most`, its light left
 * alone. A face in coloured light, a stage or a neon sign, is that colour on
 * purpose and stays.
 */
export function skinWarp(face: V3, [least, most]: [number, number], strength: number): string {
  const [L, C] = toLch(displayToOklab(face));
  const h = skinHue(face);
  const [lo, hi] = SKIN_HUE;
  const plain = clamp((0.3 - C / L) / 0.08, 0, 1) * clamp((h + 10) / 20, 0, 1);
  const hue = h < lo ? lo - 0.35 * (lo - h) : h > hi ? hi + 0.5 * (h - hi) : h;
  const k = plain * strength;
  if (C < 0.012 || !k) return "";
  const to = oklabToDisplay(fromLch([L, C + k * (clamp(C, least, most) - C), h + k * (hue - h)]));
  const [a, b] = [hex(face), hex(to)];
  const warp = `${a}>${b}`;
  // A dark face with next to no colour is a grey to a warp.
  return a === b || warpError(warp) ? "" : warp;
}

/** The vignette with somebody to look at, and with nobody: in light, at the corners. */
const EDGES = { someone: 0.35, nobody: 0.15 };

/** The edges let down, round the people when there are any big enough to be what the shot is about. */
export function vignetteOf(faces: Face[], m: FilmMood, strength: number) {
  const main = faces.filter((f) => f.h > 0.06);
  const total = main.reduce((n, f) => n + f.w * f.h, 0);
  const mid = (at: (f: Face) => number) =>
    round(clamp(main.reduce((n, f) => n + at(f) * f.w * f.h, 0) / total, 0.25, 0.75), 2);
  return {
    vignette: -round((total ? EDGES.someone : EDGES.nobody) * m.edges * strength, 2),
    vignetteSize: 0.35,
    vignetteFeather: 0.7,
    // The middle is a little under the chin, so the shoulders stay in it.
    ...(total
      ? { vignetteX: mid((f) => f.x + f.w / 2), vignetteY: mid((f) => f.y + 0.7 * f.h) }
      : {}),
  };
}
