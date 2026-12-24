import {
  closeSync,
  existsSync,
  linkSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";
import { type Project, save } from "@mockingbird/timeline";
import { hashOf, same } from "./bytes.ts";
import { must } from "./git.ts";
import { hidden, isEdit, isLibrary, jsons, on, projectIn } from "./holds.ts";
import { copyTo, copyWhole, isOpen, linkTo, openOwn } from "./own.ts";
import { canShow, insideOf, namedIn, type Play, plays, type Spot, textOf } from "./plays.ts";
import { videoOf } from "./touched.ts";

/**
 * The files keeping a thread carries between its folder and the project's, besides the versions'
 * own: only files that are in the thread, never what a link there leads to.
 */

/** Where `path` leads, links followed, whether or not anything is there. */
function leads(path: string, hops = 40): string {
  try {
    return realpathSync.native(path);
  } catch {
    const up = dirname(path);
    if (up === path) return path;
    const folder = leads(up, hops);
    if (!hops || !on(path)?.isSymbolicLink()) return join(folder, basename(path));
    return leads(resolve(folder, readlinkSync(path)), hops - 1);
  }
}

/** Each file in the thread at `dir`, from its top, that the edit of the videos in `own` plays. */
const played = (dir: string, own: Set<string>): Play[] =>
  plays(
    dir,
    jsons(dir).filter((name) => own.has(videoOf(name))),
  );

/** Whether keeping can write another name for a file into the text `by`: a version carries what's written. */
const isOurs = (by: string, own: Set<string>) => {
  const name = by.split(sep).join("/");
  return isEdit(name) && !isLibrary(name) && !hidden(name) && own.has(videoOf(name));
};

/**
 * Why a file that the edit of the thread at `dir` plays can't be carried to the project at `main`,
 * in a sentence for the user with what to do; undefined when they all can. One that's a link, or
 * behind one, isn't a file in the thread, unless it leads to the project's own by that name:
 * mockingbird's links to the library do. Nor is anything written through a link in the project
 * that leads nowhere. What a page names is taken only when it's of a kind a page can show (#867).
 */
export function strayClip(dir: string, main: string, own: Set<string>): string | undefined {
  const no = "This edit can't be kept:";
  const seen = new Set<string>(); // a file named again in one text is asked of once
  for (const { inside, what, spot } of played(dir, own)) {
    const key = [inside, spot?.by, spot?.whole].join("\0");
    if (seen.has(key)) continue;
    seen.add(key);
    const [from, to] = [join(dir, inside), join(main, inside)];
    const name = inside.split(sep).join("/");
    if (linkTo(dir, inside)) {
      if (leads(from) === leads(to)) continue;
      return `${no} the ${what} "${name}" is a link, or in a linked folder, so it isn't a file in this thread. Ask the agent to put the real file there, then keep it again.`;
    }
    if (!on(from)?.isFile()) continue;
    const link = linkTo(main, inside);
    if (link && !existsSync(join(main, link))) {
      return `${no} "${link}" in the project is a link that leads nowhere, and the ${what} "${name}" would go there. Remove the link, then keep it again.`;
    }
    if (what === "file" && hidden(name)) {
      return `${no} the file "${name}" is hidden: its name, or its folder's, starts with a dot. Ask the agent to give it another name, then keep it again.`;
    }
    if (!spot) continue;
    const why = strayShown(dir, main, own, inside, spot);
    if (why) return `${no} ${why}, then keep it again.`;
  }
}

/** Why the file `inside`, which a graphic names at `spot`, can't be carried, up to what to do. */
function strayShown(
  dir: string,
  main: string,
  own: Set<string>,
  inside: string,
  { by, whole }: Spot,
): string | undefined {
  const [name, graphic] = [inside, by].map((path) => path.split(sep).join("/"));
  if (whole) {
    return `"${graphic}" names the file "${name}" by its whole path, which goes when this thread does. Ask the agent to name it from the graphic's folder`;
  }
  const cant = `the file "${name}", which "${graphic}" names, isn't a picture, a sound, a video, a font or text that a graphic can show, or it can't be read. Ask the agent to put a real one there or take its name out`;
  let fd: number;
  try {
    fd = openOwn(dir, inside);
  } catch {
    return cant;
  }
  try {
    if (!canShow(fd, inside)) return cant;
    const to = join(main, inside);
    // `rename` gives it a name of its own, but only where a version holds what names it.
    if (isOurs(by, own) || !existsSync(to) || same(fd, to)) return;
    return `the project has another file called "${name}", which "${graphic}" names. Ask the agent to give this thread's another name`;
  } finally {
    closeSync(fd);
  }
}

/**
 * Gives a file the thread made a name of its own when the project has a
 * different file by its name (#572): `title-motion-1.mp4` becomes
 * `title-motion-1-<8 hex of its bytes>.mp4`, and the thread's edit plays that,
 * with its word fixes. A hash a name already ends in is replaced, not added to,
 * when the project has the name without it: a date there stays.
 * The old name stays, so the thread is whole whatever fails next. It's a hard
 * link on purpose: a later render over the old name shows in the thread's edit,
 * while the project's copy never follows. A disk without hard links gets a
 * copy, which doesn't follow either. Runs before the thread is saved, so the
 * kept edit and the thread's are one, and older project versions keep playing
 * the old file. A name taken by the same bytes is left alone: `carry` reuses
 * that file. A hash name taken by other bytes, in either folder, refuses the
 * keep. What a page names is given its name in the page, or in the script or style sheet that
 * names it, the same way (#867). Puts the text from before of each file it writes into `before`. Only for `own`, the videos the
 * thread changed (`touched`): the rest of its edit isn't kept.
 */
export function rename(
  dir: string,
  main: string,
  own: Set<string>,
  before: Map<string, string>,
): void {
  // What no version holds: only these are the thread's own renders.
  const ignored = new Set(
    must(dir, ["ls-files", "-z", "-o", "-i", "--exclude-standard"]).split("\0"),
  );
  const names = must(dir, ["ls-files", "-z", "-c", "-o", "--exclude-standard", "*.json"]);
  const named = new Map<string, string | undefined>(); // a file named in several places is read once
  /** The name of its own that `inside` gets, from its top; undefined when it needs none. */
  const nameFor = (inside: string): string | undefined => {
    if (!named.has(inside)) named.set(inside, ownName(dir, main, inside));
    return named.get(inside);
  };
  const isOwn = (inside: string) => ignored.has(inside.split(sep).join("/")); // no version holds it
  // In each page, script or style sheet, where a name ends and what file it is.
  const texts = new Map<string, Map<number, string>>();
  for (const { inside, spot } of played(dir, own)) {
    if (!spot || !isOurs(spot.by, own) || !isOwn(inside) || !nameFor(inside)) continue;
    texts.set(spot.by, (texts.get(spot.by) ?? new Map()).set(spot.end, inside));
  }
  const changed = new Map<string, Project>();
  for (const name of new Set(names.split("\0").filter(Boolean))) {
    if (!own.has(videoOf(name))) continue;
    const file = join(dir, name);
    const project = projectIn(file);
    for (const item of project ? namedIn(project) : []) {
      const inside = insideOf(dir, dirname(name), item.path);
      const to = inside && isOwn(inside) ? nameFor(inside) : undefined;
      if (!inside || !to) continue;
      const path = item.path.slice(0, -basename(inside).length) + basename(to);
      item.set(path);
      for (const fix of project?.words ?? []) {
        if (resolve(dirname(file), fix.path) === join(dir, inside)) fix.path = path;
      }
      changed.set(file, project as Project);
    }
  }
  for (const [by, spots] of texts) {
    const file = join(dir, by);
    let text = textOf(dir, dir, by);
    if (text === undefined) throw new Error(`${file} isn't a file in the thread`);
    before.set(file, text);
    // From the last, so the places before it stay where they are.
    for (const [end, inside] of [...spots].sort(([a], [b]) => b - a)) {
      const [to, ext] = [nameFor(inside) ?? "", extname(inside)];
      // The hash goes before the ending, so the rest stays as it's escaped there.
      const had = basename(to).length === basename(inside).length ? 9 : 0;
      const at = end - ext.length;
      text = text.slice(0, at - had) + to.slice(0, -ext.length).slice(-9) + text.slice(at);
    }
    rmSync(`${file}.tmp`, { force: true });
    writeFileSync(`${file}.tmp`, text, { flag: "wx" });
    renameSync(`${file}.tmp`, file); // over a link, never through one
  }
  for (const [file, project] of changed) {
    before.set(file, readFileSync(file, "utf8"));
    save(file, project);
  }
}

/**
 * The name, from its top, that the thread's file `inside` gets when the project has a different
 * file by the one it has; undefined when it hasn't. The thread has it by both names then.
 */
function ownName(dir: string, main: string, inside: string): string | undefined {
  const [from, to] = [join(dir, inside), join(main, inside)];
  // Through a link it's the project's own file: `strayClip` refused any other.
  if (!existsSync(to) || linkTo(dir, inside) || !on(from)?.isFile()) return;
  const fd = openOwn(dir, inside);
  try {
    if (same(fd, to)) return;
    const ext = extname(from);
    const full = from.slice(0, from.length - ext.length);
    const bare = full.replace(/-[0-9a-f]{8}$/, "");
    const stem = existsSync(join(main, relative(dir, `${bare}${ext}`))) ? bare : full;
    const named = `${stem}-${hashOf(fd)}${ext}`;
    for (const taken of [named, join(main, relative(dir, named))]) {
      if (existsSync(taken) && !same(fd, taken)) {
        throw new Error(`${taken} holds other bytes than ${from}`);
      }
    }
    if (!existsSync(named)) twin(fd, from, named);
    return relative(dir, named);
  } finally {
    closeSync(fd);
  }
}

/** Gives the file open as `fd`, at `from`, the name `named` too: a hard link, or a copy on a disk without them. */
function twin(fd: number, from: string, named: string): void {
  try {
    linkSync(from, named);
  } catch {
    copyWhole(fd, named); // part of a file would block the next keep
    return;
  }
  if (isOpen(fd, named)) return;
  rmSync(named, { force: true });
  throw new Error(`${from} changed while it was read`);
}

/**
 * Copies into the project folder the files the thread's edit plays that no
 * version holds and the project doesn't have: a motion render made in the
 * thread and laid over the video, a picture its page shows (#867). Without them the kept edit would name
 * files that only the thread has. A name the project has is skipped: by now
 * `rename` has made it the same file, or the keep was refused. Adds each file
 * and folder it makes to `made` and `folders`, so a keep that fails can take
 * them away again. Only for `own`, as `rename`.
 */
export function carry(
  dir: string,
  main: string,
  own: Set<string>,
  made: string[],
  folders: string[],
): void {
  for (const { inside, spot } of played(dir, own)) {
    const to = join(main, inside);
    // Through a link it's the project's own file: `strayClip` refused any other.
    if (existsSync(to) || linkTo(dir, inside) || !on(join(dir, inside))?.isFile()) continue;
    const fd = openOwn(dir, inside);
    try {
      // What's open is what's copied, so that's what is asked.
      if (spot && !canShow(fd, inside)) throw new Error(`${inside} isn't what a page can show`);
      copyTo(fd, to, made, folders);
    } finally {
      closeSync(fd);
    }
  }
}
