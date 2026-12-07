import { createHash } from "node:crypto";
import { existsSync, mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * One frame of a source file as a JPEG, for the page's timeline and its
 * before-and-after pictures. Kept on disk by what the frame depends on, so a
 * page opened again draws them without ffmpeg.
 */

/** A page asks for many stills at once; this many ffmpegs run together and the rest wait. */
const AT_ONCE = 3;
let running = 0;
const waiting: (() => void)[] = [];

async function turn<T>(work: () => Promise<T>): Promise<T> {
  if (running >= AT_ONCE) await new Promise<void>((r) => waiting.push(r));
  running++;
  try {
    return await work();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

/** Stills being made now, so two requests for one frame run ffmpeg once. */
const making = new Map<string, Promise<string | undefined>>();

/**
 * The still of `real` (a file's real path) at `t` seconds, `w` pixels wide,
 * under `<home>/cache/stills/`. Undefined when ffmpeg isn't installed or
 * can't read it: the page then shows no picture.
 */
export function still(
  home: string,
  real: string,
  t: number,
  w: number,
): Promise<string | undefined> {
  const { size, mtimeMs } = statSync(real);
  const key = createHash("sha256")
    .update(JSON.stringify([real, size, mtimeMs, t, w]))
    .digest("hex");
  const folder = join(home, "cache", "stills");
  const file = join(folder, `${key}.jpg`);
  if (existsSync(file)) return Promise.resolve(file);
  const known = making.get(key);
  if (known) return known;
  const made = turn(async () => {
    if (!Bun.which("ffmpeg")) return;
    mkdirSync(folder, { recursive: true });
    // Written beside and moved in whole, so a reader never gets half a picture.
    const part = `${file}.${process.pid}.part.jpg`;
    const proc = Bun.spawn(
      [
        ...["ffmpeg", "-nostdin", "-loglevel", "error", "-y"],
        // Files only: a playlist in the thread's folder can't send ffmpeg to the network.
        ...["-protocol_whitelist", "file", "-ss", String(t), "-i", real],
        ...["-frames:v", "1", "-vf", `scale=${w}:-2`, "-q:v", "4", part],
      ],
      { stdin: "ignore", stdout: "ignore", stderr: "ignore" },
    );
    // A time past the last frame exits cleanly with no picture.
    if ((await proc.exited) !== 0 || !existsSync(part)) {
      rmSync(part, { force: true });
      return;
    }
    renameSync(part, file);
    return file;
  }).finally(() => making.delete(key));
  making.set(key, made);
  return made;
}
