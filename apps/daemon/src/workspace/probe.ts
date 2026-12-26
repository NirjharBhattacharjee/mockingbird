import { realpathSync, statSync } from "node:fs";
import type { SourceTags } from "@mockingbird/wire";
import { lengthOnOneClock, startsAgain } from "../inspect/stream.ts";
import { turns } from "./in-turn.ts";
import { colourTags } from "./stills.ts";

/** What ffprobe makes of a library file, each file read once (#458, #580). */

/** Whether ffprobe found a picture or a sound in a file, and how long it plays. */
export type Probed = { streams: boolean; seconds: number } | undefined;

/** Undefined when ffprobe can't read it, or isn't there. */
async function probe(path: string): Promise<Probed> {
  const proc = Bun.spawn(
    ["ffprobe", "-v", "error", "-show_entries", "stream=codec_type:format=duration"].concat([
      "-of",
      "json",
      path,
    ]),
    // The PATH as it is now, as `Bun.which` reads it, not as the server started with.
    { stdin: "ignore", stderr: "ignore", timeout: 10_000, env: process.env },
  );
  const out = await new Response(proc.stdout).text();
  if ((await proc.exited) !== 0) return undefined;
  const { streams = [], format } = JSON.parse(out) as {
    streams?: { codec_type?: string }[];
    format?: { duration?: string };
  };
  return {
    streams: streams.some((s) => s.codec_type === "video" || s.codec_type === "audio"),
    // ffprobe's is one recording's where a stream's clock starts again (#1232).
    seconds: (await startsAgain(path))
      ? await lengthOnOneClock(path)
      : Number(format?.duration ?? 0) || 0,
  };
}

/** What ffprobe made of a file, by its path, size and time, so a listing reads each file once. */
const probed = new Map<string, Promise<Probed>>();
/** A new library of hundreds of files is read this many at a time, not all at once (#458). */
export const PROBES_AT_ONCE = 4;
const probeTurn = turns(PROBES_AT_ONCE);

/**
 * A file as it is now: another put under its name, or a change to it, has another key. The change
 * time is in it, for one of the same size and time (`cp -p`). Some network drives say 0 for that:
 * there such a swap is seen at the next start, since no length is kept past it (`lasts`), rather
 * than ffprobe running on every file each time the library is listed.
 */
export function keyOf(path: string): string {
  const s = statSync(path, { throwIfNoEntry: false });
  return `${path}\0${s?.size}\0${s?.mtimeMs}\0${s?.ctimeMs}`;
}

/** Whether `keyOf` tells any two versions of the file apart, so what was read of it can be kept. */
export const lasts = (path: string) => !!statSync(path, { throwIfNoEntry: false })?.ctimeMs;

// ponytail: the map only grows. Fine for a person's library.
export function read(path: string): Promise<Probed> {
  const key = keyOf(path);
  let got = probed.get(key);
  if (!got) {
    got = probeTurn(() => probe(path)).catch((e: { code?: string }) => {
      // Only a failed spawn has a `code` (ENOENT): ffprobe couldn't be run, so it's tried again
      // (#580). A timeout or a bad file is kept, or one hanging file would stall every listing.
      if (e.code && probed.get(key) === got) probed.delete(key);
      return undefined;
    });
    probed.set(key, got);
  }
  return got;
}

/** A copy just made of a file already read: the listing needn't run ffprobe on it again (#580). */
export function seed(path: string, seen: Probed): void {
  probed.set(keyOf(realpathSync.native(path)), Promise.resolve(seen));
}

/** The lengths kept from before this start, by `keyOf`: those files needn't be read again (#943). */
export function recall(lengths: Record<string, number>): void {
  for (const [key, seconds] of Object.entries(lengths))
    if (!probed.has(key)) probed.set(key, Promise.resolve({ streams: true, seconds }));
}

/** Each file's colour tags, by `keyOf`: ffprobe goes through the whole of a long recording for them. */
const tagged = new Map<string, Promise<SourceTags>>();

/** `colourTags`, read once for each file (#943). One that failed is read again when it's next asked for. */
export function tagsOf(path: string): Promise<SourceTags> {
  const key = keyOf(path);
  let got = tagged.get(key);
  if (!got) {
    got = colourTags(path).catch((error) => {
      tagged.delete(key);
      throw error;
    });
    tagged.set(key, got);
  }
  return got;
}
