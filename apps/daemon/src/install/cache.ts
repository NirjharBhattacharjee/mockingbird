import { existsSync, readdirSync, rmSync, statSync, utimesSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { mockingbirdHome } from "../runtime.ts";

/**
 * The folders under ~/.mockingbird/cache/ held to a size (#426, #586). Each
 * entry is the files that share a name up to its first dot, such as an
 * overlay's `.mov` and `.json`, and is kept or removed as one.
 */

/** A half-written file older than this is left over from a crash. */
const STALE_PART = 60 * 60 * 1000;

/** A file on its way in: `<key>.<pid>.part.jpg`, `<key>.mp4.<pid>-<uuid>.tmp.mp4` and the like. */
const PART = /\.(part|tmp)(\.|$)/;

/**
 * Removed last from an entry: a reader looks for the main file, then this
 * beside it (an overlay's sounds, a segment's length), and a writer puts it
 * in place first.
 */
const SIDECAR = /\.(json|seconds)$/;

const GB = 1024 * 1024 * 1024;

/**
 * Each render cache folder's cap, about 11 GB in all. The grace below keeps
 * whatever a render is using, so a cap only decides how much older work
 * stays. Overlays are ProRes 4444, tens of MB a second: 2 GB holds a
 * minute or so of them. Segments are H.264 at CRF 18: 2 GB holds a
 * long-form video's. A draft's are half the size, and their float sound is
 * most of them. Proxies are 720-line drafts, masks are small, a
 * music bed is a WAV of the video's length, and a caption line is a PNG of
 * tens of kB. `cache/words` isn't here: it's
 * small, and re-transcribing is the slow case.
 */
export const CAPS: Record<string, number> = {
  overlays: 2 * GB,
  segments: 2 * GB,
  "segments-draft": GB,
  proxies: GB,
  // Whole copies of MPEG-TS footage, as big as the files themselves (#900).
  streams: 4 * GB,
  photos: GB, // a phone photo as a PNG is 15 to 30 MB (#898)
  masks: GB / 2,
  music: GB / 2,
  captions: GB / 4,
  grades: GB / 4, // baked grade LUTs, 1 to 8 MB each (#620)
  // Each entry is four letters or a rate, so this is about 1,000 files (4 MB of disk blocks) (#626).
  grids: 4000,
};

/**
 * Every thread runs its own engine process over the one cache: an entry
 * used within this long is never removed, since another render may have
 * found it and not read it yet.
 * What takes longer holds its files (`hold`).
 * ponytail: a render that finds a segment and joins it more than an hour
 * later, while another process trims a full folder, loses it and fails its
 * join; rendering again makes it anew.
 * ponytail: a trim reads every file's time first and removes after, so a
 * `hit` from another process in the milliseconds between doesn't save the
 * file. The worst case is that failed join, or an ENOENT on an overlay, and
 * rendering again fixes it.
 */
export const GRACE = 60 * 60 * 1000;

/**
 * Removes the oldest entries in `folder` until the rest fit in `max` bytes,
 * leaving any used within `grace` ms, and any half-written file over an hour
 * old. A file that won't go (open on Windows) is left for a later trim, and
 * the rest of its entry with it.
 */
export function trim(folder: string, max: number, now = Date.now(), grace = 0): void {
  let names: string[];
  try {
    names = readdirSync(folder);
  } catch {
    return; // Nothing cached there yet.
  }
  const entries = new Map<string, { files: string[]; at: number; size: number }>();
  for (const f of names) {
    const s = statSync(join(folder, f), { throwIfNoEntry: false });
    if (!s) continue;
    if (PART.test(f)) {
      // Another process's file on its way is neither counted nor removed.
      if (now - s.mtimeMs > STALE_PART) remove(join(folder, f));
      continue;
    }
    const key = f.split(".")[0] as string;
    const e = entries.get(key) ?? { files: [], at: 0, size: 0 };
    e.files.push(f);
    e.at = Math.max(e.at, s.mtimeMs);
    e.size += s.size;
    entries.set(key, e);
  }
  let total = 0;
  for (const e of [...entries.values()].sort((a, b) => b.at - a.at)) {
    total += e.size;
    if (total <= max || (grace > 0 && now - e.at < grace)) continue;
    e.files.sort((a, b) => Number(SIDECAR.test(a)) - Number(SIDECAR.test(b)));
    for (const f of e.files) if (!remove(join(folder, f))) break;
  }
}

/** Whether `file` went. */
function remove(file: string): boolean {
  try {
    rmSync(file, { force: true });
    return true;
  } catch {
    return false;
  }
}

/** When each folder was last scanned. */
const trimmed = new Map<string, number>();

/** The folder is scanned at most this often by `trimSoon`. */
const TRIM_EVERY = 30_000;

/**
 * `trim`, but not again within `TRIM_EVERY` of the last one on `folder`, so a
 * page asking for many stills scans it once. The cap can be passed by what's
 * made in that time. `grace` is `trim`'s: pass `GRACE` for a folder a
 * render reads from.
 */
export function trimSoon(folder: string, max: number, now = Date.now(), grace = 0): void {
  if (now - (trimmed.get(folder) ?? -Infinity) < TRIM_EVERY) return;
  trimmed.set(folder, now);
  trim(folder, max, now, grace);
}

/**
 * Every render cache folder under `home` trimmed to its cap; never `cache/words`.
 * It runs from a timer, where a throw would take the engine down, so a folder
 * that can't be read through (EACCES, a link loop) is reported and skipped.
 */
export function trimCache(home: string, now = Date.now()): void {
  for (const [name, max] of Object.entries(CAPS)) {
    try {
      trim(join(home, "cache", name), max, now, GRACE);
    } catch (e) {
      console.error(`cache trim: ${e instanceof Error ? e.message : e}`);
    }
  }
}

/**
 * Whether `file` is cached, marking it used now so no trim removes it
 * within `GRACE`.
 */
export function hit(file: string): boolean {
  const now = new Date();
  try {
    utimesSync(file, now, now);
    return true;
  } catch {
    return existsSync(file); // there, but its time can't be set
  }
}

/** Keeps `files` marked used until it's disposed of, so no trim removes one that's still read (#900): `using _ = hold(…)`. */
export function hold(files: string[], every = GRACE / 6): Disposable {
  const timer = setInterval(() => files.forEach(hit), every);
  return { [Symbol.dispose]: () => clearInterval(timer) };
}

/** Whether `path` is one of the cache's own files: named by what made it, and its time set by `hit`. */
export const isCached = (path: string) =>
  resolve(path).startsWith(resolve(mockingbirdHome(), "cache") + sep);
