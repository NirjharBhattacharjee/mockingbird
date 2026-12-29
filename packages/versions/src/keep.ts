import { chmodSync, existsSync, renameSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { inPlace, type Made, putBack, putFiles } from "./back.ts";
import { same } from "./bytes.ts";
import { isAnothers, noteOf } from "./clips.ts";
import {
  must,
  saveNow,
  type Unsaved,
  unsaved,
  unsavedFiles,
  type Version,
  type Walked,
  walk,
} from "./git.ts";
import { copied, hadIn, isCopy, noteAlike, noteHad } from "./had.ts";
import { isEdit, starts, videoOf } from "./holds.ts";
import { keptIn, noteKept } from "./kept.ts";
import { beyond, carry, rename, strayClip } from "./made.ts";
import { nameIn, pictures, plays } from "./plays.ts";
import { askAgain, askOnce } from "./steps.ts";
import { type Take, taking } from "./take.ts";
import { headOf, threadDir } from "./threads.ts";
import { Told } from "./told.ts";
import { alike, apart, changedIn, hasAny, inTheWay, olderIn, touched } from "./touched.ts";

/**
 * Keeping a thread's edit as the project's (#370, #421, #441): whether a
 * thread has anything to keep, which of its versions the video is now, and
 * the keeping itself. All of it is about the videos the thread changed
 * (`touched.ts`): one it never touched is the project's, whatever is in it (#987).
 */

export type Keeping = {
  /** Keeping would change the project's edit. */
  canKeep: boolean;
  /** The thread's own edit is the project's current one, with no unsaved work in the project. */
  current: boolean;
  /**
   * The project's latest version, when the thread never had that edit: it
   * was kept from another thread since this one started from the project,
   * and keeping replaces it.
   */
  replaces?: Version;
  /**
   * Videos this thread kept before that the project has another edit of now, by their folder ("" for the
   * project's own): keeping leaves the project's, and the thread's is in its versions (#1048).
   */
  left?: string[];
  /** Videos this thread kept before that the project has none of now, named the same way: keeping doesn't bring them back. */
  gone?: string[];
  /** Clips the edit plays that the thread made again under the same name, which no version says. */
  again?: string[];
  /** Those of `again` in place of one the project got since this thread started (#1168). */
  over?: string[];
  /** Why keeping is refused though the thread has something to keep, in a sentence for the user. */
  refused?: string;
};

/**
 * A video keeping would take: its folder ("" for what's outside `videos/`), the edit files of it
 * that changed, and `out` when an earlier keep left it out.
 */
export type Takable = { folder: string; changed: string[]; out: boolean };

/** Of `names`, the pictures and other files the thread at `dir` shows, those versions will hold and don't yet. */
function untaken(dir: string, names: string[]): string[] {
  if (!names.length) return names;
  const held = new Set(must(dir, ["ls-files", "-z"]).split("\0"));
  return names.filter((name) => !held.has(name));
}

/** Those of `names`, `untaken` ones, that are the thread's own, so its next saves take them: 50 MB of them each. */
function waiting(dir: string, names = untaken(dir, pictures(dir))): string[] {
  const had = hadIn(dir);
  return names.filter((name) => !isCopy(dir, had, name));
}

/** Of the thread's `older` files and the copies it was given, by name, those the project has another in place of. */
function theirs(dir: string, main: string, own: Set<string>, older: Set<string>): string[] {
  const had = hadIn(dir);
  const copies = plays(dir, starts(dir)).flatMap(({ inside, what }) => {
    const name = nameIn(dir, inside);
    if (what === "clip" || !isCopy(dir, had, name) || !existsSync(join(main, inside))) return [];
    return same(join(dir, inside), join(main, inside)) ? [] : [name];
  });
  return [...new Set([...older, ...copies])].filter((name) => own.has(videoOf(name)));
}

/** What a caller has read already, so `keeping` doesn't ask git again (#619). */
export type Known = {
  /** The project's folder. */
  main?: string;
  /** Whether the project holds unsaved work. */
  mainDirty?: boolean;
  /** The thread's versions, as `walk` gives them. */
  walked?: Walked[];
  /** The thread's unsaved work, as `unsavedFiles` gives it. */
  files?: Unsaved[];
};

/**
 * What keeping the thread at `dir` would do, and its newest version holding the
 * project's latest saved edit, if one does: the version the video is now (#441).
 * Once the project has a version the thread hasn't, that's judged by the videos
 * the thread changed alone (#987). A thread that changed none, or only ever had what
 * the project had then, has nothing to keep (#421).
 * None while the project has unsaved work, which no version holds. Work a failed
 * save left unsaved counts: keeping saves it first. The project's history is
 * walked once, and the thread's only when an answer needs it and `known` hasn't
 * got it (#585, #619). `top` is the project's latest
 * version, the video now (#666): unsaved work in the project folder isn't in it, so
 * isn't in `against`. A picture no version has taken in yet, which git doesn't call unsaved, is
 * unsaved work too when it's the thread's own. git can't say
 * when this answer is out of date for a file no version holds (#867): `watch` is every file the
 * videos play or their pages load or name, there or not, for the caller to look at itself (#1203).
 */
export const keeping = (dir: string, dirty?: boolean, known: Known = {}): Judged =>
  askOnce(() => {
    const files = known.files ?? (dirty === undefined ? unsavedFiles(dir) : undefined);
    return judged(dir, dirty ?? !!files?.length, { ...known, files });
  });

type Judged = {
  keeping: Keeping;
  inVideo?: string;
  top?: string;
  topTime?: number;
  watch: string[];
  /** The videos keeping would take, when there's a choice to make (#1186). */
  takes?: Takable[];
};

function judged(dir: string, dirty: boolean, known: Known): Judged {
  const main = known.main ?? threadDir(dir, "");
  const away = new Set<string>();
  const loaded: string[] = [];
  const all = plays(dir, starts(dir), {
    loads: (inside) => loaded.push(inside),
    away: (paths) => {
      for (const path of paths) away.add(path);
    },
  });
  const held = pictures(dir, all);
  const wait = untaken(dir, held);
  const fresh = waiting(dir, wait);
  dirty ||= fresh.length > 0;
  // The project's versions: its latest edit, and whether the thread's latest is among them.
  const project = walk(main);
  const top = project[0]?.tree ?? "";
  let mainDirty = known.mainDirty;
  const projectDirty = () => (mainDirty ??= unsaved(main));
  let walked = known.walked;
  const log = () => (walked ??= walk(dir));
  let takes: Take | undefined;
  const take = () =>
    (takes ??= taking(dir, main, project[0]?.id ?? "", { dirty, now: known.files, wait: fresh }));
  const changed = () => take().own;
  let same: Set<string> | undefined;
  /** Whether `v` has the project's latest copy of each video the thread changed. */
  const isAlike = (v: Walked) => {
    if (!project[0]) return false;
    same ??= alike(dir, main, project[0], log(), changed());
    return same.has(v.id);
  };
  // Until the project moves on from the thread's versions, the whole edit says the same.
  const moved = () => !log().some((v) => v.id === project[0]?.id);
  const holds = (v?: Walked) => !!top && !!v && (v.tree === top || (moved() && isAlike(v)));
  // A version without the thread's video isn't one the project's video is.
  const isIt = (v: Walked) =>
    v.tree === top || (holds(v) && hasAny(dir, project[0]?.id ?? "", changed()));
  const latest = () => (walked ? (walked[0]?.id ?? "") : headOf(dir));
  const mine = dirty ? "" : latest();
  const clips = all.filter((p) => !p.page);
  const watch = [...new Set([...all.map((p) => p.inside), ...away, ...loaded])];
  const unchanged = !dirty && (!mine || project.some((v) => v.id === mine));
  const none = unchanged && !(clips.length && take().made);
  const refused =
    (none ? undefined : (inTheWay(dir, main, take().files) ?? take().refused)) ??
    strayClip(dir, main, none ? new Set() : changed(), all);
  // The video is a version whose files it has, all of them: one that's refused hasn't got them all.
  const is = refused ? (v: Walked) => v.tree === top : isIt;
  const here = top && !projectDirty() ? log().find(is)?.id : undefined;
  // Those left whose edit the project has as it is here are nobody's loss.
  const other = () =>
    none || !take().left.size || !project[0] ? [] : [...take().left].filter((v) => differ().has(v));
  const differ = () => apart(dir, main, project[0]?.id ?? "", [latest()])[0] ?? new Set();
  const [left, gone] = [[] as string[], [] as string[]];
  for (const video of other()) {
    (hasAny(dir, project[0]?.id ?? "", new Set([video])) ? left : gone).push(video);
  }
  const { again, over } = none ? { again: [], over: [] } : take();
  // Not one the project has as it is, which there's nothing to choose about.
  const choice = (): Takable[] => {
    // One video and none left out is no choice, known without asking git again (#619).
    if (take().own.size < 2 && !take().out.size) return [];
    const all = dirty || take().made || !project[0];
    return [...take().own]
      .filter((folder) => all || differ().has(folder))
      .sort()
      .map((folder) => ({
        folder,
        changed: [...take().files.keys()].filter((n) => videoOf(n) === folder && isEdit(n)),
        out: take().out.has(folder),
      }));
  };
  const offered = (takes: Takable[]) => takes.length > 1 || takes.some((t) => t.out);
  const answer = (k: Keeping) => ({
    keeping: {
      ...k,
      ...(left.length && { left }),
      ...(gone.length && { gone }),
      ...(k.canKeep && again.length && { again }),
      ...(k.canKeep && over.length && { over }),
    },
    watch,
    ...(k.canKeep && offered(choice()) && { takes: choice() }),
    ...(here && { inVideo: here }),
    ...(project[0] && { top: project[0].id, topTime: project[0].time }),
  });
  if (refused) return answer({ canKeep: false, current: false, refused });
  if (none || (!dirty && !changed().size)) return answer({ canKeep: false, current: false });
  // Unsaved work in the project isn't the thread's edit: keeping saves it, then replaces it.
  // Here the walk is made already: a project with a version and no unsaved work.
  if (!dirty && !take().made && top && !projectDirty() && holds(log()[0])) {
    return answer({ canKeep: false, current: true });
  }
  // One of the thread's own that only reads the same can play another clip by that name.
  const reads = top ? log().filter((v) => holds(v)) : [];
  const had =
    reads.some((v) => project.some((p) => p.id === v.id)) ||
    (reads.length > 0 && !isAnothers(dir, main, changed()));
  // The version a keep of this thread's made, leaving some out, isn't another's edit (#1186).
  const last = top && !had && project[0]?.id !== keptIn(dir)?.top ? project[0] : undefined;
  const replaces = last && { id: last.id, time: last.time, title: last.title };
  return answer({ canKeep: true, current: false, ...(replaces && { replaces }) });
}

/**
 * Makes the thread at `dir`'s edit of the videos it changed since its last keep (`taking`) the
 * project folder's, as a new version titled `Kept: <title>`, so the project's own edit before it can be gone
 * back to. Every other video there stays as it is (#987), and so does a source the thread
 * hasn't got (#988), or a picture the user put a newer one of in the project while the thread
 * left its own as it was (#867): the new version's title names that one. A thread with nothing
 * of its own is refused, and so is one with a change or a clip that can't be carried
 * (`inTheWay`, `strayClip`). Both folders' unsaved work is saved first; if that fails, nothing
 * is changed. `leave` names videos of the thread's, by folder, that the user doesn't want (#1186):
 * the project's stay as they are, or without them.
 */
export const keep = (dir: string, title: string, leave = new Set<string>()): string =>
  askOnce(() => keepNow(dir, title, leave));

function keepNow(dir: string, title: string, leave: Set<string>): string {
  const main = threadDir(dir, "");
  // Keeping it would only put back an edit the project has moved on from.
  const take = (dirty = false, wait: string[] = [], now?: Unsaved[]) => {
    const t = taking(dir, main, headOf(main), { dirty, wait, now, leave });
    const why = inTheWay(dir, main, t.files) ?? t.refused ?? strayClip(dir, main, t.own);
    if (why) throw new Told(why);
    return t;
  };
  const wait = waiting(dir);
  const now = unsavedFiles(dir);
  const dirty = now.length > 0 || wait.length > 0;
  if (!take(dirty, wait, now).own.size && (!dirty || leave.size)) {
    throw new Told("This thread has no edit of its own to keep.");
  }
  // Asked before anything is saved: whether the project holds another's edit that this replaces.
  const others = leave.size > 0 && !!keeping(dir).keeping.replaces;
  const before = new Map<string, string>();
  try {
    saveNow(main); // first, so its failing leaves nothing of the thread's to put back
    const mine = take(dirty, wait).own;
    rename(dir, main, mine, before);
    saveNow(dir);
    while (waiting(dir).length && saveNow(dir));
    // What the thread's pictures go over in the project is in a version first.
    const over = inPlace(main, headOf(dir), (name) => mine.has(videoOf(name)));
    if (over.length) saveNow(main, undefined, undefined, over);
  } catch (error) {
    console.error(`mockingbird: keeping: ${(error as Error).message}`);
    try {
      for (const [file, text] of before) {
        writeFileSync(`${file}.tmp`, text); // whole or not at all: the disk may be full
        renameSync(`${file}.tmp`, file);
      }
    } catch (undo) {
      console.error(`mockingbird: keeping, putting the thread back: ${(undo as Error).message}`);
      throw new Told("Your latest changes couldn't be saved.");
    }
    throw new Told("Your latest changes couldn't be saved, so nothing was changed.");
  }
  const id = must(dir, ["rev-parse", "HEAD"]).trim();
  // Asked again now it's all saved: on Windows a save can take a linked folder's files out, and
  // another process can have saved in the project where this keep had nothing to.
  askAgain();
  const { own: mine, also } = take();
  const older = olderIn(dir, headOf(main) || "root", id);
  const stay = theirs(dir, main, mine, older);
  const made: string[] = [];
  const sources: Made = new Map();
  const folders: string[] = [];
  try {
    // ponytail: the thread's edit of a video replaces the project's whole; joining two edits element by element is a later phase.
    putFiles(
      main,
      id,
      sources,
      (name) => also.has(name) || (mine.has(videoOf(name)) && !older.has(name)),
    );
    const clips = carry(dir, main, mine, made, folders);
    const some = stay.slice(0, 3).map((name) => `"${basename(name)}"`);
    const more = stay.length > 3 ? ` and ${stay.length - 3} more` : "";
    const but = stay.length ? `, with the project's newer ${some.join(" and ")}${more}` : "";
    const kept = saveNow(main, `Kept: ${title}${but}`);
    // Last, so nothing that's undone is read-only.
    readOnly(clips);
    note(dir, main, leave, !others);
    return kept ?? "Already the project's edit.";
  } catch (error) {
    // The full reason can name a path or be git's own words: it goes to the log, not the user.
    console.error(`mockingbird: keeping: ${(error as Error).message}`);
    // Only files this keep copied in are taken away; none of them was there before.
    const remove = (path: string, how: () => void) => {
      try {
        if (existsSync(path)) how();
      } catch (left) {
        // Left over, it's harmless: versions never hold it.
        console.error(`mockingbird: keeping, removing what it copied: ${(left as Error).message}`);
      }
    };
    for (const file of made) remove(file, () => rmSync(file));
    try {
      putBack(main, sources);
    } catch (undo) {
      console.error(`mockingbird: keeping, putting the project back: ${(undo as Error).message}`);
      throw new Told(
        "This edit couldn't be kept, and the project couldn't be put back as it was. Its latest version is still there to go back to.",
      );
    }
    // Last, once the project's files are back: the folders made for the copies, deepest first.
    for (const folder of folders.sort((a, b) => b.length - a.length)) {
      remove(folder, () => rmdirSync(folder));
    }
    throw new Told("This edit couldn't be kept, so nothing was changed.");
  }
}

/**
 * The videos of the thread at `dir`, by folder, that a keep left out and the project still hasn't
 * the thread's edit of (#1186): deleting the thread loses them.
 */
export function leftOut(dir: string): string[] {
  return askOnce(() => {
    const out = keptIn(dir)?.out;
    if (!out?.length) return [];
    const main = threadDir(dir, "");
    const differ = apart(dir, main, headOf(main), [headOf(dir)])[0];
    return out.filter((video) => differ?.has(video)).sort();
  });
}

/**
 * Makes each kept clip read-only, as an imported file is: threads get a link to it, and an agent
 * writing its own clip again under that name would change the kept video (#989).
 */
function readOnly(clips: string[]): void {
  for (const clip of clips) {
    try {
      chmodSync(clip, 0o444);
    } catch (error) {
      console.error(`mockingbird: keeping, making a clip read-only: ${(error as Error).message}`);
    }
  }
}

/**
 * Notes what the thread at `dir` and the project at `main` have alike now: a picture that's newer
 * in one later is told by it, and so is what the next keep takes.
 */
function note(dir: string, main: string, leave: Set<string>, ours: boolean): void {
  try {
    noteAlike(dir, main);
    const alike = beyond(dir).filter((name) => {
      const its = join(main, name);
      return existsSync(its) && same(join(dir, name), its);
    });
    noteHad(dir, Object.fromEntries(alike.map((name) => [name, copied(dir, name)])));
    const [id, now] = [headOf(dir), headOf(main)];
    const others = apart(dir, main, now, [id])[0];
    const all = touched(main, changedIn(dir, now));
    noteKept(dir, {
      id,
      out: [...new Set([...(keptIn(dir)?.out ?? []), ...leave])].filter((v) => others?.has(v)),
      ...(ours && leave.size && { top: now }),
      videos: [...all].filter((video) => !others?.has(video)),
      clips: noteOf(dir, main),
    });
  } catch (error) {
    // It's kept. Not noted, a picture counts as the thread's own.
    console.error(`mockingbird: keeping, noting what's kept: ${(error as Error).message}`);
  }
}
