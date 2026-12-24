/**
 * Frames as numbers for measuring and matching colour (docs/COLOUR_PLAN.md,
 * foundation): up to `frames` frames spread over a stretch of a video, or a
 * still's one, made small, read as 16-bit RGB the way the grade's LUT sees
 * the picture, with any letterbox cut off. The reference match (F1) and the
 * scopes' comparison (F4) both read pictures through this.
 */
import type { Samples } from "@mockingbird/grade";
import { spawn } from "@mockingbird/motion/children";
import { toSdrFor } from "./hdr.ts";
import { even, probe, SQUARE } from "./probe.ts";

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
  /** Cut times in seconds (from `scenes`), to number each frame's shot. */
  cuts?: number[];
  /** Read off the keyframes alone, each frame the nearest one before: for frames far apart in a long stretch. */
  keys?: boolean;
  /** Find the cuts between the frames as well, off the same decode: not with `keys`, which skips most of it. */
  watch?: boolean;
};

/** Logs the time of each cut, as the `scenes` tool finds them, whatever ffmpeg's log level is. */
const CUTS =
  "scale=-2:90:flags=fast_bilinear,scdet=threshold=10,metadata=print:key=lavfi.scd.time:file='pipe\\:2',nullsink";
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
    cuts = [],
    keys = false,
    watch = false,
  }: SampleOptions = {},
): Promise<Samples> {
  const info = await probe(path);
  if (!info.video) throw new Error(`${path} has no picture.`);
  const [w = 1, h = 1] = (crop?.size ?? info.size).split("x").map(Number);
  const height = Math.max(2, even((width * h) / w));
  const still = !(info.seconds > 0.1);
  const end = Math.min(to ?? info.seconds, info.seconds);
  const span = Math.max(0.04, end - from);
  const step = span / Math.max(1, frames);
  const skip = keys && !still;
  const find = watch && !keys && !still;
  const vf = [
    still ? "" : `fps=${1 / step}`,
    toSdrFor(info.transfer) ?? "",
    crop ? `${SQUARE},${crop.filter}` : "",
    filter ?? "",
    `scale=${width}:${height}:${filter ? "in_color_matrix=bt709" : decode}:flags=area`,
    "format=rgb48le",
  ]
    .filter(Boolean)
    .join(",");
  const proc = spawn(
    [
      ...["ffmpeg", "-nostdin", "-loglevel", "error"],
      ...(skip ? ["-skip_frame", "nokey"] : []),
      ...(still ? [] : ["-ss", String(from), "-t", String(span)]),
      ...["-i", path, "-an"],
      ...(find
        ? ["-filter_complex", `[0:v]split[a][b];[b]${CUTS};[a]${vf}[c]`, "-map", "[c]"]
        : ["-vf", vf]),
      ...(still ? ["-frames:v", "1"] : []),
      ...["-f", "rawvideo", "-pix_fmt", "rgb48le", "-"],
    ],
    { stdout: "pipe", stderr: "pipe" },
  );
  const [bytes, why, code] = await Promise.all([
    new Response(proc.stdout).arrayBuffer(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (code !== 0) throw new Error(`ffmpeg couldn't read ${path}: ${why.trim()}`);
  const n = Math.floor(bytes.byteLength / (width * height * 6)) * width * height * 3;
  // A screen recording can go minutes between keyframes.
  if (!n && keys) return samples(path, { from, to, frames, width, crop, filter, decode, cuts });
  if (!n) throw new Error(`No frames in ${path} between ${from} s and ${end} s.`);
  const words = new Uint16Array(bytes, 0, n);
  const rgb = Float32Array.from(words, (v) => v / 65535);
  const cut = cropBars(rgb, width, height);
  const count = n / (width * height * 3);
  const shots = Array.from({ length: count }, (_, i) => {
    const t = from + i * step;
    return cuts.filter((c) => c <= t).length;
  });
  if (!find) return { ...cut, shots };
  const found = [...why.matchAll(/lavfi\.scd\.time=([\d.]+)/g)].map((m) => from + Number(m[1]));
  return { ...cut, shots, cuts: found.filter((c) => c > from + END && c < end - END) };
}
