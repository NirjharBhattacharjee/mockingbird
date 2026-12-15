import { afterEach, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  truncateSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GRACE, hit, trim, trimCache } from "../src/install/cache.ts";

/** The render cache folders held to their caps, safe for another engine using them (#586). */

const HOUR = 60 * 60 * 1000;
let dir = "";
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** `name` in `folder`, `size` bytes, last changed `ago` ms before `now`. */
function put(folder: string, name: string, size: number, ago: number, now = Date.now()) {
  mkdirSync(folder, { recursive: true });
  const file = join(folder, name);
  writeFileSync(file, new Uint8Array(size));
  const at = new Date(now - ago);
  utimesSync(file, at, at);
  return file;
}

test("an entry used within the hour stays past the cap; older ones go, oldest first", () => {
  dir = mkdtempSync(join(tmpdir(), "mb-cache-"));
  const now = Date.now();
  put(dir, "fresh.mkv", 1000, GRACE - 60_000, now);
  put(dir, "old.mkv", 1000, 2 * HOUR, now);
  put(dir, "older.mkv", 1000, 3 * HOUR, now);
  trim(dir, 1500, now, GRACE);
  // fresh alone is over the cap, and another render may be about to read it.
  expect(readdirSync(dir)).toEqual(["fresh.mkv"]);
});

test("a hit marks an entry used, so a trim leaves it", () => {
  dir = mkdtempSync(join(tmpdir(), "mb-cache-"));
  const seg = put(dir, "a.mkv", 1000, 5 * HOUR);
  put(dir, "b.mkv", 1000, 4 * HOUR);
  expect(hit(seg)).toBe(true);
  expect(Date.now() - statSync(seg).mtimeMs).toBeLessThan(5000);
  expect(hit(join(dir, "none.mkv"))).toBe(false);
  trim(dir, 0, Date.now(), GRACE);
  expect(readdirSync(dir)).toEqual(["a.mkv"]);
});

test("a segment and its length, an overlay and its sounds, go together", () => {
  dir = mkdtempSync(join(tmpdir(), "mb-cache-"));
  put(dir, "s.mkv", 1000, 3 * HOUR);
  // The length was written later, from a probe; the entry's age is its newest file's.
  put(dir, "s.seconds", 4, 2 * HOUR);
  put(dir, "o.mov", 1000, 4 * HOUR);
  put(dir, "o.json", 2, 4 * HOUR);
  put(dir, "keep.mkv", 1000, HOUR + 1);
  trim(dir, 1000, Date.now(), GRACE);
  expect(readdirSync(dir)).toEqual(["keep.mkv"]);
});

test("an overlay whose picture won't go keeps its sounds, and the trim goes on", () => {
  dir = mkdtempSync(join(tmpdir(), "mb-cache-"));
  // A folder by the .mov's name: rmSync refuses it, as Windows refuses an open file.
  mkdirSync(join(dir, "o.mov"));
  writeFileSync(join(dir, "o.mov", "x"), new Uint8Array(1000));
  const at = new Date(Date.now() - 3 * HOUR);
  utimesSync(join(dir, "o.mov"), at, at);
  put(dir, "o.json", 2, 3 * HOUR);
  put(dir, "older.mkv", 1000, 4 * HOUR);
  expect(() => trim(dir, 0, Date.now(), GRACE)).not.toThrow();
  // The reader finds the .mov with its .json beside it, or no .mov at all.
  expect(readdirSync(dir).sort()).toEqual(["o.json", "o.mov"]);
});

test("a half-written file is swept after an hour, never counted, never removed before", () => {
  dir = mkdtempSync(join(tmpdir(), "mb-cache-"));
  put(dir, "a.12-uuid.part.mkv", 5000, 2 * HOUR);
  put(dir, "b.mp4.12.tmp.mp4", 5000, 2 * HOUR);
  put(dir, "c.seconds.12-uuid.part", 5, 2 * HOUR);
  put(dir, "d.12-uuid.part.mov", 5000, 60_000);
  put(dir, "e.wav", 1000, 2 * HOUR);
  trim(dir, 1000, Date.now(), GRACE);
  expect(readdirSync(dir).sort()).toEqual(["d.12-uuid.part.mov", "e.wav"]);
});

test("a folder that isn't there is nothing to trim", () => {
  dir = mkdtempSync(join(tmpdir(), "mb-cache-"));
  expect(() => trim(join(dir, "none"), 0)).not.toThrow();
});

// Sparse files: sizes past every cap without the disk. NTFS would reserve them.
test.skipIf(process.platform === "win32")(
  "every render folder is held to its cap, and the words are never touched",
  () => {
    dir = mkdtempSync(join(tmpdir(), "mb-cache-"));
    const cache = join(dir, "cache");
    const folders = ["overlays", "segments", "proxies", "masks", "music", "words"];
    const now = Date.now();
    for (const f of folders) {
      for (const n of ["new", "old"]) {
        const file = put(join(cache, f), `${n}.bin`, 0, 0, now);
        truncateSync(file, 3 * 1024 ** 3);
        const at = new Date(now - (n === "new" ? 2 : 3) * HOUR);
        utimesSync(file, at, at);
      }
    }
    trimCache(dir, now);
    for (const f of folders) {
      expect(readdirSync(join(cache, f)).sort()).toEqual(
        f === "words" ? ["new.bin", "old.bin"] : [],
      );
    }
  },
);
