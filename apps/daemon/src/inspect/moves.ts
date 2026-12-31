import { closeSync, openSync, readSync } from "node:fs";
import { head, isHeif } from "./photo.ts";

/**
 * Whether a file that's named as a still picture moves, by what's in it (#1383): an animated PNG
 * or WebP, a GIF, or a video under a picture's name. A one-frame GIF is made a PNG before this.
 */
export function moves(path: string): boolean {
  const start = head(path, 12).toString("latin1");
  if (start.startsWith("\x89PNG")) return frames(path, 8, pngFrames) > 1;
  if (isWebp(path)) return frames(path, 12, webpFrames) > 1;
  if (start.startsWith("GIF8") || start.startsWith("\x1a\x45\xdf\xa3")) return true;
  return start.slice(4, 8) === "ftyp" && !isHeif(path);
}

export function isWebp(path: string): boolean {
  const start = head(path, 12).toString("latin1");
  return start.startsWith("RIFF") && start.endsWith("WEBP");
}

/** A chunk's type, how long it is in all, and how many pictures it says there are so far. */
type Chunk = (head: Buffer, seen: number) => { size: number; frames: number; done?: boolean };

/** An animated PNG says how many in `acTL`, which comes before its picture. */
const pngFrames: Chunk = (b) => {
  const type = b.toString("latin1", 4, 8);
  const said = type === "acTL" ? b.readUInt32BE(8) : 0;
  return { size: 12 + b.readUInt32BE(0), frames: said, done: type === "acTL" || type === "IDAT" };
};

/** An animated WebP has an `ANMF` for each. */
const webpFrames: Chunk = (b, seen) => {
  const size = b.readUInt32LE(4);
  const frames = seen + (b.toString("latin1", 0, 4) === "ANMF" ? 1 : 0);
  return { size: 8 + size + (size % 2), frames, done: frames > 1 };
};

/** How many pictures `path`'s chunks, from byte `at`, say it has: a profile can put them far in. */
function frames(path: string, at: number, chunk: Chunk): number {
  const fd = openSync(path, "r");
  try {
    const b = Buffer.alloc(12);
    let seen = 0;
    while (readSync(fd, b, 0, 12, at) === 12) {
      const next = chunk(b, seen);
      seen = next.frames;
      if (next.done) break;
      at += next.size;
    }
    return seen;
  } finally {
    closeSync(fd);
  }
}
