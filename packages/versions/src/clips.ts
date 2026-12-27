import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { same } from "./bytes.ts";
import { must } from "./git.ts";
import { copied, type Had, hadIn, isCopy } from "./had.ts";
import { isEdit, isLibrary, on, projectIn, starts, videoOf } from "./holds.ts";
import { type Clips, type Kept, keptIn } from "./kept.ts";
import { finder } from "./names.ts";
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
  const find = finder(dir);
  for (const by of starts(dir)) {
    const project = by.endsWith(".json") ? projectIn(join(dir, by)) : undefined;
    for (const { path } of project ? namedIn(project) : []) {
      const inside = insideOf(dir, dirname(by), path, find);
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

/** The clips the edit in the thread at `dir` names that the project at `main` hasn't got, to note as it starts. */
export function missing(dir: string, main: string): Had {
  const none: Had = {};
  const find = finder(dir);
  for (const by of starts(dir)) {
    const project = by.endsWith(".json") ? projectIn(join(dir, by)) : undefined;
    for (const { path } of project ? namedIn(project) : []) {
      const inside = insideOf(dir, dirname(by), path, find);
      if (inside && !on(join(main, inside))) none[nameIn(dir, inside)] = { none: true };
    }
  }
  return none;
}

/** Whether the thread at `dir` and the project at `main` have the same file `inside` them. */
function alike(dir: string, main: string, inside: string): boolean {
  try {
    return same(join(dir, inside), join(main, inside));
  } catch {
    return false; // one can't be read, so nobody can say they're alike
  }
}

/** What to note of the thread's clips at a keep, so that `remade` can tell the ones made again later. Earlier keeps' stay, for `isAnothers`. */
export const noteOf = (dir: string, main: string): Clips => ({
  ...keptIn(dir)?.clips,
  ...Object.fromEntries(
    clipsIn(dir).map(({ inside, name }) => [
      name,
      { ...copied(dir, inside), shared: alike(dir, main, inside) },
    ]),
  ),
});

/**
 * Whether the project at `main` plays, in a video of `own`, a clip the thread at `dir` never had:
 * another thread's by the same name, under the very same edit, which no version tells apart.
 */
export function isAnothers(dir: string, main: string, own: Set<string>): boolean {
  const kept = keptIn(dir)?.clips ?? {};
  return clipsIn(main).some(
    ({ inside, name, videos }) =>
      [...videos].some((v) => own.has(v)) && !kept[name]?.shared && !alike(dir, main, inside),
  );
}

/**
 * Those of `clips` the thread at `dir` made since its last keep, `kept`, and the project at `main`
 * hasn't got the same of. With no keep noted, since it started: it was given links and copies then.
 */
export function remade(dir: string, main: string, clips: Clip[], kept?: Kept): Clip[] {
  return clips.filter(({ inside, name }) => {
    return !(kept && isCopy(dir, kept.clips, name)) && !alike(dir, main, inside);
  });
}

/** Of `clips`, the names the project at `main` has other files by: they were made again, not added. */
export const again = (main: string, clips: Clip[]): string[] =>
  clips.filter(({ inside }) => existsSync(join(main, inside))).map(({ name }) => name);

/**
 * Of `names`, from `again`, those of a clip the project got from another thread since the one at
 * `dir` started: it had none then, and this thread never kept its own there (#1168).
 */
export function anothers(dir: string, names: string[], kept?: Kept): string[] {
  const had = names.length ? hadIn(dir) : {};
  return names.filter((name) => had[name]?.none && !kept?.clips[name]?.shared);
}
