import { createHash, type Hash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { PageFont } from "@mockingbird/motion";
import type { Effect } from "../effects/catalog.ts";
import { LOOKS, userLuts } from "../guide.ts";
import { isCached } from "../install/cache.ts";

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
  if (isCached(path)) return path;
  const s = statSync(file);
  return `${path}:${s.size}:${s.mtimeMs}`;
};

/**
 * Every file under `dir` that's kept, by path, size and time, into a cache
 * key: a page's image in assets/, or lib/harmony.js a generator imports,
 * changes the key when it changes. `keep` says by name which files are listed
 * at all. `choose` is then given the listed paths and says which of those go
 * into the key. Hidden entries (a kit copy being rendered, a temp file) and
 * node_modules are left out.
 */
// ponytail: at most 5,000 files, so a page kept in a big folder can't stall a render; past that the rest go unnoticed.
export function stampFolder(
  hash: Hash,
  dir: string,
  keep: (name: string) => boolean = () => true,
  choose: (files: string[]) => (name: string, path: string) => boolean = () => () => true,
) {
  const found: { name: string; path: string; size: number; mtimeMs: number }[] = [];
  const walk = (at: string) => {
    for (const f of readdirSync(at).sort()) {
      if (found.length >= 5000 || f.startsWith(".") || f === "node_modules") continue;
      const full = join(at, f);
      // A link to nothing has no size or time to go by.
      const s = statSync(full, { throwIfNoEntry: false });
      if (s?.isDirectory()) walk(full);
      else if (s?.isFile() && keep(f))
        found.push({ name: f, path: full, size: s.size, mtimeMs: s.mtimeMs });
    }
  };
  walk(dir);
  const chosen = choose(found.map((f) => f.path));
  for (const f of found) {
    if (chosen(f.name, f.path)) hash.update(`${relative(dir, f.path)}:${f.size}:${f.mtimeMs}\n`);
  }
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

/**
 * The code in `paths`, by content, for a cache key: a file's text, or every
 * `.ts` or `.cube` under a folder, so a file added to or moved within a
 * package, or a built-in look's LUT edited in place, is still covered (#772, #782).
 */
export function codeHash(paths: string[]): string {
  const hash = createHash("sha256");
  const add = (p: string) => {
    if (statSync(p).isDirectory()) for (const f of readdirSync(p).sort()) add(join(p, f));
    else if (p.endsWith(".ts") || p.endsWith(".cube"))
      hash.update(`${p.slice(p.lastIndexOf(sep) + 1)}\n`).update(readFileSync(p));
  };
  for (const p of paths) add(p);
  return hash.digest("hex");
}

/**
 * The code that shapes a segment's bytes, for the segment cache's ENGINE
 * stamp: the engine files that build its picture and sound, and every
 * package they call, whole, so a file moved within one isn't missed (#772),
 * and the built-in look LUTs a grade's `look` names (#782).
 */
// ponytail: these engine files, not everything they import; add any whose change goes unnoticed.
// pass.ts isn't here: cached segments never go through it, and what it picks for drawCaptions is in the caption line's own key. Add it if it comes to shape anything else cached.
export const ENGINE_CODE = [
  "../effects/catalog.ts",
  "../effects/clear.ts",
  "../effects/filters.ts",
  "../effects/masks.ts",
  "../captions/burn.ts",
  "../captions/style.ts",
  "../inspect/clock.ts",
  "../inspect/held.ts",
  "../inspect/matrix.ts",
  "../inspect/moves.ts",
  "../inspect/probe.ts",
  "../inspect/sound-frames.ts",
  "../inspect/stream.ts",
  "../inspect/track.ts",
  "../png.ts",
  "batch.ts",
  "beneath.ts",
  "camera.ts",
  "caption-track.ts",
  "clip-sound.ts",
  "colours.ts",
  "copy.ts",
  "cut.ts",
  "decoding.ts",
  "duck.ts",
  "graph.ts",
  "insert.ts",
  "mix.ts",
  "overlays.ts",
  "pieces.ts",
  "place.ts",
  "project.ts",
  "proxy.ts",
  "run.ts",
  "segmented.ts",
  "segments.ts",
  "sound-graph.ts",
  "types.ts",
]
  .map((f) => join(import.meta.dir, f))
  .concat(
    LOOKS,
    ["captions", "timeline", "audio", "grade"].map((p) =>
      dirname(Bun.resolveSync(`@mockingbird/${p}`, import.meta.dir)),
    ),
  );
