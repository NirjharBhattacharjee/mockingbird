import { Database } from "bun:sqlite";
import { randomBytes } from "node:crypto";
import { existsSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { type Change, describe, read, type Shot, titleOf } from "@mockingbird/timeline/changes";

/**
 * A project folder's versions, kept in git (#370). Only the edit is
 * versioned: project files, pages and styles. Footage, assets and renders
 * are referenced by path and stay out, through `.git/info/exclude`, so
 * nothing new appears in the user's folder but `.git`. Nothing outside this
 * package needs to know it's git.
 */

/** git's empty tree: what "before" is for a first version. */
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

const EXCLUDE = `# Written by mockingbird: version the edit (project files, pages, styles), never footage, assets or renders.
*
!*/
!*.json
!*.html
!*.css
!*.js
/footage/
/assets/
/renders/
`;

/** Text without control characters, which a paste can carry and a version's note can't (#428). */
// biome-ignore lint/suspicious/noControlCharactersInRegex: taking them out is the point.
export const plainText = (text: string) => text.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "");

export type Run = { ok: boolean; out: string; err: string };

/**
 * git in `dir`. Arguments go straight to git, never through a shell. File
 * names come back unquoted, so a Bangla or accented name reads as itself.
 * An agent's edit and the workspace can both be saving: a command that
 * finds the index locked waits for the other and tries again.
 */
export function git(dir: string, args: string[]): Run {
  for (let tries = 0; ; tries++) {
    // autocrlf off: Windows' git turns it on for everyone, and a project file
    // put back from a version would come back with CRLF line ends.
    const r = Bun.spawnSync(
      ["git", "-C", dir, "-c", "core.quotePath=false", "-c", "core.autocrlf=false", ...args],
      { stdin: "ignore" },
    );
    const run = { ok: r.exitCode === 0, out: r.stdout.toString(), err: r.stderr.toString().trim() };
    if (run.ok || !run.err.includes("index.lock") || tries >= 20) return run;
    Bun.sleepSync(100);
  }
}

/** `git`, throwing when it fails. What git said can hold a path: it goes to the log, never the user (#459). */
export function must(dir: string, args: string[]): string {
  const r = git(dir, args);
  if (r.ok) return r.out;
  console.error(`mockingbird: git ${args.join(" ")} in ${dir}: ${r.err}`);
  throw new Error(
    "mockingbird couldn't keep versions there. Run `mockingbird doctor` to see what's missing.",
  );
}

const setting = (dir: string, key: string) => git(dir, ["config", "--get", key]).out.trim();

/**
 * The top folder of the mockingbird project `dir` is in (the project folder
 * itself, or a thread's), or undefined when it isn't in one. A folder in
 * someone's own repository is never a project.
 */
export function projectOf(dir: string): string | undefined {
  if (!Bun.which("git") || !existsSync(dir)) return;
  const top = git(dir, ["rev-parse", "--show-toplevel"]);
  if (!top.ok) return;
  const folder = realpathSync.native(top.out.trim());
  return setting(folder, "mockingbird.project") === "true" ? folder : undefined;
}

/** The id a project got when it was made: what `workspace.db` and its threads' folder know it by. */
export const projectId = (dir: string) => setting(dir, "mockingbird.id");

/**
 * Makes a copy of a project folder its own project: a new id, and none of
 * the original's threads, which the copied `.git` still listed. Returns the id.
 */
export function ownCopy(dir: string): string {
  rmSync(join(dir, ".git", "worktrees"), { recursive: true, force: true });
  const id = randomBytes(4).toString("hex");
  must(dir, ["config", "mockingbird.id", id]);
  return id;
}

/** Folders that hold more than one project: never made into one. */
const SHARED = ["", "Desktop", "Documents", "Downloads"];

/**
 * Starts versioning `dir`, and returns its top folder. Refuses a folder
 * inside someone's own repository, and the home folder, Desktop, Documents,
 * Downloads and the temp folder themselves: their other files would go into
 * the project's history.
 */
export function initProject(dir: string): string {
  if (!Bun.which("git")) throw new Error("git isn't installed, so versions can't be kept.");
  // The native one: on Windows it expands a short (8.3) name, as git does.
  const real = realpathSync.native(dir);
  const already = projectOf(real);
  if (already) return already;
  if (git(real, ["rev-parse", "--show-toplevel"]).ok) {
    throw new Error(`${dir} is inside another repository, so it can't be a project.`);
  }
  // ponytail: a fixed list of shared folders; ask the user first if projects turn up in others.
  // Joined, never read: touching Desktop or Documents makes macOS ask the user for access.
  const home = realpathSync.native(homedir());
  if ([...SHARED.map((d) => join(home, d)), realpathSync.native(tmpdir())].includes(real)) {
    throw new Error(`${dir} holds more than one thing. Make a folder in it for the project.`);
  }
  must(real, ["init", "-q", "-b", "main"]);
  // Local identity, no signing and none of the user's global hooks, so a
  // save never stops to ask for a key or fails a message rule.
  for (const [k, v] of [
    ["core.hooksPath", join(real, ".git", "mockingbird-no-hooks")],
    ["user.name", "mockingbird"],
    ["user.email", "mockingbird@localhost"],
    ["commit.gpgsign", "false"],
    ["mockingbird.project", "true"],
    ["mockingbird.id", randomBytes(4).toString("hex")],
  ] as const) {
    must(real, ["config", k, v]);
  }
  writeFileSync(join(real, ".git", "info", "exclude"), EXCLUDE);
  return real;
}

const head = (dir: string): string | undefined => {
  const r = git(dir, ["rev-parse", "--verify", "-q", "HEAD"]);
  return r.ok ? r.out.trim() : undefined;
};

/** A file's text at `rev` ("" for what's about to be saved), or undefined if it isn't there. */
function show(dir: string, rev: string, name: string): string | undefined {
  const r = git(dir, ["show", `${rev}:${name}`]);
  return r.ok ? r.out : undefined;
}

const ID = /^[0-9a-f]{4,40}$/;

function checkId(id: string): string {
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
 * What changed in the project from version `from` to `to` ("root" is before
 * the first, "" is what's about to be saved): a project file's changes in
 * words, any other file by name. Every changed file gives at least one line.
 * A change's frames name their source from the project folder, wherever
 * under it the project file is.
 */
export function changes(dir: string, from: string, to: string): Change[] {
  const a = from === "root" ? EMPTY_TREE : checkId(from);
  const args = to
    ? ["diff", "--name-status", "--no-renames", a, checkId(to)]
    : ["diff", "--cached", "--name-status", "--no-renames", a];
  const out: Change[] = [];
  for (const line of must(dir, args).trim().split("\n").filter(Boolean)) {
    const [status, name = ""] = line.split("\t");
    const before = show(dir, a, name);
    const after = show(dir, to, name);
    const was = read(before);
    const now = read(after);
    const isProject = (was || before === undefined) && (now || after === undefined) && (was || now);
    // A clip's path is from its project file's folder; a caller has only the project's.
    const here = (s?: Shot) =>
      s && { ...s, path: isAbsolute(s.path) ? s.path : join(dirname(name), s.path) };
    const said = isProject
      ? describe(was, now).map((c) => ({ ...c, before: here(c.before), after: here(c.after) }))
      : [];
    // A change with no wording (a reformatted file, a field describe doesn't know) is still a change.
    if (said.length) out.push(...said);
    else
      out.push({
        text: `${called(name, !!isProject)} ${status === "A" ? "added" : status === "D" ? "removed" : "changed"}`,
      });
  }
  return out;
}

/** Far longer than any git command mockingbird runs. */
const STALE_MS = 10_000;

/** Runs a process listing; throws when it can't. */
export type Ps = (cmd: string[]) => string;

const spawnPs: Ps = (cmd) => {
  const r = Bun.spawnSync(cmd, { stdin: "ignore" });
  if (r.exitCode !== 0) throw new Error(`${cmd[0]} failed`);
  return r.stdout.toString();
};

/** A background daemon never exits and never holds the index. Its path may have spaces. */
const DAEMON = /^\s*(\d+)\s+(\/((?! -).)*\/)?git fsmonitor--daemon( |$)/;

/** Whether a git process is running anywhere on this computer; true when that can't be told. */
export function gitRunning(ps: Ps = spawnPs, windows = process.platform === "win32"): boolean {
  try {
    // The program alone, so a path with a space, or a word in the arguments, can't mislead.
    const names = ps(
      windows
        ? ["tasklist", "/NH", "/FO", "CSV"]
        : ["ps", "-A", "-ww", "-o", "pid=", "-o", "comm="],
    );
    // fsmonitor is only told apart by its arguments. Windows' list has none.
    const daemons = new Set(
      (windows ? "" : ps(["ps", "-A", "-ww", "-o", "pid=", "-o", "args="]))
        .split("\n")
        .map((l) => DAEMON.exec(l)?.[1])
        .filter(Boolean),
    );
    return names.split("\n").some((l) => {
      const [, pid, path] = (windows ? /^"()([^"]*)"/ : /^\s*(\d+)\s+(.*)$/).exec(l) ?? [];
      return /^git(-[\w-]*)?(\.exe)?$/.test(path?.split("/").pop() ?? "") && !daemons.has(pid);
    });
  } catch {
    return true;
  }
}

/** Removes the index lock a killed git left behind, and says whether it did. */
function unlock(top: string, ps?: Ps): boolean {
  const lock = resolve(top, git(top, ["rev-parse", "--git-path", "index.lock"]).out.trim());
  let only: Database | undefined;
  try {
    // One engine recovers at a time, or another could delete the lock a new git just took.
    // SQLite's lock goes with its process, so a killed engine can't leave it held.
    only = new Database(`${lock}.recovery`);
    only.run("BEGIN EXCLUSIVE"); // throws while another holds it
    // Stale only if it's old and no git runs: a live one could be waiting on an editor for minutes.
    if (gitRunning(ps) || Date.now() - statSync(lock).mtimeMs < STALE_MS) return false;
    rmSync(lock);
    return true;
  } catch {
    return false; // it's gone already, can't be removed, or another engine is at it
  } finally {
    only?.close();
  }
}

/** Saves a version of whatever changed, and returns its title; undefined when nothing did. Throws if it can't. */
export function saveNow(dir: string, note?: string, ps?: Ps): string | undefined {
  const top = projectOf(dir);
  if (!top) return;
  try {
    return save(top, note);
  } catch (error) {
    if (!(error as Error).message.includes("index.lock") || !unlock(top, ps)) throw error;
    return save(top, note);
  }
}

function save(top: string, note?: string): string | undefined {
  must(top, ["add", "-A"]);
  if (git(top, ["diff", "--cached", "--quiet"]).ok) return; // nothing to save
  const list = changes(top, head(top) ?? "root", "");
  // A title's words can hold a control character, and a version's note can't (#428).
  const title = plainText(note ?? titleOf(list));
  const body = plainText(list.map((c) => `- ${c.text}`).join("\n"));
  must(top, ["commit", "-q", "--no-verify", "-m", title, "-m", body]);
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
  const r = git(dir, ["status", "--porcelain"]);
  return r.ok && r.out.trim() !== "";
}

export type Version = { id: string; time: number; title: string };

/** The versions of the project or thread at `dir`, newest first. */
export function versions(dir: string, limit = 200): Version[] {
  const log = git(dir, ["log", "-n", String(limit), "--format=%H%x09%ct%x09%s"]);
  if (!log.ok) return []; // nothing saved yet
  return log.out
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((l) => {
      const [id = "", time = "0", ...title] = l.split("\t");
      return { id, time: Number(time), title: title.join("\t") };
    });
}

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
