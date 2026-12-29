/** A stretch of footage as a film grade sees it: some of its pixels, the faces in it, and how its light and tones read. */
import type { Face, Grade, Samples } from "@mockingbird/grade";
import { inputDecode } from "@mockingbird/grade/bake";
import {
  type FilmRead,
  type Pixels,
  pickFaces,
  pixels,
  readFilm,
} from "@mockingbird/grade/film-read";
import { type Footage, footage, footageStats } from "@mockingbird/grade/footage";
import type { V3 } from "@mockingbird/grade/inputs";
import { FACE_SIDE, type FaceFinder } from "@mockingbird/matte/faces";
import { even, probe } from "../inspect/probe.ts";
import { MANY, type SampleOptions, samples } from "../inspect/samples.ts";
import { seekable } from "../inspect/stream.ts";

export type Shot = {
  /** What to call it: a clip's id. */
  id: string;
  path: string;
  from?: number;
  to?: number;
  /** Its grade now: a film grade keeps its input, exposure, temperature, tint and finishing. */
  base: Grade;
  /** The part of the picture the finished video shows. */
  crop?: SampleOptions["crop"];
  /** Read two frames a second, to follow the faces in it. */
  follow?: boolean;
  /** Shown as two parts of its picture (a split), so its edges aren't the video's. */
  split?: boolean;
  /** Why no window can stay on the people in it, when it can't. */
  loose?: string;
};

export type Seen = Shot & {
  px: Pixels;
  read: FilmRead;
  kind: Footage;
  /** Whether it's a screen, a slide or a drawing, whose colours are what their maker chose. */
  drawn: boolean;
  /** The moment that shows it best, in seconds of its source: the one with the most face in it. */
  at: number;
  /** Whether it's a still picture, which has only the one moment. A film's best can be its start too. */
  photo: boolean;
  /** The frames read, each in the middle of its `every` seconds of the stretch. */
  frames: number;
  every: number;
  /** Where it cuts to another picture, in seconds of its source: one grade can't suit both. */
  cuts: number[];
  /** Its size as shown, `WxH`, and that moment at 16 by 9 pixels. */
  size: string;
  small: Float32Array;
};

/** Frames read of a stretch: fewer of a short one, never more; and the most to follow a face. */
const FRAMES = [3, 12, 60] as const;
/** Frames further apart than this, in seconds, are read off keyframes alone: a long take needn't be decoded end to end. */
const APART = 4;
/** More frames than this are read at half the size the face finder takes: a face walking past isn't small. */
const FULL = 24;
/**
 * How much of a frame its three commonest colours have to hold for it to be
 * drawn: in crops of six web pages it's 0.60 at least, and in 717 stills off a
 * camera, a plain sky's among them, 0.43 at most.
 */
const DRAWN = 0.5;
/** Two moments of one file nearer than this, of 0 to 1 a pixel, are one picture. */
const SAME = 0.05;
/** A cut whose picture is back within this long, in seconds, was a flash. */
const FLASH = 0.25;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Reads `shot`, with `faces` to find who's in it: without one, skin is read by its colour. Nothing back if it has no picture. */
export async function see(shot: Shot, faces?: FaceFinder): Promise<Seen | undefined> {
  const info = await probe(await seekable(shot.path), { grid: false });
  if (!info.video) return;
  const size = shot.crop?.size ?? info.size;
  const [w = 1, h = 1] = size.split("x").map(Number);
  const from = shot.from ?? 0;
  const span = Math.max(0, Math.min(shot.to ?? info.seconds, info.seconds) - from);
  const [least, most] = [FRAMES[0], FRAMES[shot.follow ? 2 : 1]];
  const frames = clamp(Math.ceil(2 * (shot.follow ? span : Math.sqrt(span))), least, most);
  const s = await samples(shot.path, {
    ...{ from, to: shot.to, frames, crop: shot.crop },
    width: Math.max(2, even((w * FACE_SIDE) / Math.max(w, h) / (frames > FULL ? 2 : 1))),
    // Decoded as the render decodes it: Apple Log is BT.2020 (gradeFilter).
    decode: inputDecode(shot.base.input),
    asLog: shot.base.input !== "rec709",
    // Not to follow somebody: a keyframe can be seconds from where they are.
    keys: !shot.follow && span / frames > APART,
    watch: true,
  });
  s.faces = faces && (await everyFace(s, faces));
  const area = (k: number) =>
    (s.faces ?? []).filter((f) => f.frame === k).reduce((a, f) => a + f.w * f.h, 0);
  // The middle one, unless another shows more of somebody.
  const best = s.shots
    .map((_, k) => k)
    .reduce((a, k) => (area(k) > 1.1 * area(a) ? k : a), s.shots.length >> 1);
  const px = pixels(s);
  const every = span / frames;
  const photo = !(info.seconds > 0.1);
  return {
    ...{ ...shot, px, size, photo },
    at: photo ? 0 : (s.at?.[best] ?? from + (best + 0.5) * every),
    small: shrunk(s, best),
    ...{ frames: s.shots.length, every, cuts: await steady(shot, s.cuts ?? []) },
    drawn: /^(yuva|rgba|argb|bgra|abgr|gbrap|ya\d)/.test(info.pix) || isDrawn(s),
    read: readFilm(px.rgb, px, pickFaces(px.rgb, px)),
    kind: footage(footageStats(s)),
  };
}

/**
 * `cuts` without the flashes: a camera's flash or a flicker reads as a cut to
 * white and one back, and the picture on both sides of it is the same one.
 * ponytail: only the first `MANY` are looked at, one read each; a clip with
 * more is an edited video, or a strobe, which is then still reported.
 */
async function steady({ path, base, from = 0, to }: Shot, cuts: number[]): Promise<number[]> {
  const out: number[] = [];
  let back = 0;
  for (const c of cuts.slice(0, MANY)) {
    // The way back from the flash before it.
    if (c < back) continue;
    const s = await samples(path, {
      // From early enough to have a frame before the cut at 10 a second.
      ...{ from: Math.max(from, c - 0.2), to: Math.min(to ?? Infinity, c + FLASH) },
      ...{ frames: 8, width: 16, decode: inputDecode(base.input), asLog: base.input !== "rec709" },
    });
    if (apart(shrunk(s, 0), shrunk(s, s.shots.length - 1)) < SAME) back = c + FLASH;
    else out.push(c);
  }
  return [...out, ...cuts.slice(MANY)];
}

async function everyFace(s: Samples, faces: FaceFinder): Promise<Face[]> {
  const size = s.width * s.height * 3;
  const out: Face[] = [];
  for (let frame = 0; frame < s.shots.length; frame++) {
    const rgb = s.rgb.subarray(frame * size, (frame + 1) * size);
    for (const { x, y, w, h } of await faces.find(rgb, s.width, s.height))
      out.push({ frame, x, y, w, h });
  }
  return out;
}

/** Frame `frame` of `s` at 16 by 9 pixels. */
function shrunk(s: Samples, frame: number): Float32Array {
  const [w, h] = [16, 9];
  const out = new Float32Array(w * h * 3);
  const count = new Float32Array(w * h);
  for (let y = 0; y < s.height; y++)
    for (let x = 0; x < s.width; x++) {
      const to = Math.floor((y * h) / s.height) * w + Math.floor((x * w) / s.width);
      const i = ((frame * s.height + y) * s.width + x) * 3;
      for (let k = 0; k < 3; k++)
        out[to * 3 + k] = (out[to * 3 + k] as number) + (s.rgb[i + k] as number);
      count[to] = (count[to] as number) + 1;
    }
  return out.map((v, i) => v / (count[Math.floor(i / 3)] || 1));
}

/** How far two small pictures are from each other, 0 to 1 a pixel. */
const apart = (a: Float32Array, b: Float32Array) =>
  a.reduce((n, v, i) => n + Math.abs(v - (b[i] as number)), 0) / a.length;

/** Whether two shots show the same picture, as the two sides of a jump cut do. */
export function alike(a: Seen, b: Seen): boolean {
  if (a.path !== b.path || a.size !== b.size) return false;
  return apart(a.small, b.small) < SAME;
}

/** Whether most frames are a few exact colours, as a page is and nothing a camera saw is. Black aside: a night has plenty. */
function isDrawn({ rgb, width, height, shots }: Samples): boolean {
  const size = width * height * 3;
  const few = shots.filter((_, frame) => {
    const count = new Map<number, number>();
    let all = 0;
    // One pixel in seven is plenty.
    for (let i = frame * size; i < (frame + 1) * size; i += 21) {
      const [r, g, b] = [0, 1, 2].map((k) => Math.round(255 * (rgb[i + k] as number))) as V3;
      if (Math.max(r, g, b) < 12) continue;
      all++;
      const colour = (r << 16) | (g << 8) | b;
      count.set(colour, (count.get(colour) ?? 0) + 1);
    }
    const top = [...count.values()].sort((a, b) => b - a).slice(0, 3);
    return top.reduce((a, b) => a + b, 0) > DRAWN * all;
  });
  return few.length > shots.length / 2;
}

/** The pixels round a point of `shot`, 0 to 1 across and down, at `at`: something the agent sees is white. */
export async function patch(
  { path, crop, base }: Shot,
  { x, y, at }: { x: number; y: number; at: number },
): Promise<Float32Array> {
  // A fortieth of the width, held inside the picture.
  const side = "crop=w='max(2,iw/40)':h='max(2,iw/40)'";
  const here = `${side}:x='clip(${x}*iw-ow/2,0,iw-ow)':y='clip(${y}*ih-oh/2,0,ih-oh)'`;
  const s = await samples(path, {
    ...{ from: at, to: at + 0.04, frames: 1, width: 16 },
    crop: { filter: [crop?.filter, here].filter(Boolean).join(","), size: "16x16" },
    decode: inputDecode(base.input),
    asLog: base.input !== "rec709",
  });
  return s.rgb;
}
