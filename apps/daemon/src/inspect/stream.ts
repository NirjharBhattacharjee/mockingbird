import { createHash, randomUUID } from "node:crypto";
import fs, {
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import { callSignal, removeFile, spawn } from "@mockingbird/motion/children";
import { CAPS, GRACE, hit, hold, trim, trimSoon } from "../install/cache.ts";
import { mockingbirdHome } from "../runtime.ts";
import { clockOf } from "./clock.ts";
import { from, partsOf, probe, READ } from "./parts.ts";
import { head, isPhoto, toPng, Unread } from "./photo.ts";

/**
 * MPEG-TS footage (a camcorder's .mts and .m2ts, a stream recording's .ts), read through a copy
 * (#900). The container has no index, so `ffmpeg -ss` starts at the next keyframe after the time
 * it's given: a clip opened up to a group of pictures late, over sound that was on time, and one
 * near the end had no picture. The same packets in a .mov open on the right frame, and a recording
 * whose clock starts again has one clock there.
 */

/** Whether `path` is an MPEG-TS, by its packets: each starts with 0x47, every 188 bytes, or 192 on a camcorder's card. */
export function isStream(path: string): boolean {
  const start = head(path, 4096);
  // A recording can start in the middle of a packet.
  return [188, 192].some((size) => {
    for (let at = 0; at < size && at + 8 * size < start.length; at++) {
      if ([0, 1, 2, 3, 4, 5, 6, 7, 8].every((n) => start[at + n * size] === 0x47)) return true;
    }
    return false;
  });
}

/** The sound a .mov holds as it is. Others are decoded: a Blu-ray's PCM was copied without a word, and couldn't be read. */
const SOUND = new Set(["aac", "ac3", "eac3", "mp2", "mp3"]);
/** The pictures it does. Others (VC-1) go in a Matroska file, whose times are rounded to a millisecond. */
const PICTURE = new Set(["h264", "hevc", "mpeg2video", "mpeg1video", "mpeg4"]);

/** What puts `path` on one clock, with the gaps the recording has and no others (#1231). */
const oneClockIn = async (path: string) => [
  "-dts_delta_threshold",
  String((await clockOf(path)).limit),
];

/**
 * A subtitle with nothing to say, at 0. A recording that starts between keyframes loses the packets
 * before its first, which show nothing, and its zero would move with them: words are heard in the
 * file itself, and would be off (#900).
 */
const ZERO = `data:text/plain;base64,${btoa("1\n00:00:00,000 --> 00:00:00,001\n.\n")}`;

/** The disk has no room for a copy. */
export class NoRoom extends Error {}

/** Room left on the disk for everything else, in bytes. */
const SPARE = 1024 ** 3;

/** Files ffmpeg couldn't copy or convert, by their copy's name, and when: the next few stills don't each try again. */
const refused = new Map<string, { at: number; error: Error }>();
const TRY_AGAIN = 60_000;

/**
 * The file to read `path`'s picture from: itself, a photo's PNG (`asPng`), or an MPEG-TS's copy
 * under cache/streams, made the first time (6 to 11 s for 4 GB on an M3's disk) and again when the
 * file changes. Copies are made one at a time, by all the engines on this computer together, so
 * each sees the room the last one left and two that want the same one make it once.
 */
export async function seekable(path: string, home = mockingbirdHome()): Promise<string> {
  return isStream(path) ? kept(path, home, "streams") : asPng(path, home);
}

/** `path`, or a photo's PNG under cache/photos (#898): a HEIC's, an AVIF's or a one-frame GIF's. */
export async function asPng(path: string, home = mockingbirdHome()): Promise<string> {
  return (await isPhoto(path)) ? kept(path, home, "photos") : path;
}

/** The copy of `path` in the cache's `kind` folder, made if it isn't there. */
async function kept(path: string, home: string, kind: "streams" | "photos"): Promise<string> {
  const real = realpathSync.native(path);
  const { size, mtimeMs } = statSync(real);
  // The number is the copies' version: a change to how they're made has to raise it.
  const version = kind === "streams" ? 5 : 3;
  const key = createHash("sha256").update(JSON.stringify([version, real, size, mtimeMs]));
  const folder = join(home, "cache", kind);
  const ext = kind === "streams" ? "copy" : "png";
  const file = join(folder, `${key.digest("hex").slice(0, 32)}.${ext}`);
  if (hit(file)) return file;
  await alone(folder, async () => {
    if (hit(file)) return;
    const had = refused.get(file);
    if (had && Date.now() - had.at < TRY_AGAIN) throw had.error;
    const same = () => {
      const now = statSync(real, { throwIfNoEntry: false });
      if (!now) throw new Error(`${path} was moved or deleted while it was being read.`);
      if (now.size !== size || now.mtimeMs !== mtimeMs) {
        throw new Error(`${path} changed while it was being read. Try again when it's finished.`);
      }
    };
    try {
      await (kind === "streams" ? copy(path, file, size, same) : toPng(path, file, same));
    } catch (error) {
      if (error instanceof Unread) refused.set(file, { at: Date.now(), error });
      throw error;
    }
  });
  trimSoon(folder, CAPS[kind] as number, Date.now(), GRACE);
  return file;
}

/**
 * The file to read `path`'s sound and its length from: itself, or `seekable`'s copy for an MPEG-TS
 * whose clock starts again, where `-ss` finds the wrong moment and ffprobe's length is one
 * recording's (#1170). One with a single clock is heard at the right times without a copy.
 */
export async function oneClock(path: string): Promise<string> {
  return (await startsAgain(path)) ? seekable(path) : path;
}

/**
 * How long `path`, an MPEG-TS whose clock starts again, plays: as long as `seekable`'s copy of it,
 * read the same way and written nowhere, for a list that needs only that (#1232). 0 if it can't be read.
 */
export async function lengthOnOneClock(path: string): Promise<number> {
  const clock = await oneClockIn(path);
  let seconds = 0;
  for (const input of (await partsOf(path))?.inputs ?? [path]) {
    const one = await lengthOf(clock, input);
    if (!one) return 0;
    seconds += one;
  }
  return seconds;
}

async function lengthOf(clock: string[], input: string): Promise<number> {
  const proc = spawn(
    [
      ...["ffmpeg", "-nostdin", "-v", "error", ...clock],
      ...[...from(input), ...READ, "-i", input],
      ...["-map", "0:v:0?", "-map", "0:a:0?", "-c", "copy", "-f", "null"],
      ...["-progress", "pipe:1", "-"],
    ],
    { stderr: "ignore" },
  );
  const out = await new Response(proc.stdout).text();
  if ((await proc.exited) !== 0) return 0;
  return Number(out.match(/.*out_time_us=(\d+)/s)?.[1] ?? 0) / 1e6;
}

/**
 * Whether `path` is an MPEG-TS that ffmpeg reads at the wrong times, or not all of: two recordings
 * joined, a stream that dropped, or one with a long gap. The whole file is read for it, once.
 */
export const startsAgain = async (path: string) =>
  isStream(path) && ((await clockOf(path)).again || !!(await partsOf(path)));

/** Runs `make` once no other call here or in another engine is making a copy in `folder`. */
async function alone(folder: string, make: () => Promise<void>): Promise<void> {
  const lock = join(folder, "one-at-a-time.part");
  mkdirSync(folder, { recursive: true });
  for (;;) {
    callSignal()?.throwIfAborted();
    try {
      writeFileSync(lock, String(process.pid), { flag: "wx" });
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    if (gone(lock)) rmSync(lock, { force: true });
    else await Bun.sleep(100);
  }
  try {
    using _ = hold([lock]);
    await make();
  } finally {
    rmSync(lock, { force: true });
  }
}

/** Whether the process that holds `lock` has stopped without giving it back. */
// ponytail: a pid used again after a crash is waited for until the lock is GRACE old; two copies at once do no harm.
function gone(lock: string): boolean {
  try {
    if (Date.now() - statSync(lock).mtimeMs > GRACE) return true;
    const pid = Number(readFileSync(lock, "utf8"));
    if (pid) process.kill(pid, 0);
    return false;
  } catch (error) {
    // Given back since, or no such process. EPERM is a process of someone else's.
    return ["ENOENT", "ESRCH"].includes((error as NodeJS.ErrnoException).code ?? "");
  }
}

/**
 * Copies `path`, of `size` bytes, to `file`. `same` throws if it isn't the file it was: before
 * anyone can read the copy. Recordings joined with other track numbers are copied one by one, and
 * the copies joined (#1271).
 */
async function copy(path: string, file: string, size: number, same: () => void): Promise<void> {
  const folder = join(file, "..");
  const free = () => {
    const { bavail, bsize } = fs.statfsSync(folder);
    return bavail * bsize;
  };
  const parts = (await partsOf(path))?.inputs;
  // Joined recordings are all on the disk twice for a moment.
  const need = (parts ? 2 * size : size) + SPARE;
  // The copies nobody has used for an hour go first, whatever the folder's cap.
  if (free() < need) trim(folder, 0, Date.now(), GRACE);
  const room = free();
  if (room < need) {
    const gb = (n: number) => `${(n / 1e9).toFixed(1)} GB`;
    throw new NoRoom(
      `There isn't room on the disk to read ${path}: reading it at the right times takes a copy of it, which needs ${gb(need)} free, and there's ${gb(room)}. Free some space, or convert it to an MP4.`,
    );
  }
  // One per attempt, so what a cancelled or crashed one left is never taken for a whole copy.
  const part = `${file}.${process.pid}-${randomUUID()}.part`;
  const pieces = parts?.map((_, n) => `${part}.${n}.part`) ?? [];
  const list = `${part}.list.part`;
  const run = async (args: string[]) => {
    const proc = spawn(["ffmpeg", "-nostdin", "-y", "-loglevel", "error", ...args], {
      stderr: "pipe",
    });
    const said = (await new Response(proc.stderr).text()).trim();
    if ((await proc.exited) !== 0) {
      callSignal()?.throwIfAborted();
      same();
      const why = said.split("\n").slice(-3).join("\n");
      throw new Unread(
        `ffmpeg couldn't copy ${basename(path)} to read it at the right times. Convert it to an MP4 and use that.\n${why}`,
      );
    }
  };
  try {
    const clock = await oneClockIn(path);
    let mov = true;
    for (const [n, input] of (parts ?? [path]).entries()) {
      const { picture, sound, midway } = await tracks(input);
      mov = !picture || PICTURE.has(picture);
      // Words are heard in the copy of joined recordings, so it needs no zero of its own.
      const zero = midway && !parts;
      await run([
        ...[...from(input), ...clock, ...READ, "-i", input],
        ...(zero ? ["-f", "srt", "-i", ZERO] : []),
        ...["-map", "0:v:0?", "-map", "0:a:0?", "-c", "copy"],
        ...(zero ? ["-map", "1", "-c:s", mov ? "mov_text" : "srt"] : []),
        ...(sound && !SOUND.has(sound) ? ["-c:a", "pcm_s24le"] : []),
        // The filter ffmpeg puts in for AAC anyway. Named here, a broken frame is left out, where
        // it would end the whole copy (#1291).
        ...(sound === "aac" ? ["-bsf:a", "aac_adtstoasc"] : []),
        ...["-f", mov ? "mov" : "matroska", pieces[n] ?? part],
      ]);
    }
    if (parts) {
      const lines = pieces.map((p) => `file '${p.replaceAll("'", "'\\''")}'`);
      writeFileSync(list, lines.join("\n"));
      await run([
        ...["-protocol_whitelist", "file", "-f", "concat", "-safe", "0", "-i", list],
        ...["-map", "0", "-c", "copy", "-f", mov ? "mov" : "matroska", part],
      ]);
    }
    same();
    renameSync(part, file);
  } finally {
    for (const made of [part, list, ...pieces]) await removeFile(made);
  }
}

/** The codecs of `input`'s first picture and first sound, and whether its picture starts between keyframes. */
async function tracks(
  input: string,
): Promise<{ picture?: string; sound?: string; midway?: boolean }> {
  const { streams, packets } = await probe(input, [
    ...["-read_intervals", "%+#200", "-show_entries"],
    "stream=codec_type,codec_name:packet=codec_type,flags",
  ]);
  const first = <T extends { codec_type: string }>(list: T[], type: string) =>
    list.find((s) => s.codec_type === type);
  return {
    picture: first(streams, "video")?.codec_name,
    sound: first(streams, "audio")?.codec_name,
    midway: first(packets, "video")?.flags?.includes("K") === false,
  };
}
