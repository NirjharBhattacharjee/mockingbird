/**
 * A film grade for one shot (docs/COLOUR_FILM.md): not a look laid on top,
 * but settings worked out from what's in the picture, so two shots that
 * differ get different settings and land in the same place.
 *
 * The aims come from 107 shots of a finished film (Tears of Steel, CC-BY
 * 3.0), each measured ungraded and as its colourist left it. They keep the
 * scene's light (night stays dark, lamplight stays amber) and take out what
 * no graded film shows: grey blacks, pink skin, a cast in the shadows or the
 * highlights. The settings are fitted in a closed loop through `gradePixel`.
 */
import { gradePixel } from "./bake.ts";
import { some } from "./balance.ts";
import { luma } from "./colour.ts";
import { type FilmRead, pick, readFilm, type Tint } from "./film-read.ts";
import { correction, FINISH_KEYS, GRADE_DEFAULTS, type Grade, type Samples } from "./index.ts";
import type { V3 } from "./inputs.ts";

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const round = (v: number, d = 4) => Number(v.toFixed(d));

/** Pixels graded per try. */
const MOST = 6000;
const SWEEPS = 8;
/** The most a wheel tints the shadows or highlights: more and one sky comes out two colours. */
const WHEEL = 0.01;

/**
 * Where each mood differs from `natural`, in the numbers its film was
 * measured at: `natural` is Tears of Steel, `moody` is Valkaama (low key,
 * thin colour, a little green), `crisp` is Pioneer One (deep black, clean
 * neutrals, a bright top). Blacks are where the 1st and 5th percentiles go;
 * the rest multiply.
 */
const MOODS = {
  natural: { blacks: undefined, mid: 1, top: 1, chroma: 1, tint: 1, green: 0 },
  moody: { blacks: [0.015, 0.035], mid: 0.8, top: 0.9, chroma: 0.78, tint: 0.9, green: -0.4 },
  crisp: { blacks: [0.004, 0.015], mid: 0.95, top: 1.02, chroma: 0.85, tint: 0.6, green: 0 },
} as const;
export type Mood = keyof typeof MOODS;
export const FILM_MOODS = Object.keys(MOODS) as [Mood, ...Mood[]];

/** Skin's OkLCh hue and chroma in finished films, dark skin and light: past the pink a video camera gives it. */
const SKIN = { hue: 57, chroma: 0.038, most: 0.088 };
/** The red that goes with a light's yellow, lamplight's, and the green that goes with its blue: dusk's is teal, but not on a face. Colour off this line is a cast, not a light. */
const redOf = (b: number, face: boolean) => (b > 0 || face ? 0.3 : 0.85) * b;

/**
 * Where a colourist would take a picture that reads `r`: straight lines
 * fitted to the film's shots, before against after, each held to the range
 * the finished film shows. `pink`, 0 to 1, is how far the balance leans to
 * bring a pink face to film's; `filmGrade` settles it by trying.
 */
export function filmAims(r: FilmRead, mood: Mood = "natural", pink = 0): FilmRead {
  const m = MOODS[mood];
  // A finished shot has something bright in it, a lamp or a window at night. One with nothing is underexposed.
  // It's lifted a little, as the film's colourist did, and its blacks not at all: they were black already.
  const lift = clamp(0.62 / Math.max(0.05, r.q[6] as number), 1, 1.9) ** 0.3;
  const [q1, q5] = r.q as [number, number];
  const [q25, q50, q75, q95, q99] = r.q.slice(2).map((v) => Math.min(1, v * lift)) as [
    number,
    number,
    number,
    number,
    number,
  ];
  // A black and white picture has no light to read and no colour to deepen.
  const colour = clamp((r.chroma - 0.004) / 0.008, 0, 1);
  // Among trees the film's colourist took the pink out toward green; anywhere else they added warmth and kept the red.
  const pull: Tint = [pink * (-0.2 - 1.3 * trees(r)), pink * (2 - 1.3 * trees(r))];
  // How much of the light is lamplight. The film's colourist leaned into it, faces with it.
  const lamp = clamp((r.mids?.[1] ?? 0) / 4, 0, 1);
  // The light's own warmth stays, up to what films show; most of a cast goes, half when it's the lamp's own red.
  const tint = (t: Tint | undefined, k: number, warm: number, a0: number, by: number) => {
    if (!t) return undefined;
    const to = (was: number, aim: number) => was + colour * (aim - was);
    const b = m.tint * clamp(k * t[1] + warm + by * pull[1], -4.8, 5.2);
    const cast = clamp((0.35 + 0.35 * lamp) * (t[0] - redOf(t[1], !!r.skin)), -1.4, 1.4);
    const a = redOf(b, !!r.skin) + cast + a0 + m.green + by * pull[0];
    return [to(t[0], a), to(t[1], b)] as Tint;
  };
  // The film has no shot as bright as a noon sky: past what it shows, a bright scene stays nearly as bright as it was.
  // Nor one that's mostly black backdrop, where the lines would lift everything in front of it.
  // The brighter the tone the less it gives: a sky pulled down under its own clouds leaves their edges coloured.
  const top = (aim: number, most: number, was: number) =>
    Math.min(aim, Math.max(most, was * (0.94 + 0.06 * clamp((was - 0.5) / 0.4, 0, 1))), 1.35 * was);
  // Every shot of the film has something dark in it. A percentile that's a sky or a white wall isn't a black to bring down.
  // Nor may one go lower than the curve can take it.
  const black = (aim: number, was: number) =>
    was + clamp((0.6 - was) / 0.35, 0, 1) * (clamp(aim, FLAT * was, was) - was);
  const q = [
    // Blacks come down to the film's, never up: a black backdrop stays black.
    black(m.blacks?.[0] ?? Math.min(0.14, 0.037 + 0.44 * q1), q1),
    black(m.blacks?.[1] ?? Math.min(0.2, 0.02 + 0.57 * q5), q5),
    m.mid * top(Math.max(0, 0.96 * q25 - 0.026), 0.38, q25),
    m.mid * top(Math.max(0.4 * q50, 1.16 * q50 - 0.044), 0.54, q50),
    ((m.mid + m.top) / 2) * top(0.069 + 0.98 * q75, 0.74, q75),
    m.top * top(0.291 + 0.67 * q95, 0.92, q95),
    Math.min(0.985, m.top * (0.31 + 0.67 * q99)),
  ];
  // Contrast is never paid for by a face, least of all a dark one, and a black backdrop never washes one out: skin keeps its lightness, or gains a little when it's dim.
  const face = r.skin?.luma;
  if (face) {
    // Past the 99th percentile, where a small lit face in the dark is, the curve goes on to white.
    const now = between([...r.q, 1], [...q, 1], face);
    const off =
      m.mid * clamp(now / m.mid, 0.97 * face, Math.max(1.1 * face, Math.min(1.3 * face, 0.45))) -
      now;
    r.q.forEach((x, i) => {
      // All of it at the face's own luma, none an octave and a half away, so the curve bends without a kink.
      const aim = (q[i] as number) + off * Math.max(0, 1 - Math.abs(Math.log2(x / face)) / 1.5);
      // Blacks darker than the face don't come up with it.
      q[i] = i < 2 && x < 0.7 * face ? Math.min(aim, x) : aim;
    });
  }
  return {
    q,
    shadows: tint(r.shadows, 0.8, 0.3, -0.7, 0.3),
    mids: tint(r.mids, 1.1 + 0.3 * lamp, 0.3, -0.3, 1),
    highs: tint(r.highs, 0.9, 0.7, -0.3, 0.5),
    chroma: r.chroma + colour * (m.chroma * clamp(0.047 + 0.48 * r.chroma, 0.055, 0.14) - r.chroma),
    green: r.green,
    skin: r.skin && {
      ...r.skin,
      // A pink face goes most of the way, a yellow one, in yellow light, a little.
      hue: r.skin.hue + (r.skin.hue < SKIN.hue ? 0.8 : 0.3) * (SKIN.hue - r.skin.hue),
      chroma: clamp((0.85 + 0.35 * lamp) * r.skin.chroma, SKIN.chroma, SKIN.most) * m.chroma,
    },
  };
}

/** The line through `ys` at `xs`, read at `x`. */
function between(xs: number[], ys: number[], x: number): number {
  const i = Math.max(
    1,
    xs.findIndex((v) => v >= x),
  );
  const [x0, x1, y0, y1] = [xs[i - 1], xs[i], ys[i - 1], ys[i]] as [number, number, number, number];
  return y0 + (y1 - y0) * clamp((x - x0) / Math.max(1e-6, x1 - x0), 0, 1);
}

/** Film's saturation against lightness (OkL): full in the lower mids, thin in the highlights and the blacks. */
const LUMA_SAT = "0/0.35 0.2/0.5 0.4/0.55 0.55/0.52 0.72/0.5 0.88/0.43 1/0.32";
/** How much of a picture is in leaf, 0 to 1. */
const trees = (r: FilmRead) => clamp(r.green / 0.08, 0, 1);
/**
 * Leaves as film sees them, quieter than a video camera makes them. Broad,
 * and only ever down: a hue curve that turns or adds colour pulls a face or
 * a sky into two. None without leaves, so those grades bake the small LUT.
 */
const leaves = (r: FilmRead) =>
  trees(r) < 0.1
    ? ""
    : `0.2/0.5 0.3/${round(0.5 - 0.1 * trees(r))} 0.4/${round(0.5 - 0.13 * trees(r))} 0.52/0.5`;

/**
 * A `temperature` and `tint` as each channel's gain: on Rec.709 the same
 * change to the picture. The fit writes these and leaves the two sliders as
 * `base` has them. Written there, the next fit would read its own balance as
 * a fault someone had fixed, and add to it.
 */
function balanceGains(temperature: number, tint: number) {
  const k: V3 = [2 ** (temperature / 200), 2 ** (-tint / 200), 2 ** (-temperature / 200)];
  const [gainR, gainG, gainB] = k.map((v) => round((v / luma(k)) ** (1 / 2.4))) as V3;
  return { gainR, gainG, gainB };
}

export type FilmResult = {
  /** The whole new grade: the clip's `base` with the film's settings over it. */
  grade: Grade;
  before: FilmRead;
  aims: FilmRead;
  after: FilmRead;
};

/**
 * A film grade for `s`, its frames as they are. `base` is read as a
 * reference match reads it: its input, exposure, temperature, tint and
 * finishing are kept and the rest is fitted again, so grading twice doesn't
 * grade the grade. `strength` goes from that start,
 * not from `base`, to the film grade: a clip that already has one, run again
 * at 0.6, gets less of it.
 */
export function filmGrade(
  s: Samples,
  base: Grade = GRADE_DEFAULTS,
  mood: Mood = "natural",
  strength = 1,
): FilmResult {
  const px = some(s, MOST);
  const from: Grade = {
    ...correction(base),
    ...Object.fromEntries(FINISH_KEYS.map((k) => [k, base[k]])),
  };
  // A copy each time: `gradePixel` reads a grade object once and keeps what it built.
  const graded = (now: Grade) => {
    const g = { ...now };
    const out = new Float64Array(px.length);
    for (let i = 0; i < px.length; i += 3)
      out.set(gradePixel([px[i], px[i + 1], px[i + 2]] as V3, g), i);
    return out;
  };
  const start = graded(from);
  const by = pick(start);
  const read = (now: Grade) => readFilm(graded(now), by);
  const before = readFilm(start, by);
  let [pink, aims] = [0, filmAims(before, mood)];
  // A little skin may be a red dress: it steers less.
  const sure = clamp((before.skin?.share ?? 0) / 0.08, 0, 1);
  const g: Grade = {
    ...from,
    lumaSat: LUMA_SAT,
    hueSat: leaves(before),
  };
  // The white balance the fit adds to the base's.
  let [temperature, tint] = [0, 0];
  // The curve's points: the source's percentiles, taken to the aims.
  const xs = before.q.map((v) => clamp(v, 0.004, 0.996));
  const ys = [...aims.q];
  for (let k = 0; k < SWEEPS; k++) {
    g.curve = curvePoints(xs, ys);
    const r = read(g);
    const step = k < 2 ? 1 : 0.7;
    ys.forEach((_, i) => {
      ys[i] = (ys[i] as number) + step * ((aims.q[i] as number) - (r.q[i] as number));
    });
    if (r.skin && aims.skin) {
      pink = clamp(pink + (0.6 * (aims.skin.hue - r.skin.hue)) / 25, -0.5 * sure, sure);
      aims = filmAims(before, mood, pink);
    }
    // Temperature 1 moves a mid grey about 0.09 in b, tint 1 about 0.09 in a.
    if (r.mids && aims.mids) {
      const [da, db] = [aims.mids[0] - r.mids[0], aims.mids[1] - r.mids[1]];
      const move = (v: number, d: number) => round(clamp(v + step * d, -90, 90), 1);
      temperature = move(temperature, db * 8);
      tint = move(tint, da * 9);
      Object.assign(g, balanceGains(temperature, tint));
    }
    // The wheels carry the difference between the zones.
    const wheel = (key: "shadow" | "high", now?: Tint, aim?: Tint) => {
      if (!(now && aim)) return;
      const w = key === "shadow" ? 0.55 : 0.6;
      const [a, b] = [`${key}A`, `${key}B`] as ["shadowA", "shadowB"];
      g[a] = round(clamp(g[a] + (step * 0.6 * (aim[0] - now[0])) / 100 / w, -WHEEL, WHEEL));
      g[b] = round(clamp(g[b] + (step * 0.6 * (aim[1] - now[1])) / 100 / w, -WHEEL, WHEEL));
    };
    wheel("shadow", r.shadows, aims.shadows);
    wheel("high", r.highs, aims.highs);
    // Colour as deep as film's, but never at the cost of a face gone grey or orange.
    let more = Math.max(0.01, aims.chroma) / Math.max(0.01, r.chroma);
    if (r.skin && aims.skin) {
      const face = aims.skin.chroma / Math.max(0.01, r.skin.chroma);
      more = clamp(more, face, 1.2 * face);
    }
    g.saturation = round(clamp(g.saturation * more ** (0.8 * step), 0.55, 1.15), 3);
  }
  g.curve = curvePoints(xs, ys);
  const grade = strength < 1 ? partOf(from, g, strength) : g;
  return { grade, before, aims, after: read(grade) };
}

/** `strength` of the way from `from` to `g`: its numbers, and its curves toward where they do nothing. */
function partOf(from: Grade, g: Grade, strength: number): Grade {
  const curve = (text: string, still: (x: number) => number) =>
    text
      .split(" ")
      .filter(Boolean)
      .map((p) => {
        const [x, y] = p.split("/").map(Number) as [number, number];
        return `${x}/${round(still(x) + (y - still(x)) * strength)}`;
      })
      .join(" ");
  const out: Grade = {
    ...g,
    curve: curve(g.curve, (x) => x),
    lumaSat: curve(g.lumaSat, () => 0.5),
    hueSat: curve(g.hueSat, () => 0.5),
  };
  for (const k of FITTED) out[k] = round(from[k] + (g[k] - from[k]) * strength);
  return out;
}
/** The numbers the fit sets. */
const FITTED = [
  "gainR",
  "gainG",
  "gainB",
  "shadowA",
  "shadowB",
  "highA",
  "highB",
  "saturation",
] as const;

/** The steepest and the flattest the curve may run between its points: steeper bands 8-bit footage, flatter posterises. */
const [STEEP, FLAT] = [2, 0.3];
/** The steepest in the highlights: the curve runs on each channel, so a steep one there turns white clouds pink and cyan. */
const STEEP_TOP = 1.3;

/** The tone curve through `xs` to `ys`, rising all the way, its slopes held, black kept black and white just under. */
function curvePoints(xs: number[], ys: number[]): string {
  const pts: [number, number][] = [[0, 0]];
  xs.forEach((x, i) => {
    const [px, py] = pts[pts.length - 1] as [number, number];
    if (x - px < 0.012) return;
    const steep = px > 0.6 ? STEEP_TOP : STEEP;
    pts.push([x, clamp(ys[i] as number, py + FLAT * (x - px), py + steep * (x - px))]);
  });
  const [lx, ly] = pts[pts.length - 1] as [number, number];
  if (lx < 0.99) pts.push([1, clamp(0.99, ly + 0.1 * (1 - lx), 1)]);
  return pts.map(([x, y]) => `${round(x)}/${round(clamp(y, 0, 1))}`).join(" ");
}
