import { existsSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { type Change, describe, read, type Shot, titleOf } from "@mockingbird/timeline/changes";
import { blobSteps, type RawFile, rawFile } from "./blobs.ts";
import { hidden, hideHidden, leaving, linked, linkedFolders, sources } from "./holds.ts";
import { gitRunning, type Ps, unlock } from "./lock.ts";
import { exec, runSync, type Steps } from "./steps.ts";
import { Told } from "./told.ts";

export { gitRunning };

/**
 * A project folder's versions, kept in git (#370). Only the edit and the
 * source of what's made for it are versioned (`holds.ts`). Footage, assets
 * and renders are referenced by path and stay out, so nothing new appears in the user's folder but `.git`. Nothing outside this
 * package needs to know it's git.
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

export const setting = (dir: string, key: string) => runSync(settingSteps(dir, key));

export function* settingSteps(dir: string, key: string): Steps<string> {
  return (yield { dir, args: ["config", "--get", key] }).out.trim();
}

/**
 * The top folder of the mockingbird project `dir` is in (the project folder
 * itself, or a thread's), or undefined when it isn't in one. A folder in
 * someone's own repository is never a project.
 */
export const projectOf = (dir: string) => runSync(projectOfSteps(dir));

export function* projectOfSteps(dir: string): Steps<string | undefined> {
  if (!Bun.which("git") || !existsSync(dir)) return;
  const top = yield { dir, args: ["rev-parse", "--show-toplevel"] };
  if (!top.ok) return;
  return yield* projectAt(realpathSync.native(top.out.trim()));
}

/** `folder`, a repository's top, when it's a project. */
export function* projectAt(folder: string): Steps<string | undefined> {
  return (yield* settingSteps(folder, "mockingbird.project")) === "true" ? folder : undefined;
}

/** The id a project got when it was made: what `workspace.db` and its threads' folder know it by. */
export const projectIdSteps = (dir: string) => settingSteps(dir, "mockingbird.id");
export const projectId = (dir: string) => runSync(projectIdSteps(dir));

/** A file's text at `rev` ("" for what's about to be saved), or undefined if it isn't there. */
function show(dir: string, rev: string, name: string): string | undefined {
  const r = git(dir, ["show", `${rev}:${name}`]);
  return r.ok ? r.out : undefined;
}

const ID = /^[0-9a-f]{4,40}$/;

export function checkId(id: string): string {
  if (!ID.test(id)) throw new Error(`${JSON.stringify(id)} isn't a version.`);
  return id;
}

/**
 * A file as the user knows it, never by its path or name (#405): a video's project file by its
 * folder's name, its look, a graphic's page or a style by what it is, with the video it's in.
 */
function called(name: string, isProject: boolean): string {
  const folder = dirname(name) === "." ? "" : basename(dirname(name));
  if (isProject) return folder ? `Video ${folder}` : "The video";
  const file = basename(name);
  const what = /(^|\.)look\.[cm]?[jt]s$/.test(file)
    ? "The look"
    : file.endsWith(".html")
      ? "A graphic"
      : file.endsWith(".css")
        ? "A style"
        : "A file";
  return folder ? `${what} of video ${folder}` : what;
}

/** Whether a file's text says what changed in it. Any other is said by name, so it's never read. */
export const isText = (name: string) => name.endsWith(".json");

/**
 * What changed in one file, given its text before and after (undefined where it isn't there):
 * a project file's changes in words, any other file by name. At least one line, but for a hidden file. A
 * change's frames name their source from the project folder, wherever under it the file is.
 * A hidden file says nothing: versions from before it was left out can hold one, and it
 * leaving them isn't the user's change. Only a .json's text is read, so only it needs giving.
 * `changes` and `changesMany` both say it this way, so the two can't drift apart.
 */
export function fileChanges(
  status: string,
  name: string,
  before?: string,
  after?: string,
): Change[] {
  if (hidden(name)) return [];
  const was = read(before);
  const now = read(after);
  const isProject = (was || before === undefined) && (now || after === undefined) && (was || now);
  // A clip's path is from its project file's folder; a caller has only the project's.
  const here = (s?: Shot) =>
    s && { ...s, path: isAbsolute(s.path) ? s.path : join(dirname(name), s.path) };
  const said = isProject
    ? describe(was, now, dirname(name).replace(/^\.$/, "")).map((c) => ({
        ...c,
        ...{ before: here(c.before), after: here(c.after), file: name },
      }))
    : [];
  // A change with no wording (a reformatted file, a field describe doesn't know) is still a change.
  if (said.length) return said;
  // A project file that stopped reading as one, or reads as one again (#568).
  const broke = name.endsWith(".json") && before !== undefined && after !== undefined;
  if (broke && !was !== !now) {
    return [{ text: `The project file was ${was ? "damaged" : "repaired"}`, file: name }];
  }
  const done = status === "A" ? "added" : status === "D" ? "removed" : "changed";
  // Not in `what`, which a version's title is counted from: it says the file by name (#686).
  return [{ text: `${called(name, !!isProject)} ${done}`, status: done }];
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
  return statuses(must(dir, to ? [...args, checkId(to)] : args)).flatMap(({ status, name }) => {
    if (!only(name, status)) return [];
    if (!isText(name)) return fileChanges(status, name);
    return fileChanges(status, name, show(dir, a, name), show(dir, to, name));
  });
}

/** Each file `--name-status -z` lists, a status and then a name, which git gives unquoted only so. */
export function statuses(out: string): { status: string; name: string }[] {
  const said = out.split("\0").filter(Boolean);
  return said.flatMap((status, i) => (i % 2 ? [] : { status, name: said[i + 1] ?? "" }));
}

/** Saves a version of whatever changed, and returns its title; undefined when nothing did. Throws if it can't. */
export const saveNow = (dir: string, note?: string, ps?: Ps) => runSync(saveSteps(dir, note, ps));

export function* saveSteps(dir: string, note?: string, ps?: Ps): Steps<string | undefined> {
  const top = yield* projectOfSteps(dir);
  if (!top) return;
  try {
    return yield* save(top, note);
  } catch (error) {
    if (!String((error as Error).cause).includes("index.lock")) throw error;
    const lock = (yield { dir: top, args: ["rev-parse", "--git-path", "index.lock"] }).out.trim();
    if (!unlock(resolve(top, lock), ps)) throw error;
    return yield* save(top, note);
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
  return files.flatMap((f) => fileChanges(f.status, f.name, text.get(f.was), text.get(f.now)));
}

/** Takes `names` out of the next version, and leaves them on disk. */
function* takeOut(top: string, names: string[]): Steps<void> {
  if (!names.length) return;
  yield* mustSteps(top, ["update-index", "-z", "--force-remove", "--stdin"], names.join("\0"));
}

/** Puts what a version holds, and nothing else, in the next one (`holds.ts`). */
function* stage(top: string): Steps<void> {
  hideHidden(top);
  // What the latest version holds, and what `add` would take.
  const list = yield* mustSteps(top, ["ls-files", "-z", "-c", "-o", "--exclude-standard"]);
  const names = list.split("\0").filter(Boolean);
  const over = linked(top);
  const away = names.filter(over).map((n) => n.replace(/\/$/, ""));
  yield* takeOut(top, [...leaving(top, names), ...away]);
  yield* mustSteps(top, ["add", "-A"]);
  yield* takeOut(top, away); // git took them again where it walks into a linked folder
  const found = sources(top);
  if (!found.length) return;
  if (yield* addSources(top, found)) return;
  // One source git refuses keeps them all out, so each on its own: only that one is left out.
  if (found.length > 1) for (const name of found) yield* addSources(top, [name]);
}

/**
 * Adds `names`, which git's exclude file keeps out of `add -A`, and says whether git took them.
 * `add`, not `update-index`: where the disk takes two letter cases for one name, only `add`
 * does too, and a renamed source would be held under both and lost with one (#988). A source
 * that can't be added mustn't stop the edit being saved; a lock is `saveSteps`' to clear.
 */
function* addSources(top: string, names: string[]): Steps<boolean> {
  const from = ["--pathspec-from-file=-", "--pathspec-file-nul"];
  const args = ["--literal-pathspecs", "add", "-f", ...from];
  try {
    yield* mustSteps(top, args, names.join("\0"));
    return true;
  } catch (error) {
    if (String((error as Error).cause).includes("index.lock")) throw error;
    return false;
  }
}

function* save(top: string, note?: string): Steps<string | undefined> {
  yield* stage(top);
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
 * letters for how (`asSaved`); undefined when git can't say.
 */
export function unsavedFiles(dir: string): Unsaved[] | undefined {
  // No index refresh written back, so no `index.lock` taken under a version being saved (#585).
  const args = ["--no-optional-locks", "status", "--porcelain", "--no-renames", "-uall", "-z"];
  const r = git(dir, args);
  if (!r.ok) return;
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
  const tracked = git(dir, ["ls-files", "-z"]).out.split("\0");
  const gone = new Set(tracked.filter((name) => name && over(name)));
  const rest = kept.filter((f) => !gone.has(f.name));
  return [...rest, ...[...gone].map((name) => ({ status: " D", name }))];
}

/** Whether `dir` holds changes no version has: a save that failed, or a file changed outside mockingbird. */
export const unsaved = (dir: string): boolean => !!unsavedFiles(dir)?.length;

export type Version = { id: string; time: number; title: string };

/** A version with the tree of files it holds. */
export type Walked = Version & { tree: string };

/** The versions of the project or thread at `dir`, newest first, with their trees: one `git log`. */
export function walk(dir: string, limit?: number): Walked[] {
  const n = limit ? ["-n", String(limit)] : [];
  const log = git(dir, ["log", ...n, "--format=%H%x09%T%x09%ct%x09%s"]);
  if (!log.ok) return []; // nothing saved yet
  return log.out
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
