import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { type Change, describe, read, type Shot, titleOf } from "@mockingbird/timeline/changes";
import { blobSteps, type RawFile, rawFile } from "./blobs.ts";
import { gitRunning, type Ps, unlock } from "./lock.ts";
import { exec, runSync, type Steps } from "./steps.ts";

export { gitRunning };

/**
 * A project folder's versions, kept in git (#370). Only the edit is
 * versioned: project files, pages and styles. Footage, assets and renders
 * are referenced by path and stay out, through `.git/info/exclude`, so
 * nothing new appears in the user's folder but `.git`. Nothing outside this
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

export function* mustSteps(dir: string, args: string[]): Steps<string> {
  const r = yield { dir, args };
  if (r.ok) return r.out;
  console.error(`mockingbird: git ${args.join(" ")} in ${dir}: ${r.err}`);
  // git's own words ride along as `cause`, for the code that must tell failures apart.
  throw new Error(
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

/** Where `ownCopySteps` moves a copy's threads, until `kept` says what to do with them. */
const aside = (dir: string) => join(dir, ".git", "mockingbird-worktrees-aside");

/**
 * Makes a copy of a project folder its own project: a new id, and none of the original's
 * threads, which the copied `.git` still listed. They're moved aside, not deleted: `kept`'s
 * `done` deletes them and its `putBack` puts them back. Returns the id.
 */
export function* ownCopySteps(dir: string): Steps<string> {
  const listed = join(dir, ".git", "worktrees");
  rmSync(aside(dir), { recursive: true, force: true }); // left by an open that stopped partway
  if (existsSync(listed)) renameSync(listed, aside(dir));
  const id = randomBytes(4).toString("hex");
  yield* mustSteps(dir, ["config", "mockingbird.id", id]);
  return id;
}

/**
 * What adding a repository that's already there as a project can change in it, kept to put
 * back if adding it fails (#642): what's staged, its settings (a copy's id), and a copy's
 * threads. `done` once it's added. Whatever can't be put back is left; it never hides why
 * the folder couldn't be added.
 */
export function kept(dir: string) {
  const files = ["index", "config"].map((name) => {
    const file = join(dir, ".git", name);
    return { file, had: existsSync(file) ? readFileSync(file) : undefined };
  });
  const tidy = (f: () => void) => {
    try {
      f();
    } catch {}
  };
  return {
    done: () => tidy(() => rmSync(aside(dir), { recursive: true, force: true })),
    putBack() {
      for (const { file, had } of files) {
        tidy(() => (had ? writeFileSync(file, had) : rmSync(file, { force: true })));
      }
      if (!existsSync(aside(dir))) return;
      const listed = join(dir, ".git", "worktrees");
      tidy(() => rmSync(listed, { recursive: true, force: true }));
      tidy(() => renameSync(aside(dir), listed));
    },
  };
}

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

/**
 * What changed in one file, given its text before and after (undefined where it isn't there):
 * a project file's changes in words, any other file by name. Always at least one line. A
 * change's frames name their source from the project folder, wherever under it the file is.
 * `changes` and `changesMany` both say it this way, so the two can't drift apart.
 */
export function fileChanges(status: string, name: string, before?: string, after?: string) {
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
  return [{ text: `${called(name, !!isProject)} ${done}` }];
}

/**
 * What changed in the project from version `from` to `to` ("root" is before
 * the first, "" is what's about to be saved), in `fileChanges`' words.
 */
export function changes(dir: string, from: string, to: string): Change[] {
  const a = from === "root" ? EMPTY_TREE : checkId(from);
  const args = to
    ? ["diff", "--name-status", "--no-renames", a, checkId(to)]
    : ["diff", "--cached", "--name-status", "--no-renames", a];
  return must(dir, args)
    .trim()
    .split("\n")
    .filter(Boolean)
    .flatMap((line) => {
      const [status = "", name = ""] = line.split("\t");
      return fileChanges(status, name, show(dir, a, name), show(dir, to, name));
    });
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
 * one `cat-file` for the blobs' text (#619). Empty when nothing is.
 */
function* staged(dir: string): Steps<Change[]> {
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
  const text = yield* blobSteps(dir, [
    ...new Set(files.flatMap((f) => [f.was, f.now]).filter(Boolean)),
  ]);
  return files.flatMap((f) => fileChanges(f.status, f.name, text.get(f.was), text.get(f.now)));
}

function* save(top: string, note?: string): Steps<string | undefined> {
  yield* mustSteps(top, ["add", "-A"]);
  const list = yield* staged(top);
  if (!list.length) return; // nothing to save
  // A title's words can hold a control character, and a version's note can't (#428).
  const title = plainText(note ?? titleOf(list));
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

/** Whether `dir` holds changes no version has: a save that failed, or a file changed outside mockingbird. */
export function unsaved(dir: string): boolean {
  // No index refresh written back, so no `index.lock` taken under a version being saved (#585).
  const r = git(dir, ["--no-optional-locks", "status", "--porcelain"]);
  return r.ok && r.out.trim() !== "";
}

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

/**
 * Puts the project back as it was at version `id`, as a new version, so
 * nothing in between is lost. What's unsaved is saved first; if that fails,
 * nothing is changed. Throws only sentences for the user.
 */
export function goBack(dir: string, id: string): string {
  checkId(id);
  const top = projectOf(dir);
  if (!top) throw new Error("This folder isn't a project.");
  // The full reason can name a path or be git's own words: it goes to the log, not the user.
  const log = (error: unknown) =>
    console.error(`mockingbird: going back: ${(error as Error).message}`);
  try {
    saveNow(top);
  } catch (error) {
    log(error);
    throw new Error("Your latest changes couldn't be saved, so nothing was changed.");
  }
  try {
    // Going back to a version that was itself a going back names what it went back to once.
    const title = must(top, ["log", "-1", "--format=%s", id])
      .trim()
      .replace(/^(Went back to: )+/, "");
    must(top, ["restore", `--source=${id}`, "--staged", "--worktree", "--", "."]);
    return saveNow(top, `Went back to: ${title}`) ?? "Already at that version.";
  } catch (error) {
    log(error);
    // Everything was saved just above, so putting the latest version back loses nothing.
    try {
      must(top, ["restore", "--source=HEAD", "--staged", "--worktree", "--", "."]);
    } catch (undo) {
      log(undo);
      throw new Error(
        "That version couldn't be brought back, and the project couldn't be put back as it was. Its latest version is still there to go back to.",
      );
    }
    throw new Error("That version couldn't be brought back, so nothing was changed.");
  }
}
