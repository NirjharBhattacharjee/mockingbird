/**
 * A film grade for one shot (docs/COLOUR_FILM.md): not a look laid on top,
 * but settings worked out from what's in the picture, so two shots that
 * differ get different settings and land in the same place.
 *
 * It's what a colourist does, in their order. The light: one white balance,
 * from the brightest neutrals and the faces. The tone: one smooth curve,
 * with the person kept lit. The film: dyes that go deep instead of loud,
 * white that stays white, and as much colour as finished films carry. Then
 * the person: skin put right on its own, and the edges let down round them.
 * The aims are measured off finished films, and the settings are fitted in a
 * closed loop through `gradePixel`.
 */
import {
  FILM_LIGHTS,
  type FilmLight,
  type FilmMood,
  filmChroma,
  gains,
  MOODS,
  type Mood,
  skinChroma,
  skinWarp,
  vignetteOf,
  whiteBalance,
} from "./film-aims.ts";
import {
  burnt,
  cameraLight,
  type FilmRead,
  lightOf,
  type Pixels,
  pickFaces,
  pickSkin,
  pixels,
  readFilm,
  readSkin,
  readTones,
  type Skin,
  type Tones,
} from "./film-read.ts";
import { curveText, greyed, LIT, lift, toneAims, toneAt, toneCurve, WEIGH } from "./film-tone.ts";
import { correction, FINISH_KEYS, GRADE_DEFAULTS, type Grade, type Samples } from "./index.ts";
import type { V3 } from "./inputs.ts";
import { gradeAll } from "./solve.ts";
import { median } from "./stats.ts";

export { FILM_LIGHTS, FILM_MOODS, type FilmLight, type Mood } from "./film-aims.ts";
/** What a grade is fitted to: a mood, or only the camera's faults put right. */
export type Film = Mood | "off";

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const round = (v: number, d = 4) => Number(v.toFixed(d));

const SWEEPS = 6;
/** Film's saturation against lightness: thin in the blacks, full up to a light sky, and none in paper white, which no balance may tint. */
const LUMA_SAT = "0/0.4 0.12/0.5 0.92/0.5 0.95/0.42 0.975/0.06 1/0";
/** How much a face counts for in the tone curve against each percentile, and how much something only skin's colour does. */
const [FACE, MAYBE] = [40, 4];

export type FilmResult = {
  /** The whole new grade: the clip's `base` with the film's settings over it. */
  grade: Grade;
  before: FilmRead;
  after: Tones;
  /** The white balance the fit made, at its strength: stops of warmth and of green taken out. */
  took: { warm: number; green: number };
};

/** What every fit starts from: the picture, its people, its light, and the balance that puts the light right. */
function start(s: Samples | Pixels, base: Grade, strength: number, light: FilmLight, lean: number) {
  const px = "n" in s ? s : pixels(s);
  const from = kept(base);
  const rgb = gradeAll(px.rgb, from);
  const skin = pickFaces(rgb, px);
  const before = readFilm(rgb, px, skin, base.input);
  if (light === "white") before.light = cameraLight(rgb, px, base.input, true);
  if (typeof light === "object" && "white" in light)
    before.light = lightOf(gradeAll(spot(light.white), from));
  // A black and white picture has no light to read, and stays black and white.
  const tinted = clamp((before.chroma - 0.004) / 0.008, 0, 1);
  const all = whiteBalance(before, light, tinted * lean);
  // A cast is the camera's fault and not the film's, so all of it goes at any strength: what's scaled starts from there.
  const cast = typeof light === "object" && "cast" in light ? light.cast : { warm: 0, green: 0 };
  const part = (k: "warm" | "green") => cast[k] + strength * (all[k] - cast[k]);
  const took = { warm: part("warm"), green: part("green") };
  const none = { ...from, ...balance(cast) };
  return { px, from, rgb, skin, before, took, tinted, none, gain: balance(all) };
}

/** The gains that take `warm` and `green`, in stops, out, as settings. */
function balance({ warm, green }: { warm: number; green: number }) {
  const [gainR, gainG, gainB] = gains(warm, green).map((v) => round(v)) as V3;
  return { gainR, gainG, gainB };
}

/**
 * Only the camera put right, for a look built by hand: the light's colour,
 * and the light of a shot that came out dark, as a gain: `exposure` is the
 * clip's own, which the next fit builds on. Arguments as `filmGrade`'s.
 */
export function cameraGrade(
  s: Samples | Pixels,
  base: Grade = GRADE_DEFAULTS,
  strength = 1,
  light: FilmLight = "auto",
): FilmResult {
  const { px, from, skin, before, took, none, gain } = start(s, base, strength, light, 0);
  const all = { ...from, ...gain, gainM: round(lift(before.q[6] as number)) };
  const grade = own(px, skin, partOf(none, all, strength), base, "off", strength, light);
  return { grade, before, after: readTones(gradeAll(px.rgb, grade), px, skin), took };
}

/**
 * A film grade for `s`, a shot's frames as they are, or the pixels of several
 * in the same light (`sameLight`, `pool`), which then need `forPeople` each. `base` is read
 * as a reference match reads it: its input, exposure, temperature, tint and
 * finishing are kept and the rest is fitted again, so grading twice doesn't
 * grade the grade. `strength` goes from that start, not from `base`, to the
 * film grade: a clip that already has one, run again at 0.6, gets less of it.
 * A cast in `light` is part of the start.
 */
export function filmGrade(
  s: Samples | Pixels,
  base: Grade = GRADE_DEFAULTS,
  mood: Mood = "natural",
  strength = 1,
  light: FilmLight = "auto",
): FilmResult {
  const m: FilmMood = MOODS[mood];
  const at = start(s, base, strength, light, m.warm);
  const { px, from, rgb, before, took, none, gain, tinted, ...was } = at;

  // The rest is worked out on the picture in its new light: a cast reads as colour the scene never had.
  const balanced = gradeAll(px.rgb, { ...from, ...gain });
  const skin = was.skin.faces.length ? was.skin : pickSkin(balanced, px);
  const read = (now: Grade) => readTones(gradeAll(px.rgb, now), px, skin);
  const lit = readTones(balanced, px, skin);
  const g: Grade = {
    ...from,
    ...gain,
    density: m.density,
    ...{ shadowA: tinted * m.shadows[0], shadowB: tinted * m.shadows[1], highB: tinted * m.highs },
    lumaSat: LUMA_SAT,
  };
  const wanted = (grey = 0) => {
    const { q, skin } = toneAims(lit, m, grey);
    const all = q.map((want, i) => {
      const from = lit.q[i] as number;
      // Two percentiles of blacks: a wall or a sky isn't one.
      return { from, want, weight: WEIGH[i] as number, black: i < 2 && from < 0.2 };
    });
    if (lit.skin && skin)
      all.push({
        ...{ from: lit.skin.luma, want: skin, weight: lit.skin.face ? FACE : MAYBE },
        black: false,
      });
    return all;
  };
  let tones = wanted();
  const chroma = m.chroma * filmChroma(lit.chroma);
  // Skin holds the picture's colour back, with room: a face's own warp settles its colour after
  // this, and something that's only skin's colour is as often sand or dry grass.
  const flesh = lit.skin && skinChroma(lit.skin.chroma);
  const room = lit.skin?.face ? 1.25 : 1.6;
  // What the balance and the dyes add to each tone on top of the curve, measured and allowed for.
  let extra = tones.map(() => 0);
  for (let k = 0; k < SWEEPS; k++) {
    const curve = toneCurve(
      tones.map((t, i) => ({ ...t, to: t.want - (extra[i] as number) })),
      lit.peak,
    );
    g.curve = curveText(curve);
    const r = read(g);
    const now = [...r.q, r.skin?.luma ?? 0];
    extra = tones.map((t, i) => (now[i] as number) - toneAt(t.from, curve));
    // By now the curve has settled, and shows whether it left the blacks grey.
    if (k === 2) tones = wanted(greyed(r.q[0] as number));
    let more = chroma / Math.max(0.01, r.chroma);
    if (r.skin && flesh)
      more = clamp(more, flesh[0] / room / r.skin.chroma, (room * flesh[1]) / r.skin.chroma);
    g.saturation = round(clamp(g.saturation * more ** 0.8, 0.7, 1.5), 3);
  }

  const grade = own(px, skin, partOf(none, g, strength), base, mood, strength, light);
  return {
    ...{ grade, took, after: read(grade) },
    before: { ...before, skin: readSkin(rgb, skin) },
  };
}

/**
 * A shot's whole grade, over the one it shares with others in the same light:
 * its own finishing, its faces' colour, and the edges let down round them
 * (`edges` false for a picture whose edges aren't the video's). No setting of
 * the whole picture can put a face right and move nothing else.
 */
export function forPeople(
  s: Samples | Pixels,
  shared: Grade,
  base: Grade = GRADE_DEFAULTS,
  film: Film = "natural",
  strength = 1,
  edges = true,
): Grade {
  const px = "n" in s ? s : pixels(s);
  const skin = pickFaces(gradeAll(px.rgb, kept(base)), px);
  const grade = { ...shared, ...finishing(base) };
  return own(px, skin, grade, base, film, strength, saidOf(shared)?.light, edges);
}

/** `grade` with what's one shot's own in it, and the mark of the fit that made it (`saidOf`). */
function own(
  px: Pixels,
  skin: Skin,
  grade: Grade,
  base: Grade,
  film: Film,
  strength: number,
  light: FilmLight = "auto",
  edges = true,
): Grade {
  const out = { ...grade, warp: "" };
  // A vignette somebody set, or took off, is theirs. The one the last fit drew is this one's to change.
  const mine = base.fitted ? base.fitted.split(" ")[2] === drawn(base) : !base.vignette;
  if (mine) for (const k of EDGES) out[k] = GRADE_DEFAULTS[k];
  if (film !== "off") {
    const { gainR, gainG, gainB } = grade;
    const some = skin.faces.length > 0;
    const lit = some && readSkin(gradeAll(px.rgb, { ...kept(base), gainR, gainG, gainB }), skin);
    const rgb = gradeAll(px.rgb, out);
    const now = some && readSkin(rgb, skin);
    if (lit && now) out.warp = skinWarp(now.rgb, skinChroma(lit.chroma), strength);
    const down = vignetteOf(skin.faces, MOODS[film], strength * (1 - burnt(rgb, px.n)));
    if (mine && edges && down.vignette) Object.assign(out, down);
  }
  const lamp = light === "auto" ? [] : [marked(light)];
  out.fitted = [film, round(strength, 3), mine ? drawn(out) : "-", sum(out), ...lamp].join(" ");
  return out;
}

/** What was said of the light, as a mark has it. */
function marked(light: FilmLight): string {
  if (typeof light !== "object") return light;
  if ("white" in light) return spot(light.white).join();
  return `cast:${round(light.cast.warm)},${round(light.cast.green)}`;
}

/**
 * The settings of a window over the people in `s`, on top of `grade`, that
 * give their faces `stops` more light: a gamma, which hardly moves a bright
 * sky behind them, and the colour it thins put back. Nothing back when no
 * face is found.
 */
export function relight(s: Samples | Pixels, grade: Grade, stops: number) {
  const px = "n" in s ? s : pixels(s);
  const skin = pickFaces(gradeAll(px.rgb, kept(grade)), px);
  const face = readSkin(gradeAll(px.rgb, grade), skin);
  if (!face) return;
  const to = clamp(face.luma * 2 ** (stops / 2.4), face.luma, Math.max(face.luma, LIT));
  const gammaM = round(clamp(Math.log(face.luma) / Math.log(to), 1, 3), 3);
  const saturation = round(1 + 0.35 * (gammaM - 1), 3);
  return { window: { gammaM, saturation }, faces: skin.faces, was: face.luma, is: to };
}

/** A sum of the settings a fit decides, of those that aren't at their defaults. */
function sum(g: Grade): string {
  const plain = kept(g);
  let h = 0x811c9dc5;
  for (const [k, v] of Object.entries(plain))
    if (k !== "fitted" && g[k as keyof Grade] !== v)
      for (const c of `${k} ${g[k as keyof Grade]} `)
        h = Math.imul(h ^ (c.codePointAt(0) as number), 0x01000193);
  return (h >>> 0).toString(36);
}

/** The one colour of `rgb`, some pixels of something white: short enough to keep in a mark. */
const spot = (rgb: ArrayLike<number>): V3 =>
  [0, 1, 2].map((k) =>
    round(
      median(Float64Array.from({ length: rgb.length / 3 }, (_, i) => rgb[i * 3 + k] as number)),
    ),
  ) as V3;

export type Said = { film: Film; strength: number; light?: FilmLight };

/**
 * What the last fit of `g` was asked for, off the mark it left: the film, the
 * strength, the vignette it drew ("-" when somebody's own was left), a sum of
 * the rest, and what somebody said of the light: `white`, `keep`, the colour
 * of something white as the camera has it, or `cast:` and the stops of warmth
 * and green the fit takes out for a cast. It's there after a person
 * has changed the grade too: what they said of the clip still holds.
 */
export function saidOf(g: Grade): Said | undefined {
  const [film = "", strength, , , lamp = ""] = g.fitted.split(" ");
  if (film !== "off" && !Object.hasOwn(MOODS, film)) return;
  const said = { film: film as Film, strength: clamp(Number(strength) || 0, 0, 1) };
  if ((FILM_LIGHTS as readonly string[]).includes(lamp)) return { ...said, light: lamp as "white" };
  const [, cast, of = ""] = lamp.match(/^(cast:)?(.*)$/) ?? [];
  const v = of.split(",").map(Number);
  if (v.length !== (cast ? 2 : 3) || !v.every(Number.isFinite)) return said;
  const [warm = 0, green = 0] = v;
  return { ...said, light: cast ? { cast: { warm, green } } : { white: v } };
}

/**
 * `saidOf` a grade that's still as a fit left it. So the next fit knows its
 * own work, which it may do again, from what a person has made, or changed the
 * colour of since: nothing back for those.
 */
export const filmOf = (g: Grade): Said | undefined =>
  g.fitted.split(" ")[3] === sum(g) ? saidOf(g) : undefined;

/** What a film grade keeps of the grade a clip has: its input, exposure, temperature, tint and finishing. */
const kept = (base: Grade): Grade => ({ ...correction(base), ...finishing(base) });
const finishing = (g: Grade): Partial<Grade> =>
  Object.fromEntries(FINISH_KEYS.map((k) => [k, g[k]]));
const EDGES = ["vignette", "vignetteX", "vignetteY", "vignetteSize", "vignetteFeather"] as const;
const drawn = (g: Grade) => EDGES.map((k) => g[k]).join();

/** The numbers a fit sets. */
const FITTED = [
  "gainR",
  "gainG",
  "gainB",
  "gainM",
  "density",
  "shadowA",
  "shadowB",
  "highB",
  "saturation",
] as const;

/** `strength` of the way from `from`, where 0 leaves it, to `g`: its numbers, and its curves toward where they do nothing. */
function partOf(from: Grade, g: Grade, strength: number): Grade {
  if (strength === 1) return g;
  if (!strength) return { ...from };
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
  };
  for (const k of FITTED) out[k] = round(from[k] + (g[k] - from[k]) * strength);
  return out;
}
