import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, relative, sep } from "node:path";
import type { Cue } from "@mockingbird/captions";

/**
 * What a drawn page read that isn't in its cache key from the start (#974): files in the
 * project's footage/ and assets/, whether it read the cues, and whether it draws the video under it
 * (#978). It's known only once the
 * page is drawn, so it's kept beside the overlays and added to the key from then on.
 */
export type Reads = { files: string[]; cues: boolean; video?: boolean };

const ms = (t: number) => Math.round(t * 1000) / 1000;

/**
 * The cues on screen from `from` to `to`, timed from the page's start, which a trim put
 * `hidden` seconds before `from`.
 */
export const cuesIn = (cues: Cue[], from: number, to: number, hidden: number): Cue[] =>
  cues.flatMap(({ start, end, text }) => {
    const [a, b] = [Math.max(start, from), Math.min(end, to)];
    return ms(b - a) > 0
      ? [{ start: ms(a - from + hidden), end: ms(b - from + hidden), text }]
      : [];
  });

const inside = (folder: string, path: string) => {
  const r = relative(folder, path);
  return r !== ".." && !r.startsWith(`..${sep}`) && !isAbsolute(r);
};

export function readsIn(file: string): Reads {
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { files: [], cues: false };
}

/** `before` and what a draw said it read, of the files only those in `folders`. */
export function readsWith(before: Reads, said: Partial<Reads> | undefined, folders: string[]) {
  const files = (said?.files ?? []).filter((f) => folders.some((folder) => inside(folder, f)));
  return {
    files: [...new Set([...before.files, ...files])].sort(),
    cues: before.cues || !!said?.cues,
    ...((before.video || said?.video) && { video: true }),
  };
}

/** The key of a drawing from `base`, what every page is keyed by, and what this one read; `under` is the key of the video under it. */
export function readKey(base: string, reads: Reads, cues: Cue[], under = ""): string {
  if (!reads.files.length && !reads.cues && !reads.video) return base;
  const stamps = reads.files.map((f) => {
    const s = statSync(f, { throwIfNoEntry: false });
    return [f, s?.size, s?.mtimeMs];
  });
  return createHash("sha256")
    .update(
      JSON.stringify([
        base,
        stamps,
        ...(reads.cues ? [cues] : []),
        ...(reads.video ? [under] : []),
      ]),
    )
    .digest("hex")
    .slice(0, 32);
}
