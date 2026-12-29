import { existsSync, lstatSync, type Stats } from "node:fs";
import { join } from "node:path";
import {
  askAgain,
  askOnce,
  asSaved,
  git,
  type Keeping,
  type Known,
  keeping,
  linkedFolders,
  type Takable,
  Told,
  TooSlow,
  type Unsaved,
  unsaved,
  type Version,
  walk,
  within,
} from "@mockingbird/versions";
import { Refuse } from "./runs.ts";

/**
 * A thread's versions and what keeping it would do, for the page's video
 * side. Reading them takes git runs one after another, with the whole server
 * waiting, and every page asks whenever anything changes anywhere (#559).
 * They only change when the thread or its project saves a version or has
 * unsaved work, so the answer is kept until one of those does. Asking whether
 * one did is one git run for each folder, about 15 ms in all. It's made in the
 * same turn of the server as the rest of the answer, so a version saved here
 * is never half in it. Reading it afresh is two more runs (#619): one walk of
 * each folder's history, with the unsaved work those first runs said.
 */
export type History = {
  list: Version[];
  /** The thread holds changes no version has. */
  dirty: boolean;
  keeping: Keeping;
  /** The videos keeping would take, when there's a choice (#1186). */
  takes?: Takable[];
  /** The thread's version that the project's video is now, if one is. */
  inVideo?: string;
  /** The project's latest version, which the video is now: what `against` is from (#666). */
  top?: string;
  /** When `top` was saved, in seconds: footage changed since makes its pictures stale (#635). */
  topTime?: number;
  /** The files the edit plays or names: one made, changed or taken away can be news git doesn't have. */
  watch?: string[];
  /** How many versions there are, when `list` doesn't hold them all (#568). */
  count?: number;
};

/**
 * The latest version in `dir` and its unsaved work, as git says them in one run; nothing when
 * it can't. The run takes no lock, so it never stops a version the agent's engine is saving.
 */
export function state(dir: string): string | undefined {
  const status = ["status", "--porcelain=v2", "--branch", "--no-renames", "-uall", "-z"];
  const r = git(dir, ["--no-optional-locks", ...status]);
  return r.ok && r.out.includes("# branch.oid ") ? r.out : undefined;
}

/**
 * How long one git run may take when a page asks: the server answers nobody else meanwhile. It's
 * for each run, not the whole answer, so a git that's slow but keeps finishing still gets there.
 */
export const LIMIT_MS = 10_000;
/** How long a thread's versions are left alone after that, so a git that hangs can't take every turn. */
export const REST_MS = 30_000;
const SLOW =
  "This video's versions took too long to read. Nothing is lost. Try again in half a minute.";

/** Until when each thread's folder is left alone. */
const resting = new Map<string, number>();

/**
 * Reads the versions of the thread at `dir` for a page, with `LIMIT_MS` for each git run. When one
 * takes longer, the page is told so, and so is each ask in the next `REST_MS`, at once and without
 * git (#1092). The one after that reads afresh.
 */
export function reading<T>(dir: string, read: () => T): T {
  if (Date.now() < (resting.get(dir) ?? 0)) throw new Refuse(503, SLOW);
  resting.delete(dir);
  try {
    return within(LIMIT_MS, () => askOnce(read));
  } catch (error) {
    if (!(error instanceof TooSlow)) throw error;
    resting.set(dir, Date.now() + REST_MS);
    throw new Refuse(503, SLOW);
  }
}

/**
 * What `watch` are on disk in each folder, since git doesn't say: a render made again under its
 * name, or a picture a page names that's there now (#1203). `newest` is when the last of them changed.
 */
function onDisk(watch: string[] = [], dirs: (string | undefined)[]) {
  let newest = 0;
  const said = dirs.flatMap((dir) =>
    watch.map((name) => {
      let s: Stats | undefined;
      try {
        if (dir) s = lstatSync(join(dir, name), { throwIfNoEntry: false });
      } catch {
        // A page can name what can't be a file, under a file or too long: not there.
      }
      if (!s) return null;
      newest = Math.max(newest, s.ctimeMs);
      return [s.size, s.mtimeMs, s.ctimeMs];
    }),
  );
  return { said: JSON.stringify(said), newest };
}

/** `limit` is how many versions are listed, unless a call asks for more (#568). */
export function histories(limit: number, said = state) {
  // ponytail: a deleted thread's entry stays until the server stops; a few hundred bytes each.
  const kept = new Map<string, { key: string; disk: string; value: History }>();
  return (id: string, dir: string, project?: string, listed = limit): History => {
    // Everything the answer is made from: both folders' latest version and unsaved work, and
    // their linked folders, which git on Windows doesn't tell from plain ones.
    // What git couldn't say is no state to keep an answer under, so none is kept then.
    let mine: string | undefined;
    let theirs: string | undefined;
    const now = () => {
      const all = [said(dir), project ? said(project) : ""];
      [mine, theirs] = all;
      return all.includes(undefined)
        ? undefined
        : JSON.stringify([
            ...[dir, project, listed, ...all],
            ...[linkedFolders(dir), project && linkedFolders(project)],
          ]);
    };
    const key = now();
    const was = kept.get(id);
    const disk = (value: History) => onDisk(value.watch, [dir, project]);
    if (key && was?.key === key && was.disk === disk(was.value).said) return was.value;
    // What changes from here on may not be in the answer.
    const started = Date.now();
    let whole = true;
    const read = (dirty: boolean, known: Known): History => {
      const walked = walk(dir);
      let k: Pick<History, "keeping" | "takes" | "watch"> = {
        keeping: { canKeep: false, current: false },
      };
      try {
        k = keeping(dir, dirty, { ...known, walked });
      } catch (error) {
        // git couldn't say, or be started: that isn't that there's nothing to keep (#1355).
        const { syscall = "" } = error as NodeJS.ErrnoException;
        const git = error instanceof Told || syscall.includes("spawn");
        if (git && [dir, project].every((d) => d && existsSync(d))) throw error;
        // With the thread's files gone, or no project to compare with, there's nothing to keep.
        whole = false;
      }
      const list = walked.slice(0, listed).map(({ id, time, title }) => ({ id, time, title }));
      const more = list.length < listed ? undefined : walked.length;
      return { list, dirty, ...k, ...(more !== undefined && { count: more }) };
    };
    // Unsaved work as those runs said it: any entry that isn't one of their `#` headers.
    const changed = (at: string, state = ""): Unsaved[] =>
      asSaved(
        at,
        state
          .split("\0")
          .filter((l) => l && !l.startsWith("#"))
          .map((l) =>
            l.startsWith("? ")
              ? { status: "??", name: l.slice(2) }
              : { status: l.slice(2, 4), name: l.replace(/^1 (\S+ ){7}/, "") },
          ),
      );
    if (key) {
      const main = project ? { main: project, mainDirty: changed(project, theirs).length > 0 } : {};
      const files = changed(dir, mine);
      const value = read(files.length > 0, { ...main, files });
      // Kept only if git says the same again: then the agent's own engine changed nothing
      // while the answer was read, and it's of the state it's kept under. Not a refusal: what
      // clears one, a link taken away, git doesn't say. Nor one that couldn't be told whole, or
      // when a watched file changed while it was read, which what's on disk now wouldn't tell.
      if (now() === key) {
        const { said: on, newest } = disk(value);
        if (whole && !value.keeping.refused && newest <= started) {
          kept.set(id, { key, disk: on, value });
        }
        return value;
      }
    }
    // git couldn't say, or the files changed meanwhile: read afresh, and keep nothing.
    askAgain();
    return read(unsaved(dir), {});
  };
}
