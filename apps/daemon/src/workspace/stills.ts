import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * One frame of a source file as a JPEG, for the page's timeline and its
 * before-and-after pictures. Kept on disk by what the frame depends on, so a
 * page opened again draws them without ffmpeg.
 */

/** Runs `work` with at most `n` running together; the rest wait their turn. */
export function turns(n: number) {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async <T>(work: () => Promise<T>): Promise<T> => {
    if (running >= n) await new Promise<void>((r) => waiting.push(r));
    running++;
    try {
      return await work();
    } finally {
      running--;
      waiting.shift()?.();
    }
  };
}

/** A page asks for many stills at once; this many ffmpegs run together and the rest wait. */
const turn = turns(3);

/** The ffmpeg readers a still may use: video and picture files, never hls, concat, dash or the like. */
const FORMATS =
  "mov,matroska,avi,mpegts,mpeg,flv,asf,mxf,image2,png_pipe,jpeg_pipe,webp_pipe,bmp_pipe,tiff_pipe,gif,apng";

/** The most the stills folder holds, in bytes (#426). */
const LIMIT = 100 * 1024 * 1024;

/**
 * The most the frames folder holds. A frame is 0.2 to 1 MB against a JPEG's
 * few KB, so they keep their own folder and cap: a graded moment never pushes
 * the thumbnails out (#579).
 */
const FRAMES_LIMIT = 40 * 1024 * 1024;

/** A half-written still older than this is left over from a crash. */
const STALE_PART = 60 * 60 * 1000;

/** The folder is scanned at most this often, however many stills are made. */
const TRIM_EVERY = 30_000;

/**
 * Removes the oldest stills in `folder` until the rest fit in `max` bytes,
 * and any half-written one over an hour old.
 * ponytail: oldest made goes first, not least used; a still removed while
 * a page shows it is made again when it's asked for.
 */
export function trim(folder: string, max = LIMIT, now = Date.now()): void {
  const all = readdirSync(folder).flatMap((f) => {
    const part = f.includes(".part.");
    if (!part && !/\.(jpg|mkv)$/.test(f)) return [];
    const s = statSync(join(folder, f), { throwIfNoEntry: false });
    if (!s) return [];
    if (part) {
      // Another process's still on its way is neither counted nor removed.
      try {
        if (now - s.mtimeMs > STALE_PART) rmSync(join(folder, f), { force: true });
      } catch {
        // As below: it goes on a later trim.
      }
      return [];
    }
    return [{ f, at: s.mtimeMs, size: s.size }];
  });
  all.sort((a, b) => b.at - a.at);
  let total = 0;
  for (const s of all) {
    total += s.size;
    if (total <= max) continue;
    try {
      rmSync(join(folder, s.f), { force: true });
    } catch {
      // Open elsewhere, as Windows refuses: it goes on a later trim.
    }
  }
}

/** When each folder was last scanned. */
const trimmed = new Map<string, number>();

/**
 * `trim`, but not again within `TRIM_EVERY` of the last one on `folder`, so a
 * page asking for many stills scans it once. The cap can be passed by what's
 * made in that time.
 */
export function trimSoon(folder: string, max: number, now = Date.now()): void {
  if (now - (trimmed.get(folder) ?? -Infinity) < TRIM_EVERY) return;
  trimmed.set(folder, now);
  trim(folder, max, now);
}

const toJpeg = (w: number) => `scale=${w}:-2:out_color_matrix=bt601:out_range=pc`;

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
  if (known) return known;
  const made = turn(async () => {
    if (!Bun.which("ffmpeg")) return;
    mkdirSync(folder, { recursive: true });
    // Written beside and moved in whole, so a reader never gets half a picture.
    const part = file.replace(/(\.\w+)$/, `.${process.pid}.part$1`);
    const proc = Bun.spawn(
      [
        ...["ffmpeg", "-nostdin", "-loglevel", "error", "-y"],
        // A playlist or a list of files would send ffmpeg to whatever it names, on Windows
        // a network share too. Only formats that hold their own picture are read, and only
        // from files.
        ...["-protocol_whitelist", "file", "-format_whitelist", FORMATS],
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

/**
 * The frame a graded still is made from (docs/COLOUR.md): `real` at `t`,
 * decoded once, made 16-bit RGB with the YUV matrix the grade's filter
 * names, and scaled to half as wide again as the still, or the source's
 * width if that's less. It's kept in its own folder, so each new grade of
 * that moment runs only the LUT and the scale, not the seek and the decode.
 */
function frame(
  home: string,
  real: string,
  size: number,
  mtimeMs: number,
  t: number,
  w: number,
  grade: string,
) {
  const matrix = grade.match(/in_color_matrix=(\w+)/)?.[1] ?? "bt709";
  const fw = Math.round((w * 1.5) / 2) * 2;
  const key = hash([real, size, mtimeMs, t, fw, matrix]);
  const folder = join(home, "cache", "frames");
  return make(key, folder, FRAMES_LIMIT, join(folder, `${key}.mkv`), (part) => [
    ...["-ss", String(t), "-i", real, "-frames:v", "1"],
    ...["-vf", `scale=in_color_matrix=${matrix},format=gbrp16le,scale='min(iw,${fw})':-2`],
    ...["-c:v", "ffv1", part],
  ]);
}

/**
 * The still of `real` (a file's real path) at `t` seconds, `w` pixels wide,
 * through the filter `grade` if given, under `<home>/cache/stills/`.
 * Undefined when ffmpeg isn't installed or can't read it: the page then
 * shows no picture.
 */
export async function still(
  home: string,
  real: string,
  t: number,
  w: number,
  grade?: string,
): Promise<string | undefined> {
  const { size, mtimeMs } = statSync(real);
  const key = hash([real, size, mtimeMs, t, w, grade]);
  const folder = join(home, "cache", "stills");
  const file = join(folder, `${key}.jpg`);
  if (!grade) {
    return make(key, folder, LIMIT, file, (part) => [
      ...["-ss", String(t), "-i", real],
      ...["-frames:v", "1", "-vf", `scale=${w}:-2`, "-q:v", "4", part],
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
