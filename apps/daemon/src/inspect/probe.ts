import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { sawTracks } from "@mockingbird/audio";
import { spawn } from "@mockingbird/motion/children";
import { hit, isCached } from "../install/cache.ts";
import { mockingbirdHome } from "../runtime.ts";
import { type Transfer, transferOf } from "./hdr.ts";
import { runningAt } from "./rate.ts";

/** Rounds down to an even number, as most codecs need. */
export const even = (n: number) => Math.trunc(n / 2) * 2;

/**
 * Square pixels at the width the picture is shown at. Every clip starts with
 * it: concat refuses clips whose pixel shapes differ, and crops then measure
 * the picture as it's seen.
 */
export const SQUARE = "scale='trunc(iw*sar/2)*2':ih,setsar=1";

/**
 * A path as a filter option inside a graph, escaped at both levels ffmpeg
 * parses: the option value (`\`, `'`, `:`), then the graph (`\`, `'`, `[`, `]`,
 * `,`, `;`). Quoting it instead breaks on an apostrophe: `O'Brien.cube`.
 */
export const quoted = (path: string) =>
  path.replace(/[\\':]/g, (c) => `\\${c}`).replace(/[\\'[\],;]/g, (c) => `\\${c}`);

/**
 * Where a picture's frames are: `rate` a second exactly, the first `start`
 * seconds after the file's start, which is where ffmpeg's `-ss` counts from.
 */
export type Grid = { rate: number; start: number };

/**
 * The streams in a media file, how long it is, its picture's size as played
 * (`WxH`, turned for a phone video recorded on its side) and short side, and
 * its frame rate. `grid: false` skips reading every frame's time, for a file
 * the engine just wrote and only wants the length of (#626).
 */
export async function probe(
  path: string,
  { grid = true } = {},
): Promise<{
  video: boolean;
  audio: boolean;
  seconds: number;
  side: number;
  size: string;
  /** Whether it's shown just as it's stored: not turned or mirrored, its pixels square. */
  asStored: boolean;
  fps: number;
  /** The picture's codec and pixel format, e.g. "h264" and "yuv420p". */
  codec: string;
  pix: string;
  /** Its YUV matrix's tag as ffprobe names it, "" for none. */
  matrix: string;
  /** Whether a WebM's VP8 or VP9 picture is see-through, which its pixel format doesn't say (#1083). */
  alpha: boolean;
  /** How its sound's channels are laid out, as ffmpeg names it ("mono", "5.1(side)"), and how many: 0 for no sound. */
  sides: { layout: string; channels: number };
  /** Its HDR transfer, or undefined for SDR. */
  transfer?: Transfer;
  /** Its frames' grid, for a picture at one rate throughout: see Grid. */
  grid?: Grid;
  /** The file's start time, which `-ss` counts from. */
  zero: number;
  /** When its picture ends, counted from there: before `seconds` where the sound runs on (#948). */
  pictureEnd: number;
}> {
  const proc = spawn(
    [
      "ffprobe",
      ...["-v", "error", "-show_entries"],
      "stream=codec_type,codec_name,pix_fmt,color_transfer,color_space,width,height,sample_aspect_ratio,avg_frame_rate,r_frame_rate,start_time,duration,channels,channel_layout:stream_tags=alpha_mode,DURATION:stream_side_data=side_data_type,rotation:format=duration,start_time",
      ...["-of", "json", path],
    ],
    { stderr: "pipe" },
  );
  const out = await new Response(proc.stdout).text();
  if ((await proc.exited) !== 0) {
    throw new Error(
      `ffprobe couldn't read ${path}: ${(await new Response(proc.stderr).text()).trim()}`,
    );
  }
  const { streams = [], format } = JSON.parse(out);
  type Stream = {
    codec_type: string;
    codec_name?: string;
    pix_fmt?: string;
    color_transfer?: string;
    color_space?: string;
    tags?: Record<string, string>;
    width?: number;
    height?: number;
    sample_aspect_ratio?: string;
    avg_frame_rate?: string;
    r_frame_rate?: string;
    start_time?: string;
    duration?: string;
    channels?: number;
    channel_layout?: string;
    side_data_list?: { side_data_type?: string; rotation?: number }[];
  };
  sawTracks(path, streams.filter((s: { codec_type?: string }) => s.codec_type === "audio").length);
  const has = (type: string) => streams.some((s: Stream) => s.codec_type === type);
  const picture: Stream | undefined = streams.find((s: Stream) => s.codec_type === "video");
  const sound: Stream | undefined = streams.find((s: Stream) => s.codec_type === "audio");
  const { width: w = 0, height: h = 0 } = picture ?? {};
  const [num, den] = (picture?.sample_aspect_ratio ?? "1:1").split(":").map(Number);
  const sar = num && den ? num / den : 1;
  // ffmpeg turns the picture upright as it decodes, so filters see it turned,
  // with its pixel ratio turned over too. The size is SQUARE's, so every clip matches it.
  const turned = Math.abs(picture?.side_data_list?.find((d) => d.rotation)?.rotation ?? 0) === 90;
  const [width, height] = turned ? [even(h / sar), even(w)] : [even(w * sar), even(h)];
  // "30000/1001"; a still picture or an odd file says "0/0".
  const [fn, fd] = (picture?.avg_frame_rate ?? "0/0").split("/").map(Number);
  const fps = fn && fd ? Number((fn / fd).toFixed(3)) : 30;
  // One rate throughout when every frame is on the places of the rate ffprobe says, read once
  // per file. A phone's two rates often differ by a hair (30/1 against 29.998) with every
  // frame on the 30 a second it says: that's its rate (#622). Agreeing rates aren't trusted:
  // a phone can say 30/1 twice with its frames a few ms off (#851). With no such rate, it's the
  // one it runs at while it moves (#899). A file the engine just wrote, probed for its length
  // (`grid: false`), isn't read (#626).
  const [rn, rd] = (picture?.r_frame_rate ?? "0/0").split("/").map(Number);
  const said = rn && rd ? rn / rd : 0;
  const agree = picture?.r_frame_rate === picture?.avg_frame_rate;
  const own = !(fn && fd)
    ? {}
    : !grid
      ? { grid: agree ? fn / fd : undefined }
      : await timing(path, Math.abs(fn / fd / said - 1) < 0.01 ? said : 0);
  const rate = own.grid ?? 0;
  const start = Number(picture?.start_time ?? 0) - Number(format?.start_time ?? 0);
  const seconds = Number(format?.duration ?? 0);
  // A Matroska file says it in a tag, "00:00:02.000000000".
  const [hours, minutes, secs] = (picture?.tags?.DURATION ?? "").split(":").map(Number);
  const lasts =
    Number(picture?.duration) || (hours ?? 0) * 3600 + (minutes ?? 0) * 60 + (secs ?? 0);
  return {
    fps: Number((rate || own.running || fps).toFixed(3)),
    ...(rate && { grid: { rate, start: Number.isFinite(start) ? start : 0 } }),
    codec: picture?.codec_name ?? "",
    pix: picture?.pix_fmt ?? "",
    matrix: picture?.color_space ?? "",
    // In capitals in some files. The other tag asked for is a length.
    alpha: Object.values(picture?.tags ?? {}).includes("1"),
    sides: { layout: sound?.channel_layout ?? "", channels: sound?.channels ?? 0 },
    transfer: transferOf(picture?.color_transfer),
    video: has("video"),
    audio: has("audio"),
    seconds,
    pictureEnd: lasts > 0 ? start + lasts : seconds,
    zero: Number(format?.start_time) || 0,
    side: Math.min(width, height),
    size: `${width}x${height}`,
    // Any matrix, not only a rotation: a half turn or a mirror keeps the size (#863).
    asStored:
      sar === 1 && !picture?.side_data_list?.some((d) => d.side_data_type === "Display Matrix"),
  };
}

/**
 * What `scopes` reads the picture through, `grade` alone and `sdr` with an
 * HDR source's tone map (`toSdr`) first: with a grade, square pixels before
 * it, in render's order, so finishing sized for the picture's width (grain,
 * bloom, halation) is measured at the size render gives it (#574).
 */
export function scopeFilters(toSdr?: string, grade?: string): { grade?: string; sdr?: string } {
  const squared = grade && `${SQUARE},${grade}`;
  return { grade: squared, sdr: [toSdr, squared].filter(Boolean).join(",") || undefined };
}

/**
 * Whether `times` (a picture's frames, in seconds) are one to each place of
 * a steady `rate`, none missing and none more than a millisecond off it, as
 * timestamps in milliseconds put them. ffmpeg's fps filter then keeps the
 * same frames as from a file exactly at that rate, and a clip of it can be
 * cut in pieces (#622). A frame missing where a piece starts moves every
 * frame after it. A phone's frames a tick of 1/600 s either side of their
 * places aren't on it: the frame on screen at a time can be the one before
 * the place's (#851).
 */
export function onRate(times: number[], rate: number, off = 1e-3): boolean {
  const sorted = times.toSorted((a, b) => a - b);
  const first = sorted[0] ?? 0;
  return sorted.length > 1 && sorted.every((t, i) => Math.abs(t - first - i / rate) < off);
}

/**
 * Whether the frames up to `t`, and the one after it, are on the places of the rate the file says,
 * with none missing: then render opens a clip at the first frame from its start on, and a still
 * does too. Anywhere else, a gap in a screen recording above all, it's the frame on screen then
 * (#1169). With none after it in `times`, that's the last frame there is, or a long gap.
 */
export function steady(
  times: number[],
  t: number,
  picture?: { r_frame_rate?: string; avg_frame_rate?: string },
): boolean {
  const [said = 0, mean = 0] = [picture?.r_frame_rate, picture?.avg_frame_rate].map((r) => {
    const [n = 0, d = 0] = (r ?? "").split("/").map(Number);
    return n && d ? n / d : 0;
  });
  const before = times.filter((x) => x <= t + ON_TIME);
  const next = Math.min(...times.filter((x) => x > t + ON_TIME));
  return (
    said > 0 &&
    Math.abs(mean / said - 1) < 0.01 &&
    before.length > 0 &&
    // From partway in, the first one's time is rounded to a millisecond too.
    onRate([...before, next], said, 1.1e-3)
  );
}

/**
 * Whether every frame of `path`'s picture is on `rate` (0 when it can't be), and if not, the rate
 * it runs at. Kept under cache/grids by the file's size and time: a long phone video takes a
 * second or two to read.
 */
async function timing(path: string, rate: number): Promise<{ grid?: number; running?: number }> {
  const { size, mtimeMs: at } = statSync(path);
  // A cached file is named by what it was made from, and `hit` sets its time.
  const mtimeMs = isCached(path) ? 0 : at;
  const key = createHash("sha256").update(JSON.stringify([4, path, size, mtimeMs, rate]));
  const file = join(mockingbirdHome(), "cache", "grids", key.digest("hex").slice(0, 32));
  const said = (kept: string) =>
    kept === "grid" ? { grid: rate } : { running: Number(kept) || undefined };
  try {
    const kept = readFileSync(file, "utf8");
    hit(file); // used, so a trim takes others first
    return said(kept);
  } catch {
    // Not read yet.
  }
  const proc = spawn(
    [
      ...["ffprobe", "-v", "error", "-select_streams", "v:0"],
      ...["-show_entries", "packet=pts_time", "-of", "csv=p=0", path],
    ],
    { stderr: "ignore" },
  );
  const out = await new Response(proc.stdout).text();
  if ((await proc.exited) !== 0) return {};
  // An MPEG-TS's lines end in a comma, for what else its packets have.
  const times = onOneClock(out.split("\n").map(Number.parseFloat).filter(Number.isFinite));
  const kept = rate && onRate(times, rate) ? "grid" : (runningAt(times) ?? 0).toFixed(3);
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, kept);
  } catch {
    // Read again next time.
  }
  return said(kept);
}

/** `times`, in the order they're stored, of a recording whose clock can start again (#900): one after the other. */
function onOneClock(times: number[]): number[] {
  let [ahead, last] = [0, Number.NEGATIVE_INFINITY];
  return times.map((t) => {
    // Frames stored ahead of the ones they're shown after are a few back, not a second.
    if (t + ahead < last - 1) ahead = last - t;
    last = Math.max(last, t + ahead);
    return t + ahead;
  });
}

/**
 * When the first frame of a picture on `grid` shows in a clip from `t`, before
 * the picture starts: its own time, less the part of a frame every clip on a
 * grid is early by. Undefined if it starts less than a frame after `t`. The
 * clip holds that frame until then, or the picture would start early (#879).
 */
export function firstAfter({ rate, start }: Grid, t: number): number | undefined {
  const frames = Math.floor((start - t) * rate + 1e-6);
  return frames > 0 ? t + frames / rate : undefined;
}

/** A frame that starts this little after a time is on screen at it: its timestamp was rounded. */
export const ON_TIME = 1e-4;

/**
 * When the frame on screen at `t` (seconds as `-ss` counts them) starts, in
 * `path`'s picture: the last frame at or before `t`, or the first if `t` is
 * before it. For a source without a grid, whose frames are off the places of
 * one rate: a phone's, a few milliseconds either side, or a screen
 * recorder's, with gaps. `-ss t` starts at the first frame at or after `t`,
 * so render opens the clip at this frame instead and times every frame from
 * it (#846, #851). Undefined if there's no frame at all. Reads only the packets
 * near `t`, from further back each time until one is before it, and the file's
 * first few when its picture starts later still (#879).
 * `zero` is the file's start time, as probe gives it, and `only` what ffprobe may read, if not all.
 */
export async function heldFrom(
  path: string,
  t: number,
  zero: number,
  only: string[] = [],
): Promise<number | undefined> {
  for (let back = 1, first = false; ; back *= 4) {
    const from = Math.max(0, t - back);
    // ffprobe stops at the first packet past the end in decode order, before
    // the B-frames shown ahead of it, so it reads half a second further.
    const proc = spawn(
      [
        ...["ffprobe", "-v", "error", ...only, "-select_streams", "v:0"],
        ...[
          "-show_entries",
          "packet=pts_time",
          "-read_intervals",
          first ? "%+#16" : `${zero + from}%${zero + t + 0.5}`,
        ],
        ...["-of", "json", path],
      ],
      { stderr: "ignore" },
    );
    const out = await new Response(proc.stdout).text();
    const { packets = [] } = (await proc.exited) === 0 ? JSON.parse(out) : {};
    const times: number[] = packets
      .map((p: { pts_time?: string }) => Number(p.pts_time) - zero)
      .filter(Number.isFinite);
    const before = times.filter((s) => s <= t + ON_TIME);
    if (before.length) return Math.max(...before);
    if (times.length && !from) return Math.min(...times);
    if (first) return;
    first = !from;
  }
}

/**
 * The frame a clip of `path` from `t` opens at when it isn't the first at or after `t`: the one on
 * screen there off a grid, the picture's first if it starts later (#879), or its last if the
 * sound runs on past it (#948).
 */
export async function heldAt(
  path: string,
  t: number,
  { grid, zero, seconds, pictureEnd }: Awaited<ReturnType<typeof probe>>,
): Promise<number | undefined> {
  if (!grid) return heldFrom(path, t, zero);
  const frame = 1 / grid.rate;
  if (pictureEnd > seconds - frame || t < pictureEnd - 2 * frame) return firstAfter(grid, t);
  const last = await heldFrom(path, seconds, zero);
  return last !== undefined && last < t - ON_TIME ? last : undefined;
}

/**
 * `work`, which reads `path`'s sound; if it fails on a file with none, that is
 * what's said, not ffmpeg's words (#936). A file with sound costs nothing more.
 */
export async function sounded<T>(path: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    const found = await probe(path).catch(() => undefined);
    if (found?.audio === false) {
      throw new Error(`${path} has no sound; use frames or screen_changes`);
    }
    throw error;
  }
}
