import {
  closeSync,
  existsSync,
  linkSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import { type Project, save } from "@mockingbird/timeline";
import { hashOf, same } from "./bytes.ts";
import { must } from "./git.ts";
import { hadIn, isCopy } from "./had.ts";
import { hidden, isLibrary, on, projectIn, starts, videoOf } from "./holds.ts";
import { finder } from "./names.ts";
import { copyTo, copyWhole, isOpen, linkTo, openOwn } from "./own.ts";
import {
  insideOf,
  type Look,
  namedIn,
  nameIn,
  type Play,
  pictures,
  plays,
  slashed,
} from "./plays.ts";

/**
 * The files keeping a thread carries between its folder and the project's, besides the versions'
 * own: only files that are in the thread, never what a link there leads to.
 */

/** Where `path` leads, links followed, whether or not anything is there. */
export function leads(path: string, hops = 40): string {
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
export const played = (dir: string, own: Set<string>, look?: Look): Play[] =>
  plays(
    dir,
    starts(dir).filter((name) => own.has(videoOf(name))),
    look,
  );

/**
 * Why a file that the edit of the thread at `dir` plays can't be carried to the project at `main`,
 * in a sentence for the user with what to do; undefined when they all can. One that's a link, or
 * behind one, isn't a file in the thread, unless it leads to the project's own by that name:
 * mockingbird's links to the library do. Nor is anything written through a link in the project
 * that leads nowhere, nor a file a page shows, where its folder there is a link: a version can't
 * hold it, so going back could never bring it. Of a video the thread didn't change, only a file
 * no version holds is asked of: nothing else would say that one changed (#867). What only a page
 * the edit doesn't play shows is no reason: the video drawn from it is kept, and `stays` names
 * the file (#1095).
 */
export function strayClip(
  dir: string,
  main: string,
  own: Set<string>,
  every = plays(dir, starts(dir)),
): string | undefined {
  const all = every.filter((p) => !p.drawn);
  const no = "This edit can't be kept:";
  const clips = new Set(all.flatMap(({ inside, what }) => (what === "clip" ? [inside] : [])));
  for (const { inside, what, by, page, whole, sure } of all) {
    if (!own.has(videoOf(slashed(by)))) continue;
    const [from, to] = [join(dir, inside), join(main, inside)];
    const name = nameIn(dir, inside);
    if (linkTo(dir, inside)) {
      if (!sure || leads(from) === leads(to)) continue;
      return `${no} the ${what} "${name}" is a link, or in a linked folder, so it isn't a file in this thread. Ask the agent to put the real file there, then keep it again.`;
    }
    if (!on(from)?.isFile()) continue;
    const link = linkTo(main, inside);
    if (link && !existsSync(join(main, link))) {
      return `${no} "${link}" in the project is a link that leads nowhere, and the ${what} "${name}" would go there. Remove the link, then keep it again.`;
    }
    if (link && !clips.has(inside) && !existsSync(to)) {
      return `${no} the folder "${link}" in the project is a link to another folder. A version can't hold the file "${name}" there, so going back could never bring it. Remove the link, or put the real folder back in its place, then keep it again.`;
    }
    if (what === "file" && sure && hidden(name)) {
      return `${no} the file "${name}" is hidden: its name, or its folder's, starts with a dot. Ask the agent to give it another name, then keep it again.`;
    }
    if (page && whole) {
      return `${no} "${slashed(by)}" names the file "${name}" by its whole path, which goes when this thread does. Ask the agent to name it from the graphic's folder, then keep it again.`;
    }
  }
  for (const name of beyond(dir, all)) {
    const to = join(main, name);
    if (!on(join(dir, name)) || !existsSync(to) || same(join(dir, name), to)) continue;
    const why = isLibrary(name) ? "" : ", and it's too big for mockingbird to keep both";
    return `${no} the project has another file called "${name}", which a graphic shows${why}. Ask the agent to give this thread's another name, then keep it again.`;
  }
}

/**
 * The files the pages of the thread at `dir` show that no version holds and the thread changed or
 * made, by name: past what a version takes, so nothing else says they changed. `all` is `plays`
 * of the thread.
 */
export function beyond(dir: string, all = plays(dir, starts(dir))): string[] {
  const [held, had] = [new Set(pictures(dir, all)), hadIn(dir)];
  const names = all.flatMap(({ inside, page }) => {
    const name = nameIn(dir, inside);
    const out = page && !held.has(name) && !hidden(name) && !linkTo(dir, inside);
    return out && on(join(dir, inside))?.isFile() && !isCopy(dir, had, name) ? [name] : [];
  });
  if (!names.length) return names;
  // One a version took while there was room for it stays in them.
  const tracked = new Set(must(dir, ["ls-files", "-z"]).split("\0"));
  return names.filter((name) => !tracked.has(name));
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
 * keep. A file a version holds, or will once the thread is saved (`pictures`), keeps its name:
 * keeping puts it in the project as it does the edit. Puts the text from before of each file it
 * writes into `before`. Only for `own`, the videos the
 * thread changed (`touched`): the rest of its edit isn't kept.
 */
export function rename(
  dir: string,
  main: string,
  own: Set<string>,
  before: Map<string, string>,
): void {
  // What no version holds or will: only these are the thread's own renders.
  const held = new Set(pictures(dir));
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
  const had = hadIn(dir);
  const find = finder(dir);
  const isOwn = (inside: string) => {
    const name = nameIn(dir, inside);
    return ignored.has(name) && !held.has(name) && !isCopy(dir, had, name);
  };
  const changed = new Map<string, Project>();
  for (const name of new Set(names.split("\0").filter(Boolean))) {
    if (!own.has(videoOf(name))) continue;
    const file = join(dir, name);
    const project = projectIn(file);
    for (const item of project ? namedIn(project) : []) {
      const inside = insideOf(dir, dirname(name), item.path, find);
      const to = inside && isOwn(inside) ? nameFor(inside) : undefined;
      if (!inside || !to) continue;
      const path = item.path.slice(0, -basename(item.path).length) + basename(to);
      item.set(path);
      for (const fix of project?.words ?? []) {
        if (find(relative(dir, resolve(dirname(file), fix.path)))?.inside === inside)
          fix.path = path;
      }
      changed.set(file, project as Project);
    }
  }
  for (const [file, project] of changed) {
    before.set(file, readFileSync(file, "utf8"));
    save(file, project);
  }
}

/** The path in the thread at `dir` of its file `inside` under a name with `hash`, 8 hex of its bytes. */
export function hashName(dir: string, main: string, inside: string, hash: string): string {
  const from = join(dir, inside);
  const ext = extname(from);
  const full = from.slice(0, from.length - ext.length);
  const bare = full.replace(/-[0-9a-f]{8}$/, "");
  const stem = existsSync(join(main, relative(dir, `${bare}${ext}`))) ? bare : full;
  return `${stem}-${hash}${ext}`;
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
    const named = hashName(dir, main, inside, hashOf(fd));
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
 * thread and laid over the video, or a page's video too big for a version (#867). Without them the
 * kept edit would name files that only the thread has. A name the project has is skipped: by now
 * `rename` has made it the same file, or the keep was refused. Adds each file
 * and folder it makes to `made` and `folders`, so a keep that fails can take
 * them away again. Returns the clips among them. Only for `own`, as `rename`.
 */
export function carry(
  dir: string,
  main: string,
  own: Set<string>,
  made: string[],
  folders: string[],
): string[] {
  const clips: string[] = [];
  for (const { inside, what, page, drawn } of played(dir, own)) {
    const to = join(main, inside);
    if (page && hidden(nameIn(dir, inside))) continue; // only in a sentence: `strayClip` refused any other
    if (drawn && linkTo(main, inside)) continue; // `stays` names it
    // Through a link it's the project's own file: `strayClip` refused any other.
    if (existsSync(to) || linkTo(dir, inside) || !on(join(dir, inside))?.isFile()) continue;
    const fd = openOwn(dir, inside);
    try {
      copyTo(fd, to, made, folders, join(dir, inside));
      if (what === "clip") clips.push(to);
    } finally {
      closeSync(fd);
    }
  }
  return clips;
}
