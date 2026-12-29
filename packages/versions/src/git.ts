import { existsSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { type Change, titleOf } from "@mockingbird/timeline/changes";
import { blobSteps, type RawFile, rawFile } from "./blobs.ts";
import { hadIn, isCopy } from "./had.ts";
import { gitFolder, hideHidden, leaving, linked, linkedFolders, sources } from "./holds.ts";
import { markedTop } from "./in-git.ts";
import { gitRunning, type Ps, unlock } from "./lock.ts";
import { pictures, thisTime } from "./plays.ts";
import { missingGit } from "./program.ts";
import { counted, fileChanges, isText, statusOf } from "./said.ts";
import { complaints, exec, runSync, type Steps, TooSlow } from "./steps.ts";
import { NoGit, Told, unreadable } from "./told.ts";

export { gitRunning };

/**
 * A project folder's versions, kept in git (#370). Only the edit, the source of what's made for
 * it (`holds.ts`) and the pictures and other files its pages show (`pictures`, #867) are
 * versioned. Footage, assets and renders are referenced by path and stay out, so nothing new
 * appears in the user's folder but `.git`. Nothing outside this package needs to know it's git.
 */

/** git's empty tree: what "before" is for a first version. */
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

/** Text without control characters, which a paste can carry and a version's note can't (#428). */
// biome-ignore lint/suspicious/noControlCharactersInRegex: taking them out is the point.
export const plainText = (text: string) => text.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "");

/** git in `dir`, as `exec` runs it. */
export const git = (dir: string, args: string[]) => exec({ dir, args });

/** `git`, throwing when it fails. What git said can hold a path: it goes to the log, never the user (#459). */
export const must = (dir: string, args: string[]) => runSync(mustSteps(dir, args));

export function* mustSteps(dir: string, args: string[], stdin?: string): Steps<string> {
  const r = yield { dir, args, stdin };
  if (r.ok) return r.out;
  console.error(`mockingbird: git ${args.join(" ")} in ${dir}: ${r.err}`);
  // git's own words ride along as `cause`, for the code that must tell failures apart.
  throw new Told(
    "mockingbird couldn't keep versions there. Run `mockingbird doctor` to see what's missing.",
    { cause: r.err },
  );
}

/** The setting `key` of the project at `dir`, "" when it has none. Throws a `Told` when git can't say (#1355). */
export const setting = (dir: string, key: string) => runSync(settingSteps(dir, key));

export function* settingSteps(dir: string, key: string): Steps<string> {
  const r = yield { dir, args: ["config", "--get", key] };
  if (!r.ok && !r.no) throw unreadable(dir, r.err);
  return r.out.trim();
}

/**
 * The top folder of the mockingbird project `dir` is in (the project folder
 * itself, or a thread's), or undefined when it isn't in one. A folder in
 * someone's own repository is never a project. Throws a `Told` when git can't say and the folder
 * has a project's mark (#1355): with that read as no project, its unsaved work wasn't saved, and
 * going back wrote over it.
 */
export const projectOf = (dir: string) => runSync(projectOfSteps(dir));

export function* projectOfSteps(dir: string): Steps<string | undefined> {
  if (!existsSync(dir)) return;
  const missing = missingGit();
  if (missing) {
    // An edit to a video in no project needs no git (#1361).
    if (markedTop(dir)) throw new NoGit(missing);
    return;
  }
  const top = yield { dir, args: ["rev-parse", "--show-toplevel"] };
  if (top.ok) return yield* projectAt(realpathSync.native(top.out.trim()));
  if (markedTop(dir)) throw unreadable(dir, top.err);
}

/** `folder`, a repository's top, when it's a project. */
export function* projectAt(folder: string): Steps<string | undefined> {
  const mark = yield { dir: folder, args: ["config", "--get", "mockingbird.project"] };
  if (mark.out.trim() === "true") return folder;
  if (!mark.ok && !mark.no && markedTop(folder)) throw unreadable(folder, mark.err);
}

/** The id a project got when it was made: what `workspace.db` and its threads' folder know it by. */
export const projectIdSteps = (dir: string) => settingSteps(dir, "mockingbird.id");
export const projectId = (dir: string) => runSync(projectIdSteps(dir));

/** A file's text at `rev` ("" for what's about to be saved), which has it. */
const show = (dir: string, rev: string, name: string) => must(dir, ["show", `${rev}:${name}`]);

const ID = /^[0-9a-f]{4,40}$/;

export function checkId(id: string): string {
  if (!ID.test(id)) throw new Error(`${JSON.stringify(id)} isn't a version.`);
  return id;
}

/**
 * What changed in the project from version `from` to `to` ("root" is before
 * the first, "" is what's about to be saved), in `fileChanges`' words. `only` says which
 * files to tell of; all of them unless given.
 */
export function changes(
  dir: string,
  from: string,
  to: string,
  only: (name: string, status: string) => boolean = () => true,
): Change[] {
  const a = from === "root" ? EMPTY_TREE : checkId(from);
  const args = ["diff", ...(to ? [] : ["--cached"]), "--name-status", "-z", "--no-renames", a];
  const files = statuses(must(dir, to ? [...args, checkId(to)] : args));
  return counted(
    files.flatMap(({ status, name }) => {
      if (!only(name, status)) return [];
      if (!isText(name)) return fileChanges(statusOf(dir, status, name), name);
      // Only an added file isn't there before, and only a deleted one after: any other that can't
      // be read isn't "a file changed" (#1355).
      const was = status === "A" ? undefined : show(dir, a, name);
      return fileChanges(status, name, was, status === "D" ? undefined : show(dir, to, name));
    }),
  );
}

/** Each file `--name-status -z` lists, a status and then a name, which git gives unquoted only so. */
export function statuses(out: string): { status: string; name: string }[] {
  const said = out.split("\0").filter(Boolean);
  return said.flatMap((status, i) => (i % 2 ? [] : { status, name: said[i + 1] ?? "" }));
}

/**
 * Saves a version of whatever changed, and returns its title; undefined when nothing did. Throws
 * if it can't. `also` names files to take in that no version would: ones about to be replaced.
 */
export const saveNow = (dir: string, note?: string, ps?: Ps, also?: string[]) =>
  runSync(saveSteps(dir, note, ps, also));

export function* saveSteps(
  dir: string,
  note?: string,
  ps?: Ps,
  also: string[] = [],
): Steps<string | undefined> {
  const top = yield* projectOfSteps(dir);
  if (!top) return;
  try {
    return yield* save(top, note, also);
  } catch (error) {
    if (!String((error as Error).cause).includes("index.lock")) throw error;
    const lock = yield* mustSteps(top, ["rev-parse", "--git-path", "index.lock"]);
    if (!unlock(resolve(top, lock.trim()), ps)) throw error;
    return yield* save(top, note, also);
  }
}

/**
 * What's about to be saved, in `fileChanges`' words: one `diff` for the files and their blobs,
 * one `cat-file` for the project files' text (#619). Undefined when nothing is.
 */
function* staged(dir: string): Steps<Change[] | undefined> {
  // Against the latest version, or against nothing before the first.
  const tokens = (yield* mustSteps(dir, [
    "diff",
    "--cached",
    "--raw",
    "-z",
    "--no-renames",
    "--no-abbrev",
  ])).split("\0");
  const files: RawFile[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i] ?? "";
    if (t.startsWith(":")) files.push(rawFile(t, tokens[++i] ?? ""));
  }
  if (!files.length) return;
  const read = files.filter((f) => isText(f.name)).flatMap((f) => [f.was, f.now]);
  const text = yield* blobSteps(dir, [...new Set(read.filter(Boolean))]);
  return counted(
    files.flatMap((f) =>
      fileChanges(statusOf(dir, f.status, f.name), f.name, text.get(f.was), text.get(f.now)),
    ),
  );
}

/** Takes `names` out of the next version, and leaves them on disk. */
function* takeOut(top: string, names: string[]): Steps<void> {
  if (!names.length) return;
  yield* mustSteps(top, ["update-index", "-z", "--force-remove", "--stdin"], names.join("\0"));
}

/** Puts what a version holds, and nothing else, in the next one (`holds.ts`). */
function* stage(top: string, also: string[]): Steps<void> {
  hideHidden(top);
  // What the latest version holds, and what `add` would take.
  const list = yield* mustSteps(top, ["ls-files", "-z", "-c", "-o", "--exclude-standard"]);
  const names = list.split("\0").filter(Boolean);
  const over = linked(top);
  const away = names.filter(over).map((n) => n.replace(/\/$/, ""));
  yield* takeOut(top, [...leaving(top, names), ...away]);
  // Pictures and video hardly get smaller, and trying took three times as long as the rest.
  const quick = ["-c", "core.compression=0"];
  const [held, had, shown] = [new Set(names), hadIn(top), pictures(top)];
  yield* addEach(
    top,
    shown.filter((name) => held.has(name)),
    quick,
  );
  yield* mustSteps(top, ["add", "-A"]);
  yield* takeOut(top, away); // git took them again where it walks into a linked folder
  yield* addEach(top, sources(top));
  // Not a copy of the project's picture that the thread hasn't changed: that's no work of its own.
  const fresh = shown.filter((name) => !held.has(name) && !isCopy(top, had, name));
  yield* addEach(top, [...new Set([...also, ...thisTime(top, fresh)])], quick);
}

/** Adds `names`. One git refuses keeps them all out, so then each on its own: only that one is left out. */
function* addEach(top: string, names: string[], how: string[] = []): Steps<void> {
  if (!names.length || (yield* addSources(top, names, how))) return;
  if (names.length > 1) for (const name of names) yield* addSources(top, [name], how);
}

/**
 * Adds `names`, which git's exclude file keeps out of `add -A`, and says whether git took them.
 * `add`, not `update-index`: where the disk takes two letter cases for one name, only `add`
 * does too, and a renamed source would be held under both and lost with one (#988). A source
 * that can't be added mustn't stop the edit being saved; a lock is `saveSteps`' to clear.
 */
function* addSources(top: string, names: string[], how: string[]): Steps<boolean> {
  const from = ["--pathspec-from-file=-", "--pathspec-file-nul"];
  const args = [...how, "--literal-pathspecs", "add", "-f", ...from];
  try {
    yield* mustSteps(top, args, names.join("\0"));
    return true;
  } catch (error) {
    if (String((error as Error).cause).includes("index.lock")) throw error;
    return false;
  }
}

function* save(top: string, note?: string, also: string[] = []): Steps<string | undefined> {
  yield* stage(top, also);
  const list = yield* staged(top);
  if (!list) return; // nothing to save
  // A title's words can hold a control character, and a version's note can't (#428).
  const said = list.length ? titleOf(list) : "Hidden files left out of the versions";
  const title = plainText(note ?? said);
  const body = plainText(list.map((c) => `- ${c.text}`).join("\n"));
  yield* mustSteps(top, ["commit", "-q", "--no-verify", "-m", title, "-m", body]);
  return title;
}

/**
 * `saveNow` for an edit that has already been written: never throws, since
 * a version that couldn't be saved mustn't fail the edit ("degrade, don't
 * break"). A folder that isn't a project is left alone.
 */
export function saveVersion(dir: string, note?: string): string | undefined {
  try {
    return saveNow(dir, note);
  } catch (error) {
    console.error(`mockingbird: this version wasn't saved: ${(error as Error).message}`);
    return;
  }
}

/** A file with changes no version has, and git's two letters for how. */
export type Unsaved = { status: string; name: string };

/**
 * The files in the project or thread at `dir` whose changes no version has, each with git's two
 * letters for how (`asSaved`). None when the folder is `gone`; throws a `Told` when git can't say,
 * or a keep would say there's nothing to keep (#1355).
 */
export function unsavedFiles(dir: string): Unsaved[] {
  // No index refresh written back, so no `index.lock` taken under a version being saved (#585).
  const args = ["--no-optional-locks", "status", "--porcelain", "--no-renames", "-uall", "-z"];
  const r = git(dir, args);
  if (!r.ok && !gone(dir)) throw unreadable(dir, r.err);
  // Each entry is two letters and a space before its path.
  const all = r.out.split("\0").filter(Boolean);
  return asSaved(
    dir,
    all.map((l) => ({ status: l.slice(0, 2), name: l.slice(3) })),
  );
}

/**
 * `said`, git's word on what's unsaved in `dir`, put right for what's reached through a linked
 * folder: git on Windows walks into one, and takes its files for the project's own. A new file
 * there isn't unsaved: no save would take it, so it would be for ever. One a version has is gone,
 * whatever git says of it: the next save takes it out. One more git run, but only with such a
 * folder on disk (#619).
 */
export function asSaved(dir: string, said: Unsaved[]): Unsaved[] {
  const over = linked(dir);
  const kept = said.filter((f) => f.status !== "??" || !over(f.name));
  if (!linkedFolders(dir).length) return kept;
  const tracked = must(dir, ["ls-files", "-z"]).split("\0");
  const away = new Set(tracked.filter((name) => name && over(name)));
  const rest = kept.filter((f) => !away.has(f.name));
  return [...rest, ...[...away].map((name) => ({ status: " D", name }))];
}

/** Whether `dir` holds changes no version has: a save that failed, or a file changed outside mockingbird. */
export const unsaved = (dir: string): boolean => unsavedFiles(dir).length > 0;

export type Version = { id: string; time: number; title: string };

/** A version with the tree of files it holds. */
export type Walked = Version & { tree: string };

/**
 * Whether the project `dir` is in has no version yet, asked once git has said it finds none
 * (#1355): every other reason has to be told as one. Not `rev-parse --verify HEAD`, which says as
 * little of a branch file a power cut emptied: this lists no branch and warns of a broken one. A
 * log of saves with no branch is of one that was lost.
 */
export function* nothingSaved(dir: string): Steps<boolean> {
  const r = yield { dir, args: ["for-each-ref", "--count=1", "refs/heads"] };
  const broken = complaints(r.err).length > 0 || /^warning: .*\bbroken\b/m.test(r.err);
  if (!r.ok || r.out || broken) return false;
  return (yield { dir, args: ["reflog", "exists", "HEAD"] }).no;
}

/** Whether `dir`, or the project a thread there is of, was moved or deleted: whoever shows its versions says that (#415, #568). */
function gone(dir: string): boolean {
  if (!existsSync(dir)) return true;
  try {
    const own = gitFolder(dir); // a thread's is `<project>/.git/worktrees/<name>`
    return own !== join(dir, ".git") && !existsSync(resolve(own, "..", "..", ".."));
  } catch {
    return false;
  }
}

/**
 * The versions of the project or thread at `dir`, newest first, with their trees: one `git log`.
 * None before the first is saved, or when the folder is `gone`; throws a `Told` when git can't say.
 */
export function walk(dir: string, limit?: number): Walked[] {
  const n = limit ? ["-n", String(limit)] : [];
  let out: string;
  try {
    const log = git(dir, ["log", ...n, "--format=%H%x09%T%x09%ct%x09%s"]);
    if (!log.ok && !gone(dir) && !runSync(nothingSaved(dir))) throw new Error(log.err);
    out = log.out;
  } catch (error) {
    if (error instanceof TooSlow) throw error;
    throw unreadable(dir, error);
  }
  return out
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((l) => {
      const [id = "", tree = "", time = "0", ...title] = l.split("\t");
      return { id, tree, time: Number(time), title: title.join("\t") };
    });
}

/** The versions of the project or thread at `dir`, newest first. */
export const versions = (dir: string, limit = 200): Version[] =>
  walk(dir, limit).map(({ id, time, title }) => ({ id, time, title }));
