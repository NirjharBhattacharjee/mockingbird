import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { delimiter, dirname, isAbsolute, join } from "node:path";
import { mainOf } from "./holds.ts";

const there = (path: string) => statSync(path, { throwIfNoEntry: false });

/**
 * Whether `path`, a `.git`, is someone's: a file that says where the rest is, or a folder with any
 * of what a repository is made of, a damaged one too. Not one with only what a tool left in it: git
 * passes over those, and a temp folder can have one (its file watcher's, say).
 */
function holds(path: string): boolean {
  try {
    const s = there(path);
    if (!s?.isDirectory()) return !!s;
    return ["HEAD", "config", "objects"].some((name) => there(join(path, name)));
  } catch {
    return true; // it's there, and can't be looked into
  }
}

/**
 * Whether `path`, a `.git` above the folder asked of, is what git itself takes for a repository.
 * One with less is passed over by git, and a project below it writes nothing to it: counted, a
 * leftover `.git` in the home folder would refuse every new project (#1355).
 */
function whole(path: string): boolean {
  try {
    const s = there(path);
    if (!s?.isDirectory()) return !!s;
    return ["HEAD", "objects", "refs"].every((name) => there(join(path, name)));
  } catch {
    return true;
  }
}

const real = (path: string) => {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
};

/** The disk `path` is on; undefined when it can't be looked at. */
const diskOf = (path: string) => {
  try {
    return statSync(path).dev;
  } catch {
    return;
  }
};

/**
 * The nearest folder with a `.git` of someone's, from `dir` up, as git looks: to the edge of the
 * disk, and not in a folder above that the user has told git to stop below.
 */
function topOf(dir: string, higher = holds): string | undefined {
  const from = real(dir);
  const disk = diskOf(from);
  const stops = (process.env.GIT_CEILING_DIRECTORIES ?? "").split(delimiter).filter(isAbsolute);
  const above = new Set(stops.map(real));
  for (let at = from; disk !== undefined && diskOf(at) === disk; at = dirname(at)) {
    if (at !== from && above.has(at)) return;
    if ((at === from ? holds : higher)(join(at, ".git"))) return at;
    if (dirname(at) === at) return;
  }
}

/**
 * Whether `dir` is in a folder that has git (#1355). For when git itself won't say:
 * it's missing, its settings are broken, or the folder is another account's. Its words can't tell:
 * a damaged repository gets the same ones as a plain folder.
 */
export const inGit = (dir: string): boolean => topOf(dir, whole) !== undefined;

/** A project's mark among its settings, as `initSteps` writes it. */
const MARK = /^\s*\[mockingbird\][^[]*^\s*project\s*=\s*true\s*$/m;

/**
 * The top folder of the project or thread `dir` is in, by the mark in its settings, read from the
 * disk: the same whether git answers or not (#1355). Only to tell a project git should have known
 * from a folder that's none.
 */
export function markedTop(dir: string): string | undefined {
  if (!existsSync(dir)) return;
  try {
    const top = topOf(dir);
    if (!top) return;
    const settings = readFileSync(join(mainOf(top) ?? top, ".git", "config"), "utf8");
    return MARK.test(settings) ? top : undefined;
  } catch {
    return; // someone else's, or a thread whose project was moved
  }
}
