import { closeSync, fstatSync, readFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { Project } from "@mockingbird/timeline";
import { same } from "./bytes.ts";
import {
  fits,
  hidden,
  isEdit,
  isLibrary,
  MOST,
  mainOf,
  on,
  projectIn,
  starts,
  videoOf,
} from "./holds.ts";
import { decode, finder, namesIn } from "./names.ts";
import { linkTo, openOwn } from "./own.ts";

/**
 * The files a video plays (#867), in one list for keeping a thread, starting one and saving a
 * version: its clips, inserts and sounds, a sound's generator, an effect's file (a LUT), and what
 * a graphic's page shows or loads.
 */

/** A file a project file names, and how to have it name another. */
export type Named = { path: string; what: "clip" | "file"; set: (path: string) => void };

/** Each file `project` names itself, as it's written there. */
export function namedIn(project: Project): Named[] {
  const all: Named[] = [];
  for (const item of [...project.clips, ...project.inserts, ...project.audio]) {
    if (item.path) {
      all.push({ path: item.path, what: "clip", set: (path) => Object.assign(item, { path }) });
    }
  }
  for (const { generator: g } of project.audio) {
    if (g) all.push({ path: g.generator, what: "file", set: (path) => (g.generator = path) });
  }
  for (const { effects } of [...project.clips, ...project.inserts, ...(project.adjust ?? [])]) {
    for (const e of effects ?? []) {
      if (typeof e.file === "string" && e.file) {
        all.push({ path: e.file, what: "file", set: (path) => (e.file = path) });
      }
    }
  }
  return all;
}

/**
 * `path`, as a file in `folder` of the thread or project at `top` names it, from `top`; undefined
 * outside it. A file that's there is spelled as `find` says the disk has it: an edit can name it
 * in other letter case, or with accents written the other way (#1076).
 */
export function insideOf(
  top: string,
  folder: string,
  path: string,
  find: ReturnType<typeof finder>,
): string | undefined {
  if (!path || isAbsolute(path)) return;
  const inside = relative(top, resolve(top, folder, path));
  if (!inside || inside.split(sep)[0] === ".." || isAbsolute(inside)) return;
  return find(inside)?.inside ?? inside;
}

/**
 * A file a video plays, from the top. `by` is what names it: a project file, or for one that a
 * page shows, `page`, that page or what it loads. `drawn`: only by a page the edit doesn't play
 * itself, but may play a video drawn from. `whole` and `sure` are as `Found` has them.
 */
export type Play = {
  inside: string;
  what: "clip" | "file";
  by: string;
  page: boolean;
  drawn: boolean;
  whole: boolean;
  sure: boolean;
};

/** How `plays` looks. */
export type Look = {
  /** Where the files are, when it isn't `top`: the project, for a thread that hasn't got its files yet. */
  at?: string;
  /** Called when a page names a file that isn't there (`namesIn`). */
  away?: (paths: string[]) => void;
  /** Every page of a video counts, not only those `counts` picks. */
  every?: boolean;
  /** Hears of each file of the edit's own types that a page loads, which isn't in the list; `drawn` as `Play` has it. */
  loads?: (inside: string, drawn: boolean) => void;
};

/**
 * Each file that the project files among `names` in the thread or project at `top` play, and what
 * the pages among them that were drawn to a video show (#1095). A file both placed in the video
 * and shown by a page is there once for each. What a page names is told from other text by being
 * there, in `at`.
 */
export function plays(top: string, names: string[], look: Look = {}): Play[] {
  const { at = top, away, every, loads } = look;
  const all = new Map<string, Play>();
  const pages = new Map<string, Play>();
  const find = finder(at);
  const done = new Set<string>();
  const rest = { page: false, drawn: false, whole: false, sure: true };
  for (const name of names) {
    const project = name.endsWith(".json") ? projectIn(join(top, name)) : undefined;
    for (const { path, what } of project ? namedIn(project) : []) {
      const inside = insideOf(top, dirname(name), path, find);
      if (!inside) continue;
      if (!all.has(inside)) all.set(inside, { inside, what, by: name, ...rest });
      if (what !== "clip" || !/\.html?$/i.test(inside) || done.has(inside)) continue;
      done.add(inside);
      for (const p of shown(top, inside, at, find, away, (l) => loads?.(l, false))) {
        const had = pages.get(p.inside);
        pages.set(p.inside, had?.sure && (had.whole || !p.whole) ? had : p);
      }
    }
  }
  const clips = [...all.values()].filter((p) => p.what === "clip");
  const main = mainOf(top);
  for (const name of names) {
    const page = name.split("/").join(sep);
    if (!name.endsWith(".html") || done.has(page)) continue;
    if (!every && !counts(top, main, name, clips)) continue;
    for (const p of shown(top, page, at, find, away, (l) => loads?.(l, true))) {
      if (!pages.has(p.inside)) pages.set(p.inside, { ...p, drawn: true });
    }
  }
  return [...all.values(), ...pages.values()];
}

/**
 * Whether the page `name`, which the edit doesn't play itself, brings its files: its video plays a
 * clip named after it, as `motion` names one (`title-motion-1.mp4`), or the thread at `top` has it
 * other than the project at `main` does. `motion` can name a clip anything, so the second is what
 * finds the rest. Not every page of the project: most are other threads' business.
 */
function counts(top: string, main: string | undefined, name: string, clips: Play[]): boolean {
  if (name.split("/").includes("node_modules")) return false;
  const stem = basename(name, ".html");
  const isIts = (clip: string) =>
    clip.startsWith(stem) && /^[^\p{L}\p{N}]/u.test(clip.slice(stem.length));
  if (clips.some((c) => videoOf(c.by) === videoOf(name) && isIts(basename(c.inside)))) return true;
  try {
    return !!main && !same(join(top, name), join(main, name));
  } catch {
    return false; // it can't be read, so nothing in it can
  }
}

/** Text that can name more files. */
const NAMES = /\.(html?|css|[cm]?js|json|svg|gltf)$/i;

/** The text of the file `inside` the thread at `top`, or else the project at `at`; undefined when it's in neither, or over 5 MB. */
function textOf(top: string, at: string, inside: string): string | undefined {
  for (const dir of new Set([top, at])) {
    if (!on(join(dir, inside))?.isFile()) continue;
    try {
      const fd = openOwn(dir, inside);
      try {
        return fstatSync(fd).size > MOST ? undefined : decode(readFileSync(fd));
      } finally {
        closeSync(fd);
      }
    } catch {
      // A link, or it can't be read: the project's own is read there.
    }
  }
}

/** A path with `/` between folders. */
export const slashed = (inside: string) => inside.split(sep).join("/");

/** The name a version has for the file `inside` the folder at `top`: git writes accents as one letter where the disk takes both ways (macOS). */
export function nameIn(top: string, inside: string): string {
  const name = slashed(inside);
  const one = name.normalize("NFC");
  return one !== name && on(join(top, one)) ? one : name;
}

/**
 * What the page `page` shows or loads that isn't the edit itself: files in its folder and below,
 * which is all a page can read (#312), that its text names, or a script, a style sheet or data
 * it loads does. A name built up by code can't be found. A project file it reads is no list of
 * its files (`namedIn` has those).
 */
function shown(
  top: string,
  page: string,
  at: string,
  find: ReturnType<typeof finder>,
  away?: (paths: string[]) => void,
  loads?: (inside: string) => void,
): Play[] {
  const found: Play[] = [];
  const home = dirname(page);
  const texts = new Set([page]);
  for (const by of texts) {
    if (by.endsWith(".json") && projectIn(join(top, by))) continue;
    const text = textOf(top, at, by);
    if (!text) continue;
    // A script's `fetch` goes from the page, its `import` from its own folder.
    const own = /\.(css|svg|gltf)$/i.test(by) ? [dirname(by)] : [home, dirname(by)];
    for (const { inside, link, whole, sure } of namesIn(
      text,
      at,
      home,
      [...new Set(own)],
      find,
      away,
    )) {
      if (!link && NAMES.test(inside)) texts.add(inside);
      const name = slashed(inside);
      const held = isEdit(name) && !isLibrary(name) && !hidden(name) && !link;
      if (held) loads?.(inside);
      if (held && !whole) continue;
      found.push({ inside, what: "file", by, page: true, drawn: false, whole, sure });
    }
  }
  return found;
}

/** The most bytes of one video's pictures and other files a version takes in: past it, saving would hold everything else up. */
const MOST_A_VIDEO = 50 << 20;

/**
 * The files in the thread or project at `top` that its pages show, and the LUTs its effects name,
 * that a version holds (#867), by name from there: none hidden, reached through a link or in the
 * library, each 5 MB at most, and of one video's 50 MB at most: what the edit plays before what
 * only its other pages show, then the smallest, then by name, so the same files are always the
 * ones. A LUT outside its video's folder can be another video's too, so it isn't one. `all` is `plays` of all of `starts`.
 */
export function pictures(top: string, all = plays(top, starts(top))): string[] {
  const [mine, drawnOnly] = [new Map<string, number>(), new Map<string, number>()];
  for (const { inside, what, by, page, drawn } of all) {
    const name = nameIn(top, inside);
    if (mine.has(name) || drawnOnly.has(name) || (!page && (what !== "file" || isEdit(name))))
      continue;
    if (!page && videoOf(name) !== videoOf(slashed(by))) continue;
    if (hidden(name) || isLibrary(name) || linkTo(top, inside)) continue;
    const path = join(top, inside);
    if (fits(path)) (drawn ? drawnOnly : mine).set(name, on(path)?.size ?? 0);
  }
  const used = new Map<string, number>();
  return [...inOrder([...mine]), ...inOrder([...drawnOnly])].flatMap(([name, size]) => {
    const video = videoOf(name);
    const sum = (used.get(video) ?? 0) + size;
    if (sum > MOST_A_VIDEO) return [];
    used.set(video, sum);
    return [name];
  });
}

/** Files with their sizes, the smallest first, and those alike by name. */
const inOrder = (files: [string, number][]) =>
  files.sort(([a, x], [b, y]) => x - y || (a < b ? -1 : 1));

/** Of `names`, new to the versions of the folder at `top`, those the next one takes in: 50 MB in one save, the rest in the ones after. */
export function thisTime(top: string, names: string[]): string[] {
  let sum = 0;
  return inOrder(names.map((n) => [n, on(join(top, n))?.size ?? 0])).flatMap(([name, size]) => {
    sum += size;
    return sum > MOST_A_VIDEO ? [] : [name];
  });
}
