import type { Hash } from "node:crypto";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { PageFont } from "@mockingbird/motion";
import type { Effect } from "../effects/catalog.ts";
import { userLuts } from "../guide.ts";
import { mockingbirdHome } from "../runtime.ts";

/** What the files a render reads are, for its cache keys (#165): a file changed on disk gets a new key. */

/** Effects with their files (a LUT) stamped, so one edited in place misses the cache. */
export const stampFiles = (effects: Effect[]) =>
  effects.map((e) =>
    typeof e.file === "string"
      ? { ...e, file: stamp(e.file) }
      : e.name === "grade" && typeof e.lut === "string" && e.lut
        ? { ...e, lut: stampLut(e.lut) }
        : e,
  );

/** A grade's library LUT, stamped like a file, so replacing it misses the cache; a missing one fails later, by name. */
const stampLut = (name: string) => {
  const file = join(userLuts(), `${name}.cube`);
  return existsSync(file) ? stamp(file) : name;
};

/** What a file is, for a cache key: a file changed on disk gets a new key. */
export const stamp = (file: string) => {
  const path = resolve(file);
  // A cached file (a proxy, an overlay) is named by what made it, and `hit` sets its time.
  if (path.startsWith(resolve(mockingbirdHome(), "cache") + sep)) return path;
  const s = statSync(file);
  return `${path}:${s.size}:${s.mtimeMs}`;
};

/**
 * Every file under `dir` that `keep` accepts, by path, size and time, into a
 * cache key: a page's image in assets/, or lib/harmony.js a generator
 * imports, changes the key when it changes. Hidden entries (a kit copy being
 * rendered, a temp file) and node_modules are left out.
 */
// ponytail: at most 5,000 files, so a page kept in a big folder can't stall a render; past that the rest go unnoticed.
export function stampFolder(hash: Hash, dir: string, keep: (name: string) => boolean = () => true) {
  let left = 5000;
  const walk = (at: string) => {
    for (const f of readdirSync(at).sort()) {
      if (left <= 0 || f.startsWith(".") || f === "node_modules") continue;
      const full = join(at, f);
      const s = statSync(full);
      if (s.isDirectory()) walk(full);
      else if (s.isFile() && keep(f)) {
        left--;
        hash.update(`${relative(dir, full)}:${s.size}:${s.mtimeMs}\n`);
      }
    }
  };
  walk(dir);
}

/**
 * The fonts a page draws with, for a cache key: each file's path, size and
 * time. A pinned font never changes, but a user's can be replaced under the
 * same name (#276).
 */
export function fontStamps(fonts: PageFont[]): [string, number, number][] {
  return fonts.map((f) => {
    const s = statSync(fileURLToPath(f.url), { throwIfNoEntry: false });
    return [f.url, s?.size ?? 0, s?.mtimeMs ?? 0];
  });
}
