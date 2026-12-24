import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  realpathSync,
  renameSync,
  rmSync,
  statfsSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import { callSignal, removeFile, spawn } from "@mockingbird/motion/children";
import { CAPS, GRACE, hit, trimSoon } from "../install/cache.ts";
import { mockingbirdHome } from "../runtime.ts";

/**
 * MPEG-TS footage (a camcorder's .mts and .m2ts, a stream recording's .ts), read through a copy
 * (#900). The container has no index, so `ffmpeg -ss` starts at the next keyframe after the time
 * it's given: a clip opened up to a group of pictures late, over sound that was on time, and one
 * near the end had no picture. The same packets in a .mov open on the right frame, and a recording
 * whose clock starts again has one clock there.
 */

/** Whether `path` is an MPEG-TS, by its packets: each starts with 0x47, every 188 bytes, or 192 on a camcorder's card. */
export function isStream(path: string): boolean {
  const start = Buffer.alloc(4096);
  let read = 0;
  try {
    const fd = openSync(path, "r");
    try {
      read = readSync(fd, start, 0, start.length, 0);
    } finally {
      closeSync(fd);
    }
  } catch {
    return false; // not there or not readable: whoever opens it next says so
  }
  // A recording can start in the middle of a packet.
  return [188, 192].some((size) => {
    for (let at = 0; at < size && at + 8 * size < read; at++) {
      if ([0, 1, 2, 3, 4, 5, 6, 7, 8].every((n) => start[at + n * size] === 0x47)) return true;
    }
    return false;
  });
}

/** The sound a .mov holds as it is. Others are decoded: a Blu-ray's PCM was copied without a word, and couldn't be read. */
const SOUND = new Set(["aac", "ac3", "eac3", "mp2", "mp3"]);
/** The pictures it does. */
const PICTURE = new Set(["h264", "hevc", "mpeg2video", "mpeg1video", "mpeg4"]);

/** How far in to look for the tracks: at 60 Mbit a second the first sound can be 10 MB in, past ffmpeg's 5. */
const AHEAD = ["-probesize", "200M", "-analyzeduration", "20M"];

/** Room left on the disk for everything else, in bytes. */
const SPARE = 1024 ** 3;

/** Copies this process is making now, by their file. */
const making = new Map<string, Promise<void>>();

/**
 * The file to read `path`'s picture from: itself, or for an MPEG-TS its copy under
 * cache/streams, made the first time (6 to 11 s for 4 GB on an M3's disk) and again when the file
 * changes. Two calls that ask together, in this process or another, make it once.
 */
export async function seekable(path: string, home = mockingbirdHome()): Promise<string> {
  if (!isStream(path)) return path;
  const real = realpathSync.native(path);
  const { size, mtimeMs } = statSync(real);
  const key = createHash("sha256").update(JSON.stringify([1, real, size, mtimeMs]));
  const folder = join(home, "cache", "streams");
  const file = join(folder, `${key.digest("hex").slice(0, 32)}.mov`);
  while (!hit(file)) {
    callSignal()?.throwIfAborted();
    const other = making.get(file);
    if (other) {
      // One that failed, or was cancelled with its own call, is made again here.
      await other.catch(() => {});
      continue;
    }
    const made = alone(file, () => copy(path, file, size));
    making.set(file, made);
    try {
      await made;
    } finally {
      making.delete(file);
    }
    const now = statSync(real);
    if (now.size !== size || now.mtimeMs !== mtimeMs) {
      await removeFile(file);
      throw new Error(`${path} changed while it was being read. Try again when it's finished.`);
    }
    trimSoon(folder, CAPS.streams as number, Date.now(), GRACE);
  }
  return file;
}

/** Runs `make` for `file` unless another process is making it: then waits until that one has, or has gone. */
async function alone(file: string, make: () => Promise<void>): Promise<void> {
  const lock = `${file}.part`;
  mkdirSync(join(file, ".."), { recursive: true });
  for (;;) {
    try {
      writeFileSync(lock, String(process.pid), { flag: "wx" });
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    if (gone(lock)) rmSync(lock, { force: true });
    else await Bun.sleep(100);
    callSignal()?.throwIfAborted();
  }
  try {
    if (!hit(file)) await make();
  } finally {
    rmSync(lock, { force: true });
  }
}

/** Whether the process that holds `lock` has stopped without giving it back. */
// ponytail: a pid used again within ten minutes of a crash is waited for that long; two copies at once do no harm.
function gone(lock: string): boolean {
  try {
    if (Date.now() - statSync(lock).mtimeMs > 10 * 60_000) return true;
    const pid = Number(readFileSync(lock, "utf8"));
    if (pid) process.kill(pid, 0);
    return false;
  } catch (error) {
    // Given back since, or no such process. EPERM is a process of someone else's.
    return ["ENOENT", "ESRCH"].includes((error as NodeJS.ErrnoException).code ?? "");
  }
}

async function copy(path: string, file: string, size: number): Promise<void> {
  const [picture, sound] = await codecs(path);
  if (picture && !PICTURE.has(picture)) {
    throw new Error(`${path} holds ${picture} video, which can't be cut from there. ${CONVERT}`);
  }
  const { bavail, bsize } = statfsSync(join(file, ".."));
  if (bavail * bsize < size + SPARE) {
    const gb = (n: number) => `${(n / 1e9).toFixed(1)} GB`;
    throw new Error(
      `There isn't room on the disk to read ${path}: cutting it at the right frames takes a copy of it, which needs ${gb(size + SPARE)} free, and there's ${gb(bavail * bsize)}. Free some space, or convert it to an MP4.`,
    );
  }
  // One per attempt, so what a cancelled or crashed one left is never taken for a whole copy.
  const part = `${file.slice(0, -4)}.${process.pid}-${randomUUID()}.part.mov`;
  try {
    const proc = spawn(
      [
        ...["ffmpeg", "-nostdin", "-y", "-loglevel", "error", "-protocol_whitelist", "file"],
        ...[...AHEAD, "-i", path, "-map", "0:v:0?", "-map", "0:a:0?", "-c", "copy"],
        ...(sound && !SOUND.has(sound) ? ["-c:a", "pcm_s24le"] : []),
        part,
      ],
      { stderr: "pipe" },
    );
    const said = (await new Response(proc.stderr).text()).trim();
    if ((await proc.exited) !== 0) {
      callSignal()?.throwIfAborted();
      const why = said.split("\n").slice(-3).join("\n");
      throw new Error(`ffmpeg couldn't copy ${basename(path)} to cut it. ${CONVERT}\n${why}`);
    }
    renameSync(part, file);
  } finally {
    await removeFile(part);
  }
}

const CONVERT = "Convert it to an MP4 and use that.";

/** The codecs of `path`'s first picture and first sound. */
async function codecs(path: string): Promise<[string?, string?]> {
  const proc = spawn(
    [
      ...["ffprobe", "-v", "error", "-protocol_whitelist", "file", ...AHEAD],
      ...["-show_entries", "stream=codec_type,codec_name", "-of", "json", path],
    ],
    { stderr: "ignore" },
  );
  const out = await new Response(proc.stdout).text();
  if ((await proc.exited) !== 0) return [];
  const { streams = [] } = JSON.parse(out) as {
    streams?: { codec_type: string; codec_name?: string }[];
  };
  const first = (type: string) => streams.find((s) => s.codec_type === type)?.codec_name;
  return [first("video"), first("audio")];
}
