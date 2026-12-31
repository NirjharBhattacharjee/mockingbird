import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { spawn } from "@mockingbird/motion/children";
import type { SourceTags } from "@mockingbird/wire";
import { onScreen } from "../inspect/frames.ts";
import { toSdrFor, transferOf } from "../inspect/hdr.ts";
import { EARLY, nearestOf, rateOf, steady } from "../inspect/held.ts";
import { is601, to709, toJpeg } from "../inspect/matrix.ts";
import { isHeif } from "../inspect/photo.ts";
import { heldFrom, SQUARE } from "../inspect/probe.ts";
import { isStream, seekable } from "../inspect/stream.ts";
import { fewThreads } from "../inspect/threads.ts";
import { trimSoon } from "../install/cache.ts";
import { turns } from "./in-turn.ts";
import { clearly, FORMATS, greyed, PICTURE } from "./see-through.ts";

/**
 * One frame of a source file as a JPEG, for the page's timeline and its
 * before-and-after pictures. Kept on disk by what the frame depends on, so a
 * page opened again draws them without ffmpeg.
 */

/** A page asks for many stills at once; this many ffmpegs run together and the rest wait. */
const AT_ONCE = 3;
const turn = turns(AT_ONCE);

/** The most the stills folder holds, in bytes (#426). */
export const LIMIT = 100 * 1024 * 1024;

/**
 * The most the frames folder holds. A frame is 0.2 to 1 MB against a JPEG's
 * few KB, so they keep their own folder and cap: a graded moment never pushes
 * the thumbnails out (#579).
 */
const FRAMES_LIMIT = 40 * 1024 * 1024;

/**
 * In every still's key, so a still made before stills were `SQUARE`d (anamorphic footage, #570)
 * or brought to SDR by `sdr` is made again.
 */
const SHAPE = "square-pixels,hdr-to-sdr";
/** In a graded one's key: a frame kept before #574 may be narrower than `fw`, before #1080 its BT.601 read as BT.709. */
const GRADED = "fw,601";

/** Read with the same whitelists as ffmpeg below, so a playlist sends ffprobe nowhere. */
const ONLY = ["-protocol_whitelist", "file", "-format_whitelist", FORMATS];

/**
 * What a still of `real` at `t` needs known, in one read, and only when it's made, not when it's
 * found. `seek` and the filters `first`, ahead of everything else, give the frame render shows
 * then, and bring an HDR source (HLG, PQ) to SDR the way render does, so its still isn't flat and
 * grey (#558). `old`: whether one that isn't HDR is BT.601.
 */
async function known(
  real: string,
  t: number,
  start = 0,
  far = 1.2,
): Promise<{ first: string; old?: boolean; seek: string[] }> {
  if (!Bun.which("ffprobe")) return { first: "", seek: seek(t) };
  // ffprobe counts from 0, whatever time the file starts at, and `-ss` from its start.
  const near = t > 0 ? ["-read_intervals", `${start + Math.max(0, t - 1)}%${start + t + far}`] : [];
  const proc = Bun.spawn(
    [
      ...["ffprobe", "-v", "error", ...ONLY, "-select_streams", "v:0", ...near, "-show_entries"],
      `stream=color_space,color_transfer,color_primaries,r_frame_rate,avg_frame_rate:format=start_time${t > 0 ? ":packet=pts_time" : ""}`,
      ...["-of", "json", real],
    ],
    { stdin: "ignore", stderr: "ignore", timeout: 10_000 },
  );
  const out = await new Response(proc.stdout).text();
  if ((await proc.exited) !== 0) return { first: "", seek: seek(t) };
  const { streams: [picture] = [], format, packets = [] } = JSON.parse(out);
  const hdr = toSdrFor(transferOf(picture?.color_transfer, picture?.color_primaries));
  // A picture with no tag, as a GIF or a BMP, is RGB: a BT.709 label would only turn its JPEG BT.709.
  const as = hdr ?? (PICTURE.test(real) ? undefined : to709(picture?.color_space ?? "", false));
  const zero = Number(format?.start_time) || 0;
  // Few files start anywhere else or are this slow, their next frame further on (#1229): read twice.
  const next = Math.max(far, 12 / (rateOf(picture?.r_frame_rate) || 12));
  if (t > 0 && (Math.abs(zero - start) > 0.1 || next > far)) return known(real, t, zero, next);
  const times = (packets as { pts_time?: string }[]).map((p) => Number(p.pts_time) - zero);
  const shown = times.filter(Number.isFinite);
  const even = t > 0 && steady(shown, t, picture);
  const held = t > 0 && !even ? await heldFrom(real, t, zero, ONLY) : undefined;
  const on = held === undefined ? undefined : onScreen(t, held);
  return {
    seek: on?.seek ?? seek(even ? nearestOf(shown, t, picture?.r_frame_rate) - EARLY : t),
    first: [on?.filters, as].flatMap((f) => (f ? [`${f},`] : [])).join(""),
    ...(!hdr && { old: is601(picture?.color_space) }),
  };
}

/**
 * ffmpeg's seek to `t`. None at the start: a seek to 0 finds nothing in a photo
 * (a JPEG of more than a few KB), which has one frame and no times (#925).
 */
const seek = (t: number) => (t > 0 ? ["-ss", String(t)] : []);

/** Stills being made now, so two requests for one frame run ffmpeg once. */
const making = new Map<string, Promise<string | undefined>>();

/**
 * Runs ffmpeg with `args` to make `file` under `folder`, once for each
 * `key` at a time and in its turn. Undefined when ffmpeg isn't installed or
 * made nothing.
 */
function make(
  key: string,
  folder: string,
  max: number,
  file: string,
  args: (part: string) => string[],
) {
  if (existsSync(file)) return Promise.resolve(file);
  const known = making.get(key);
  if (known !== undefined) return known;
  const made = turn(async () => {
    if (!Bun.which("ffmpeg")) return;
    mkdirSync(folder, { recursive: true });
    // Written beside and moved in whole, so a reader never gets half a picture.
    const part = file.replace(/(\.\w+)$/, `.${process.pid}.part$1`);
    const proc = spawn(
      [
        ...["ffmpeg", "-nostdin", "-loglevel", "error", "-y"],
        // A playlist or a list of files would send ffmpeg to whatever it names, on Windows
        // a network share too. Only formats that hold their own picture are read, and only
        // from files.
        ...ONLY,
        ...fewThreads(AT_ONCE),
        ...args(part),
      ],
      { stdin: "ignore", stdout: "ignore", stderr: "ignore" },
    );
    // A time past the last frame exits cleanly with no picture.
    if ((await proc.exited) !== 0 || !existsSync(part)) {
      rmSync(part, { force: true });
      return;
    }
    renameSync(part, file);
    trimSoon(folder, max);
    return file;
  }).finally(() => making.delete(key));
  making.set(key, made);
  return made;
}

const hash = (what: unknown[]) => createHash("sha256").update(JSON.stringify(what)).digest("hex");

/** In the keys of an MPEG-TS, whose stills were of the next keyframe before #900 and off after a join before #1231, of a photo, whose colours were wrong before #898, and of any but a first frame: of the next frame, before #1152, not the nearest or in a gap the one on screen, or of another in a slow video, before #1229. */
const made = (real: string, t: number) => [
  ...(isStream(real) ? ["copy-4"] : isHeif(real) ? ["copy"] : []),
  ...(t > 0 ? ["nearest-2"] : []),
];

/** A still that's kept already needs nothing known. */
const FOUND: Awaited<ReturnType<typeof known>> = { first: "", seek: [] };

/**
 * What the still `file` of `real` at `t` is read from: an MPEG-TS's copy, made only if the still
 * isn't there (#900), or a photo's PNG (#898). "" with none, so there's no picture. A stream's first
 * frame is the same in both, so a library's thumbnails, all at 0, make no copies of one.
 */
const opened = async (home: string, real: string, t: number, file = "") =>
  existsSync(file) || (!t && !isHeif(real)) ? real : await seekable(real, home).catch(() => "");

/**
 * The frame a graded still is made from (docs/COLOUR.md): `real` at `t`,
 * decoded once, made 16-bit RGB with the YUV matrix and range the grade's
 * filter names, and scaled to half as wide again as the still: a narrower source
 * too, since that's the width `withGrade` sizes the finishing for (#574).
 * It's kept in its own folder, so each new grade of that moment runs only
 * the LUT and the scale, not the seek and the decode.
 */
async function frame(
  home: string,
  real: string,
  size: number,
  mtimeMs: number,
  t: number,
  w: number,
  grade: string,
) {
  const matrix = grade.match(/scale=(in_color_matrix=[^,]+)/)?.[1] ?? "in_color_matrix=bt709";
  const fw = Math.round((w * 1.5) / 2) * 2;
  const clear = await clearly(home, real, size, mtimeMs, turn);
  const by = [...made(real, t), ...greyed(clear)];
  const key = hash([real, size, mtimeMs, t, fw, matrix, SHAPE, GRADED, ...by]);
  const folder = join(home, "cache", "frames");
  const file = join(folder, `${key}.mkv`);
  const read = await opened(home, real, t, file);
  const { first, old, seek } = existsSync(file) ? FOUND : await known(read, t);
  // A BT.601 file is read as that, as render does (#1080): log keeps its curve's own matrix.
  const as = old && matrix === "in_color_matrix=bt709" ? "in_color_matrix=bt601" : matrix;
  return make(key, folder, FRAMES_LIMIT, file, (part) => [
    ...[...seek, ...(clear?.open ?? []), "-i", read, "-frames:v", "1"],
    ...["-vf", `${clear?.grey ?? ""}${first}${SQUARE},scale=${as},format=gbrp16le,scale=${fw}:-2`],
    ...["-c:v", "ffv1", part],
  ]);
}

/**
 * When the last frame of `real`'s picture starts, in seconds, or undefined
 * when ffprobe can't say. Read from the end: a seek past it lands on the last
 * keyframe, and the packets from there are few.
 */
async function lastFrame(real: string): Promise<number | undefined> {
  if (!Bun.which("ffprobe")) return;
  const proc = Bun.spawn(
    [
      ...["ffprobe", "-v", "error", ...ONLY],
      ...["-select_streams", "v:0", "-read_intervals", "99999999%"],
      ...["-show_entries", "packet=pts_time", "-of", "csv=p=0", real],
    ],
    { stdin: "ignore", stderr: "ignore", timeout: 10_000 },
  );
  const out = await new Response(proc.stdout).text();
  if ((await proc.exited) !== 0) return;
  const times = out.split("\n").map(Number.parseFloat).filter(Number.isFinite);
  return times.length ? Math.max(...times) : undefined;
}

/**
 * The still of `real` (a file's real path) at `t` seconds, `w` pixels wide,
 * through the filter `grade` if given, under `<home>/cache/stills/`. A time
 * past the last frame, as a trimmed end of footage with few frames a second
 * is (#568), gets the last frame, kept under t's key (#608). Undefined when ffmpeg isn't installed or
 * can't read it: the page then shows no picture. `by` is `grade` as the still's key has it, for
 * a filter that names a file by chance (`withGrade`).
 */
export async function still(
  home: string,
  real: string,
  t: number,
  w: number,
  grade?: string,
  by = grade,
): Promise<string | undefined> {
  const made = await stillAt(home, real, t, w, grade, by);
  if (made || !Bun.which("ffmpeg")) return made;
  const end = await lastFrame(await opened(home, real, t));
  const last =
    end !== undefined && end < t ? await stillAt(home, real, end, w, grade, by) : undefined;
  if (!last) return;
  // Kept under t's own key too, so the next ask for t finds it and runs neither ffmpeg nor ffprobe.
  const { file } = await place(home, real, t, w, by);
  const part = `${file}.${process.pid}.part`;
  copyFileSync(last, part);
  renameSync(part, file);
  return file;
}

/**
 * The still or the wave `make` makes of the file `find` gives. A file can go between the two (#1375), so with
 * none it's looked for again, which refuses it as it does one that was gone from the start.
 */
export async function stillFrom(
  find: () => string,
  make: (real: string) => Promise<string | undefined>,
): Promise<string | undefined> {
  const jpg = await make(find()).catch((error) => {
    find();
    throw error;
  });
  if (!jpg) find();
  return jpg;
}

/** Where the still of `real` at `t` is kept: its key is everything the picture depends on. */
async function place(home: string, real: string, t: number, w: number, grade?: string) {
  const { size, mtimeMs } = statSync(real);
  const clear = await clearly(home, real, size, mtimeMs, turn);
  const exact = grade || !PICTURE.test(real) ? ["exact-601"] : [];
  const by = [...made(real, t), ...greyed(clear), ...exact];
  const key = hash([real, size, mtimeMs, t, w, grade, SHAPE, grade && GRADED, ...by]);
  const folder = join(home, "cache", "stills");
  return { size, mtimeMs, clear, key, folder, file: join(folder, `${key}.jpg`) };
}

async function stillAt(
  home: string,
  real: string,
  t: number,
  w: number,
  grade?: string,
  by?: string,
): Promise<string | undefined> {
  const { size, mtimeMs, clear, key, folder, file } = await place(home, real, t, w, by);
  if (!grade) {
    const read = await opened(home, real, t, file);
    const to = PICTURE.test(real) ? `scale=${w}:-2` : toJpeg(w);
    const { first, seek } = existsSync(file) ? FOUND : await known(read, t);
    return make(key, folder, LIMIT, file, (part) => [
      ...[...seek, ...(clear?.open ?? []), "-i", read, "-frames:v", "1"],
      ...["-vf", `${clear?.grey ?? ""}${first}${SQUARE},${to}`, "-q:v", "4", part],
    ]);
  }
  if (existsSync(file)) return file;
  const from = await frame(home, real, size, mtimeMs, t, w, grade);
  if (!from) return;
  // Graded as render grades, then made a JPEG's BT.601 full range. The frame is RGB
  // already, so the filter's own YUV matrix leaves it as it is.
  return make(key, folder, LIMIT, file, (part) => [
    ...["-i", from, "-frames:v", "1", "-vf", `${grade},${toJpeg(w)}`, "-q:v", "2", part],
  ]);
}

/**
 * A video's range tag ("pc" for full, "tv" for video range or none) and YUV
 * matrix tag as ffprobe names it ("" for none), and whether an MP4 or MOV
 * states them in its `colr` box, which only ffprobe's trace log names. The
 * colour tab's live view needs all three (#639, docs/COLOUR.md §11). Read
 * with a still's readers and the `file` protocol only.
 */
export async function colourTags(real: string): Promise<SourceTags> {
  const proc = Bun.spawn(
    [
      ...["ffprobe", "-v", "trace", "-protocol_whitelist", "file", "-format_whitelist", FORMATS],
      ...["-probesize", "32", "-analyzeduration", "0", "-select_streams", "v:0"],
      ...["-show_entries", "stream=color_range,color_space", "-of", "json", real],
    ],
    // The PATH as it is now, as `Bun.which` reads it, so an ffprobe installed later is found.
    { stdin: "ignore", stderr: "pipe", timeout: 10_000, env: process.env },
  );
  const [out, boxed] = await Promise.all([new Response(proc.stdout).text(), boxedIn(proc.stderr)]);
  if ((await proc.exited) !== 0) throw new Error("ffprobe couldn't read the file's tags");
  const s: { color_range?: string; color_space?: string } = JSON.parse(out).streams?.[0] ?? {};
  return {
    range: s.color_range === "pc" ? "pc" : "tv",
    matrix: s.color_space && s.color_space !== "unknown" ? s.color_space : "",
    boxed,
  };
}

/**
 * Whether ffprobe's trace log has an `nclx` colour box (it writes range and
 * matrix). A QuickTime `nclc` box has no range, so it doesn't count. The log
 * has a line per sample (100 MB for a long file), so it's read line by line
 * and kept for nothing: the box sits in `stsd`, before the first `stts`, and
 * the rest is only drained so ffprobe never blocks on a full pipe.
 */
export async function boxedIn(log: ReadableStream<Uint8Array>): Promise<boolean> {
  const lines = log.pipeThrough(new TextDecoderStream());
  let boxed = false;
  let done = false;
  let tail = "";
  for await (const chunk of lines) {
    if (done) continue;
    const parts = (tail + chunk).split("\n");
    tail = parts.pop() ?? "";
    for (const line of parts) {
      if (line.includes("type:'stts'")) done = true;
      else if (!done && /\bnclx:/.test(line)) boxed = true;
    }
  }
  return boxed;
}
