import { existsSync, renameSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { must, mustSteps, saveNow, unsaved, type Version, type Walked, walk } from "./git.ts";
import { carry, rename } from "./made.ts";
import { runSync } from "./steps.ts";
import { headOf, threadDir } from "./threads.ts";
import { touched, videoOf, videosIn } from "./touched.ts";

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
};

/** What a caller has read already, so `keeping` doesn't ask git again (#619). */
export type Known = {
  /** The project's folder. */
  main?: string;
  /** Whether the project holds unsaved work. */
  mainDirty?: boolean;
  /** The thread's versions, as `walk` gives them. */
  walked?: Walked[];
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
 * isn't in `against`.
 */
export function keeping(
  dir: string,
  dirty = unsaved(dir),
  known: Known = {},
): { keeping: Keeping; inVideo?: string; top?: string; topTime?: number } {
  const main = known.main ?? threadDir(dir, "");
  // The project's versions: its latest edit, and whether the thread's latest is among them.
  const project = walk(main);
  const top = project[0]?.tree ?? "";
  let mainDirty = known.mainDirty;
  const projectDirty = () => (mainDirty ??= unsaved(main));
  let walked = known.walked;
  const log = () => (walked ??= walk(dir));
  let own: Set<string> | undefined;
  const changed = () => (own ??= touched(dir, project[0]?.id ?? "", dirty));
  let read: ReturnType<typeof videosIn> | undefined;
  /** Whether `v` has the project's latest copy of each video the thread changed; `some` if it has any of them. */
  const alike = (v: Walked, some = false) => {
    read ??= videosIn(dir, [project[0]?.id ?? "", ...log().map((x) => x.id)]);
    const [mine, theirs] = [read.get(v.id), read.get(project[0]?.id ?? "")];
    const all = [...changed()];
    return (
      all.length > 0 &&
      all.every((f) => mine?.get(f) === theirs?.get(f)) &&
      (!some || all.some((f) => mine?.has(f)))
    );
  };
  // Until the project moves on from the thread's versions, the whole edit says the same.
  const moved = () => !log().some((v) => v.id === project[0]?.id);
  const holds = (v?: Walked, some = false) =>
    !!top && !!v && (v.tree === top || (moved() && alike(v, some)));
  // A version without the thread's video isn't one the project's video is.
  const here = top && !projectDirty() ? log().find((v) => holds(v, true))?.id : undefined;
  const answer = (k: Keeping) => ({
    keeping: k,
    ...(here && { inVideo: here }),
    ...(project[0] && { top: project[0].id, topTime: project[0].time }),
  });
  const latest = () => (walked ? (walked[0]?.id ?? "") : headOf(dir));
  const mine = dirty ? "" : latest();
  const nothing = !dirty && (!mine || project.some((v) => v.id === mine) || !changed().size);
  if (nothing) return answer({ canKeep: false, current: false });
  // Unsaved work in the project isn't the thread's edit: keeping saves it, then replaces it.
  // Here the walk is made already: a project with a version and no unsaved work.
  if (!dirty && top && !projectDirty() && holds(log()[0])) {
    return answer({ canKeep: false, current: true });
  }
  const last = top && !log().some((v) => holds(v)) ? project[0] : undefined;
  const replaces = last && { id: last.id, time: last.time, title: last.title };
  return answer({ canKeep: true, current: false, ...(replaces && { replaces }) });
}

/**
 * Makes the thread at `dir`'s edit of the videos it changed the project folder's, as a new
 * version titled `Kept: <title>`, so the project's own edit before it can be gone
 * back to. Every other video there stays as it is (#987). A thread with nothing of its own is
 * refused. Both folders' unsaved work is saved first; if that fails, nothing is changed.
 */
export function keep(dir: string, title: string): string {
  const main = threadDir(dir, "");
  // Keeping it would only put back an edit the project has moved on from.
  const own = (dirty = false) => touched(dir, headOf(main), dirty);
  const dirty = unsaved(dir);
  if (!dirty && !own().size) {
    throw new Error("This thread has no edit of its own to keep.");
  }
  const before = new Map<string, string>();
  try {
    saveNow(main); // first, so its failing leaves nothing of the thread's to put back
    const mine = own(dirty);
    rename(dir, main, mine, before);
    saveNow(dir);
  } catch (error) {
    console.error(`mockingbird: keeping: ${(error as Error).message}`);
    try {
      for (const [file, text] of before) {
        writeFileSync(`${file}.tmp`, text); // whole or not at all: the disk may be full
        renameSync(`${file}.tmp`, file);
      }
    } catch (undo) {
      console.error(`mockingbird: keeping, putting the thread back: ${(undo as Error).message}`);
      throw new Error("Your latest changes couldn't be saved.");
    }
    throw new Error("Your latest changes couldn't be saved, so nothing was changed.");
  }
  const id = must(dir, ["rev-parse", "HEAD"]).trim();
  const made: string[] = [];
  const folders: string[] = [];
  try {
    // ponytail: the thread's edit of a video replaces the project's whole; joining two edits element by element is a later phase.
    const mine = own();
    const files = [
      ["ls-files", "-z"],
      ["ls-tree", "-r", "-z", "--name-only", id],
    ].flatMap((args) => must(main, args).split("\0").filter(Boolean));
    const names = [...new Set(files)].filter((name) => mine.has(videoOf(name)));
    // The names are exact, and too many for a command line.
    const from = ["--pathspec-from-file=-", "--pathspec-file-nul"];
    const args = ["restore", `--source=${id}`, "--staged", "--worktree", ...from];
    if (names.length) {
      runSync(mustSteps(main, ["--literal-pathspecs", ...args], names.join("\0")));
    }
    carry(dir, main, mine, made, folders);
    return saveNow(main, `Kept: ${title}`) ?? "Already the project's edit.";
  } catch (error) {
    // The full reason can name a path or be git's own words: it goes to the log, not the user.
    console.error(`mockingbird: keeping: ${(error as Error).message}`);
    // The project's edit was saved just above, so putting it back loses nothing (#428).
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
      must(main, ["restore", "--source=HEAD", "--staged", "--worktree", "--", "."]);
    } catch (undo) {
      console.error(`mockingbird: keeping, putting the project back: ${(undo as Error).message}`);
      throw new Error(
        "This edit couldn't be kept, and the project couldn't be put back as it was. Its latest version is still there to go back to.",
      );
    }
    // Last, once the project's files are back: the folders made for the copies, deepest first.
    for (const folder of folders.sort((a, b) => b.length - a.length)) {
      remove(folder, () => rmdirSync(folder));
    }
    throw new Error("This edit couldn't be kept, so nothing was changed.");
  }
}
