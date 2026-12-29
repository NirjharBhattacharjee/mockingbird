/**
 * A shot's picture as an agent is shown it, 1280 pixels on its long side, and
 * what's measured off those same pixels. Everything `color_read` says of a
 * picture as shown, or of a spot in it, is read here, so a number is always
 * about what the still has at that place.
 */
import { GRADE_DEFAULTS } from "@mockingbird/grade";
import { luma } from "@mockingbird/grade/colour";
import {
  type Light,
  type Pixels,
  pickFaces,
  pickSkin,
  pixels,
  readLight,
  readTones,
  stopsOff,
  type Tones,
} from "@mockingbird/grade/film-read";
import type { V3 } from "@mockingbird/grade/inputs";
import { unrolled } from "@mockingbird/grade/pixel";
import { gradeAll } from "@mockingbird/grade/solve";
import { callSignal } from "@mockingbird/motion/children";
import { ffmpeg } from "../../contact-sheet.ts";
import type { Effect } from "../../effects/catalog.ts";
import type { Mask } from "../../effects/masks.ts";
import { toJpeg } from "../../inspect/matrix.ts";
import { even } from "../../inspect/probe.ts";
import { cropBars } from "../../inspect/samples.ts";
import { effect } from "../grade.ts";
import type { Seen, Shot } from "../see.ts";
import { still } from "../sheet.ts";

/** A still's long side, in pixels. */
export const SIDE = 1280;
/** How long a clip's last frame may be on screen, in seconds: down to ten a second. */
const LAST = 0.1;
/** From here up a channel is burnt, and to here down luma is black. */
export const [BURNT, BLACK] = [0.985, 0.02];
/**
 * A camera's curve hides colour near white, and a reading is worked back out of that (`unrolled`).
 * From the first level up cameras differ enough for it to be a third off, and from the second a
 * white thing can show next to nothing of a cast (docs/COLOUR_FILM.md).
 */
export const [NEAR_WHITE, NO_CAST] = [0.9, 0.95];

export type Picture = { rgb: Uint8Array; w: number; h: number };
/** A shot that's been read, and how the video frames it at a still's size: `whole` when it's all of it. */
export type Framed = { shot: Seen; crop: Shot["crop"]; effects: Effect[] };

/** The camera's own picture: `input` and nothing else. */
export const cameraOnly = ({ shot }: Framed): Effect[] =>
  shot.base.input === "rec709" ? [] : [effect({ ...GRADE_DEFAULTS, input: shot.base.input })];

/** The size of `f`'s still. */
function sizeOf({ shot, crop }: Framed): [number, number] {
  const [w = 16, h = 9] = (crop?.size ?? shot.size).split("x").map(Number);
  const k = SIDE / Math.max(w, h);
  return [Math.max(2, even(w * k)), Math.max(2, even(h * k))];
}

/** `f` through `effects`, at its best moment, or `at` seconds of its source. */
export async function pictureOf(f: Framed, effects: Effect[], at?: number): Promise<Picture> {
  const { shot, crop } = f;
  const [w, h] = sizeOf(f);
  const here = {
    ...shot,
    crop: { filter: crop?.filter ?? `scale=${w}:${h}`, size: `${w}x${h}` },
  };
  if (at === undefined) return { rgb: await still(here, effects, w, h), w, h };
  // Told a moment, it's that one or none: `still` would fall back to the clip's start.
  // A window's path is timed from there, so it's moved by as much.
  const from = shot.from ?? 0;
  const then = async (t: number) => {
    const moved = effects.map((e) => {
      const path = (e.mask as Mask | undefined)?.path?.map((p) => ({ ...p, at: p.at - t + from }));
      return path ? { ...e, mask: { ...(e.mask as Mask), path } } : e;
    });
    return { rgb: await still({ ...here, from: t, at: t }, moved, w, h), w, h };
  };
  try {
    return await then(at);
  } catch (error) {
    callSignal()?.throwIfAborted();
    // The last frame is on screen until the end, and a seek past its start finds none.
    return then(Math.max(from, at - LAST)).catch(() => Promise.reject(error));
  }
}

/** `p` as a JPEG in `file`, at ffmpeg's quality `q`. */
export async function saveJpeg({ rgb, w, h }: Picture, file: string, q: number): Promise<void> {
  await ffmpeg(
    [
      ...["-f", "rawvideo", "-pix_fmt", "rgb24", "-s", `${w}x${h}`, "-i", "-"],
      ...["-vf", `${toJpeg("iw")},format=yuvj420p`, "-frames:v", "1", "-q:v", String(q), file],
    ],
    rgb,
  );
}

/** What a picture shown measures: its tones and its people, and how much of it, 0 to 1, is burnt out or black. */
export type Facts = { q: number[]; skin: Tones["skin"]; burnt: number; black: number };

export function factsOf({ rgb, w, h }: Picture, shot: Seen): Facts {
  const s = cropBars(
    Float32Array.from(rgb, (v) => v / 255),
    w,
    h,
  );
  const c = s.cut ?? { x: 0, y: 0, w: 1, h: 1 };
  const faces = facesAt(shot).map((f) => ({
    ...{ frame: 0, x: (f.x - c.x) / c.w, y: (f.y - c.y) / c.h, w: f.w / c.w, h: f.h / c.h },
  }));
  const px = pixels({ ...s, shots: [0], faces });
  const found = pickFaces(px.rgb, px);
  const { q, skin } = readTones(px.rgb, px, found.i.length ? found : pickSkin(px.rgb, px));
  let [burnt, black] = [0, 0];
  for (let i = 0; i < s.rgb.length; i += 3) {
    const v = [s.rgb[i], s.rgb[i + 1], s.rgb[i + 2]] as V3;
    if (Math.max(...v) >= BURNT) burnt++;
    if (luma(v) <= BLACK) black++;
  }
  const all = s.rgb.length / 3;
  return { q, skin, burnt: burnt / all, black: black / all };
}

/** The faces in the frame `see` took for the best moment: the one with the most face in it, by the same rule. */
function facesAt({ px, frames }: Seen) {
  const all = px.faces.map((f) => f.face);
  const area = (k: number) =>
    all.filter((f) => f.frame === k).reduce((n, { w, h }) => n + w * h, 0);
  const best = Array.from({ length: frames }, (_, k) => k).reduce(
    (a, k) => (area(k) > 1.1 * area(a) ? k : a),
    frames >> 1,
  );
  return all.filter((f) => f.frame === best);
}

/** The light of each stretch read, by its pixels: 18 ms a clip is a second for sixty. */
const lights = new WeakMap<Pixels, Light>();
/**
 * The light as the engine reads it, in the camera's picture: what the clip's own exposure,
 * temperature and tint do isn't in it. It's read behind the curve that hides colour near white, and
 * goes by what's bright, so what's near white is left out when a fifth of the picture isn't. Of six
 * casts planted in each of 43 clips, 36% then read within 0.35 stops of warmth and 0.13 of green,
 * against a quarter, and 64% of those it's sure of; of pictures nearly all near white 27%, against 12%.
 */
export function lightOfCamera({ px, base }: Pick<Seen, "px" | "base">): Light {
  const had = lights.get(px);
  if (had) return had;
  const rgb = gradeAll(px.rgb, { ...GRADE_DEFAULTS, input: base.input });
  const at = (i: number) => rgb.subarray(i * 3, i * 3 + 3);
  const under = (most: number) =>
    Array.from({ length: px.n }, (_, i) => i).filter((i) => Math.max(...at(i)) < most);
  const dim = under(NEAR_WHITE);
  const some = dim.length < 0.2 * px.n ? under(BURNT) : dim;
  const open = Float64Array.from(some, (i) => px.open[i] as number);
  const light = { warm: 0, green: 0, sure: 0 };
  if (some.length >= 0.02 * px.n) {
    const back = some.flatMap((i) => [...at(i)].map(unrolled(base.input)));
    Object.assign(light, readLight(back, { ...px, n: some.length, open }, false, Infinity));
    // Of a picture that's nearly all burnt, what's left can't be as sure.
    light.sure *= Math.min(1, some.length / (0.2 * px.n));
  }
  lights.set(px, light);
  return light;
}

/** How many stops lighter than most clips the camera's picture is, or darker, under 0: what the clip's own exposure does isn't in it. */
export function stopsOfCamera({ px, read, base: { input } }: Pick<Seen, "px" | "read" | "base">) {
  if (input === "rec709") return stopsOff(read);
  const rgb = gradeAll(px.rgb, { ...GRADE_DEFAULTS, input });
  return stopsOff(readTones(rgb, px, { i: [], faces: [] }), input);
}

/** A cast in the form `color_grade` takes one: stops, none negative, and nothing for a part too small to see. */
export type Cast = { orange?: number; blue?: number; green?: number; magenta?: number };
export function castOf({ warm, green }: { warm: number; green: number }): Cast {
  const part = (v: number, plus: string, minus: string) =>
    Math.abs(v) < 0.03 ? {} : { [v > 0 ? plus : minus]: Number(Math.abs(v).toFixed(2)) };
  return { ...part(warm, "orange", "blue"), ...part(green, "green", "magenta") };
}
