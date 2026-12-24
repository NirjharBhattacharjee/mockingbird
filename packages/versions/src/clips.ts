import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { same } from "./bytes.ts";
import { must } from "./git.ts";
import { copied, type Had, hadIn, isCopy } from "./had.ts";
import { isEdit, isLibrary, on, projectIn, starts, videoOf } from "./holds.ts";
import type { Kept } from "./kept.ts";
import { linkTo } from "./own.ts";
import { insideOf, namedIn, nameIn, pictures } from "./plays.ts";

/**
 * The clips a thread's videos play that no version holds, renders above all: git never says that
 * one was made again, so a keep notes what each was, and this tells which have changed since.
 */

/** A file the thread made that its videos play and no version holds, and the videos that do. */
export type Clip = { inside: string; name: string; videos: Set<string> };

/** Those of the thread at `dir`: only files in it, never a link or a copy of the project's it was given. */
export function clipsIn(dir: string): Clip[] {
  const found = new Map<string, Clip>();
  const had = hadIn(dir);
  for (const by of starts(dir)) {
    const project = by.endsWith(".json") ? projectIn(join(dir, by)) : undefined;
    for (const { path } of project ? namedIn(project) : []) {
      const inside = insideOf(dir, dirname(by), path);
      if (!inside) continue;
      const known = found.get(inside);
      if (known) known.videos.add(videoOf(by));
      else {
        const name = nameIn(dir, inside);
        found.set(inside, { inside, name, videos: new Set([videoOf(by)]) });
      }
    }
  }
  const own = [...found.values()].filter(
    ({ inside, name }) =>
      (!isEdit(name) || isLibrary(name)) &&
      on(join(dir, inside))?.isFile() &&
      !linkTo(dir, inside) &&
      !isCopy(dir, had, name),
  );
  if (!own.length) return own;
  const held = new Set([...must(dir, ["ls-files", "-z"]).split("\0"), ...pictures(dir)]);
  return own.filter(({ name }) => !held.has(name));
}

/** What to note of `clips`, so that `remade` can tell the ones made again later. */
export const noteOf = (dir: string, clips: Clip[]): Had =>
  Object.fromEntries(clips.map(({ inside, name }) => [name, copied(dir, inside)]));

/**
 * Those of `clips` the thread at `dir` made since its last keep, `kept`, and the project at `main`
 * hasn't got the same of. With no keep noted, since it started: it was given links and copies then.
 */
export function remade(dir: string, main: string, clips: Clip[], kept?: Kept): Clip[] {
  return clips.filter(({ inside, name }) => {
    if (kept && isCopy(dir, kept.clips, name)) return false;
    try {
      return !same(join(dir, inside), join(main, inside));
    } catch {
      return true; // one can't be read, so nobody can say they're alike
    }
  });
}

/** Of `clips`, the names the project at `main` has other files by: they were made again, not added. */
export const again = (main: string, clips: Clip[]): string[] =>
  clips.filter(({ inside }) => existsSync(join(main, inside))).map(({ name }) => name);
