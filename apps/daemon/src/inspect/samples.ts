/**
 * Frames as numbers for measuring and matching colour: up to `frames` frames spread over a stretch of a video, or a
 * still's one, made small, read as 16-bit RGB the way the grade's LUT sees
 * the picture, with any letterbox cut off. The reference match and the
 * scopes' comparison both read pictures through this.
 */
import type { Samples } from "@mockingbird/grade";
import { spawn } from "@mockingbird/motion/children";
import { toSdrFor } from "./hdr.ts";
import { is601, TO_709 } from "./matrix.ts";
import { even, probe, SQUARE } from "./probe.ts";
import { seekable } from "./stream.ts";
import { fewThreads } from "./threads.ts";

export type SampleOptions = {
  from?: number;
  to?: number;
  /** Most frames to read, spread evenly. */
  frames?: number;
  /** Width to read at; the height keeps the picture's shape. */
  width?: number;
  /** The part of the picture a clip shows (render's `frame`), read in place of all of it, and its size, `WxH`. */
  crop?: { filter: string; size: string };
  /** Filters to put on the picture first, such as a grade's (`graded`). */
  filter?: string;
  /** How to read an ungraded picture, as `scale` options (`inputDecode`); a graded one is always BT.709. */
  decode?: string;
  /** The picture is a camera's log (`decode` or `filter` reads it so), whatever its tag says. */
  asLog?: boolean;
  /** Cut times in seconds (from `scenes`), to number each frame's shot. */
  cuts?: number[];
  /** Read off the keyframes alone, each frame the nearest one before: for frames far apart in a long stretch. */
  keys?: boolean;
  /** Find the cuts between the frames as well: off the same decode, or with `keys` by reading only what's between two keyframes that differ. */
  watch?: boolean;
};

/** Logs `key` of each frame that has it, as the `scenes` tool finds cuts, whatever ffmpeg's log level is. */
const watched = (key: string) =>
  `scale=-2:90:flags=fast_bilinear,scdet=threshold=10,metadata=print:key=lavfi.scd.${key}:file='pipe\\:2'`;
/**
 * Two keyframes further apart than this, of 0 to 100, may have a cut between
 * them. A cut is 10 from one frame to the next, and the 103 in five videos,
 * edited, on a phone and off a screen, were all 10 or more from keyframe to
 * keyframe.
 */
const DIFFERS = 8;
/** Cuts enough to know a long stretch is an edited video: the rest of it isn't looked through. */
export const MANY = 20;
/** A cut nearer than this to either end, in seconds, is the edit's own, a frame out. */
const END = 0.1;

/** A row or column darker than this at its brightest, in every frame, is letterbox. */
const BAR = 0.03;

/** How many rows or columns at each end are letterbox, given the brightest in each: at most 30% a side. */
export function bars(max: ArrayLike<number>, dark = BAR): [number, number] {
  const edge = (from: number, by: number) => {
    let k = 0;
    while (k < Math.floor(max.length * 0.3) && (max[from + k * by] as number) < dark) k++;
    return k;
  };
  return [edge(0, 1), edge(max.length - 1, -1)];
}

/** `rgb` (frames of `w`x`h`) with the black bars round the picture cut off, at most 30% of each side, and what's left of the frame. */
export function cropBars(rgb: Float32Array, w: number, h: number): Omit<Samples, "shots"> {
  const frames = rgb.length / (w * h * 3);
  const rowMax = new Float32Array(h);
  const colMax = new Float32Array(w);
  for (let f = 0; f < frames; f++)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = ((f * h + y) * w + x) * 3;
        const v = Math.max(rgb[i] as number, rgb[i + 1] as number, rgb[i + 2] as number);
        if (v > (rowMax[y] as number)) rowMax[y] = v;
        if (v > (colMax[x] as number)) colMax[x] = v;
      }
  const [[top, bottom], [left, right]] = [bars(rowMax), bars(colMax)];
  if (!(top || bottom || left || right)) return { rgb, width: w, height: h };
  const [cw, ch] = [w - left - right, h - top - bottom];
  const out = new Float32Array(frames * cw * ch * 3);
  for (let f = 0; f < frames; f++)
    for (let y = 0; y < ch; y++) {
      const at = ((f * h + y + top) * w + left) * 3;
      out.set(rgb.subarray(at, at + cw * 3), (f * ch + y) * cw * 3);
    }
  return {
    rgb: out,
    width: cw,
    height: ch,
    cut: { x: left / w, y: top / h, w: cw / w, h: ch / h },
  };
}

/** Runs ffmpeg and gives what it wrote and said. */
async function ffmpeg(args: string[]) {
  const proc = spawn(["ffmpeg", "-nostdin", "-loglevel", "error", ...args], {
    ...{ stdout: "pipe", stderr: "pipe" },
  });
  const [bytes, why, code] = await Promise.all([
    new Response(proc.stdout).arrayBuffer(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { bytes, why, code };
}

/** The times of the cuts in ffmpeg's log, `from` seconds added back. */
const cutsIn = (log: string, from: number) =>
  [...log.matchAll(/lavfi\.scd\.time=([\d.]+)/g)].map((m) => from + Number(m[1]));

/**
 * The cuts from `from` to `end`, given the keyframes there and how far each is
 * from the one before. Only between two that differ is every frame read, and
 * before the first and after the last, where there's nothing to compare. It
 * stops once it has `MANY`.
 */
async function cutsBetween(
  path: string,
  keys: { at: number; apart: number }[],
  from: number,
  end: number,
): Promise<number[]> {
  const spans: [number, number][] = [];
  const all = [...keys, { at: end, apart: 100 }];
  for (const [i, { at, apart }] of all.entries()) {
    const start = i ? (all[i - 1]?.at as number) : from;
    if (at - start < END || (i && apart < DIFFERS)) continue;
    const last = spans.at(-1);
    if (last && start - last[1] < END) last[1] = at;
    else spans.push([start, at]);
  }
  const file = await seekable(path);
  const out: number[] = [];
  for (const [a, b] of spans) {
    if (out.length >= MANY) break;
    const read = (hw: string[]) =>
      // A little past the end, since the cut may be the keyframe itself.
      ffmpeg([
        ...[...hw, ...fewThreads(), "-ss", String(a), "-t", String(b - a + END)],
        ...["-i", file, "-an"],
        ...["-vf", watched("time"), "-f", "null", "-"],
      ]);
    // The hardware reads a phone's 4K several times as fast, when it can.
    let r = await read(["-hwaccel", "auto"]);
    if (r.code !== 0) r = await read([]);
    if (r.code !== 0) throw new Error(`ffmpeg couldn't look for cuts in ${path}: ${r.why.trim()}`);
    out.push(...cutsIn(r.why, a).filter((c) => c > (out.at(-1) ?? 0) + END));
  }
  return out;
}

/** Frames of `path` as `Samples`. A still picture is one frame of one shot. */
export async function samples(
  path: string,
  {
    from = 0,
    to,
    frames = 60,
    width = 256,
    crop,
    filter,
    decode = "in_color_matrix=bt709",
    asLog = false,
    cuts = [],
    keys = false,
    watch = false,
  }: SampleOptions = {},
): Promise<Samples> {
  const file = await seekable(path);
  const info = await probe(file);
  if (!info.video) throw new Error(`${path} has no picture.`);
  const [w = 1, h = 1] = (crop?.size ?? info.size).split("x").map(Number);
  const height = Math.max(2, even((width * h) / w));
  const still = !(info.seconds > 0.1);
  const end = Math.min(to ?? info.seconds, info.seconds);
  const span = Math.max(0.04, end - from);
  const step = span / Math.max(1, frames);
  const skip = keys && !still;
  const find = watch && !still;
  const vf = [
    // From the start of the stretch, not its first keyframe, so each frame's place is known.
    still ? "" : `fps=${1 / step}${skip ? ":start_time=0" : ""}`,
    // All YUV is read as BT.709 from here, so a BT.601 picture is made BT.709 first, as the
    // render makes it (#1120).
    toSdrFor(info.transfer) ?? (is601(info.matrix) && !asLog ? TO_709 : ""),
    crop ? `${SQUARE},${crop.filter}` : "",
    filter ?? "",
    `scale=${width}:${height}:${filter ? "in_color_matrix=bt709" : decode}:flags=area`,
    "format=rgb48le",
  ]
    .filter(Boolean)
    .join(",");
  const log = watched(skip ? "mafd" : "time");
  const { bytes, why, code } = await ffmpeg([
    ...fewThreads(),
    ...(skip ? ["-skip_frame", "nokey"] : []),
    ...(still ? [] : ["-ss", String(from), "-t", String(span)]),
    ...["-i", file, "-an"],
    ...(find || skip
      ? ["-filter_complex", `[0:v]split[a][b];[b]${log},nullsink;[a]${vf}[c]`, "-map", "[c]"]
      : ["-vf", vf]),
    ...(still ? ["-frames:v", "1"] : []),
    ...["-f", "rawvideo", "-pix_fmt", "rgb48le", "-"],
  ]);
  if (code !== 0) throw new Error(`ffmpeg couldn't read ${path}: ${why.trim()}`);
  const n = Math.floor(bytes.byteLength / (width * height * 6)) * width * height * 3;
  // A screen recording can go minutes between keyframes.
  if (!n && keys)
    return samples(path, { from, to, frames, width, crop, filter, decode, asLog, cuts, watch });
  if (!n) throw new Error(`No frames in ${path} between ${from} s and ${end} s.`);
  const words = new Uint16Array(bytes, 0, n);
  const rgb = Float32Array.from(words, (v) => v / 65535);
  const cut = cropBars(rgb, width, height);
  const count = n / (width * height * 3);
  const shots = Array.from({ length: count }, (_, i) => {
    const t = from + i * step;
    return cuts.filter((c) => c <= t).length;
  });
  const inside = (found: number[]) => found.filter((c) => c > from + END && c < end - END);
  if (!skip) return { ...cut, shots, ...(find ? { cuts: inside(cutsIn(why, from)) } : {}) };
  const seen = [...why.matchAll(/pts_time:([\d.]+)\s+lavfi\.scd\.mafd=([\d.]+)/g)].map((m) => ({
    at: from + Number(m[1]),
    apart: Number(m[2]),
  }));
  // Each frame is the last keyframe `fps` had by then, or the first there is.
  const at = shots.map(
    (_, i) => (seen.findLast((k) => Math.round((k.at - from) / step) <= i) ?? seen[0])?.at ?? from,
  );
  return {
    ...{ ...cut, shots, at },
    ...(find ? { cuts: inside(await cutsBetween(path, seen, from, end)) } : {}),
  };
}
