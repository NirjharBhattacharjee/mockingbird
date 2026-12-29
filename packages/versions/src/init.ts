import { randomBytes } from "node:crypto";
import {
  appendFileSync,
  type Dirent,
  existsSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { mustSteps, projectAt, projectOfSteps } from "./git.ts";
import { EXCLUDE } from "./holds.ts";
import { inGit } from "./in-git.ts";
import { gitPath } from "./program.ts";
import { runSync, type Steps } from "./steps.ts";
import { Told } from "./told.ts";

/** Making a folder a project, and the folders that can't be one. */

/** Folders that hold more than one project: never made into one. */
const SHARED = ["", "Desktop", "Documents", "Downloads"];

/** Which folder `path` is, however it's spelled; nothing when there's none to look at. */
function identity(path: string, stat: typeof statSync): string | undefined {
  try {
    const { dev, ino } = stat(path, { bigint: true });
    // Some network drives say inode 0 for every folder, which would make them all one (#1143).
    return ino ? `${dev}:${ino}` : realpathSync.native(path);
  } catch {
    return undefined;
  }
}

/** Whether `folder` is one that holds more than a project's things. */
export function shared(folder: string, stat = statSync, home = homedir()): boolean {
  // Looked at, never opened: reading Desktop or Documents makes macOS ask the user for access.
  const it = identity(folder, stat);
  return (
    it !== undefined &&
    [...SHARED.map((d) => join(home, d)), tmpdir()].some((s) => identity(s, stat) === it)
  );
}

export const holdsMore = (dir: string) =>
  `${dir} holds more than one thing. Make a folder in it for the project.`;

/**
 * Whether a project, or a thread of one, is inside `dir`. Made a project
 * itself, such a folder would take those in as its own, and no new project
 * could be made beside them.
 * ponytail: three folders down, which reaches mockingbird's own threads from its home. Deeper if one turns up there.
 */
function* holdsProject(dir: string, depth = 3): Steps<boolean> {
  let entries: Dirent[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return false; // a folder that can't be read holds nothing a save could take in either
  }
  for (const e of entries) {
    if (!e.isDirectory() || e.name === ".git") continue;
    const inner = join(dir, e.name);
    if (existsSync(join(inner, ".git"))) {
      if ((yield* projectOfSteps(inner)) !== undefined) return true;
    } else if (depth > 1 && (yield* holdsProject(inner, depth - 1))) return true;
  }
  return false;
}

const UNREAD =
  "That folder keeps versions already, and they can't be read, so nothing was changed. It may belong to another account on this computer. Pick another folder, or run `mockingbird doctor` to see what's missing.";

/**
 * Starts versioning `dir`, and returns its top folder. Refuses a folder
 * inside someone's own repository, one git won't read, one with projects inside it, and the home
 * folder, Desktop, Documents, Downloads and the temp folder themselves: their
 * other files would go into the project's history. A refusal writes nothing.
 */
export const initProject = (dir: string) => runSync(initSteps(dir));

export function* initSteps(dir: string): Steps<string> {
  gitPath(); // throws when there's none, before anything is looked at
  // The native one: on Windows it expands a short (8.3) name, as git does.
  const real = realpathSync.native(dir);
  // `projectOf`, with the one run of git it starts with kept for the next question.
  const top = yield { dir: real, args: ["rev-parse", "--show-toplevel"] };
  if (top.ok) {
    const folder = yield* projectAt(realpathSync.native(top.out.trim()));
    if (folder) return folder;
    throw new Error(`${dir} is inside another repository, so it can't be a project.`);
  }
  // git won't say what's there: another account's folder, or a git that doesn't work. Starting
  // over it would replace its owner's settings (#1355).
  if (inGit(real)) {
    console.error(`mockingbird: git won't read ${real}: ${top.err}`);
    throw new Told(UNREAD, { cause: top.err });
  }
  // ponytail: a fixed list of shared folders; ask the user first if projects turn up in others.
  if (shared(real)) throw new Error(holdsMore(dir));
  if (yield* holdsProject(real)) {
    throw new Error(`${dir} already has projects in it. Open one of them instead.`);
  }
  yield* mustSteps(real, ["init", "-q", "-b", "main"]);
  // Local identity, no signing and none of the user's global hooks, so a
  // save never stops to ask for a key or fails a message rule. Written to the
  // config file in one go, not a git run each (#570). A value is quoted, with
  // its backslashes doubled and a line break written as \n, as git reads it back.
  const quoted = (v: string) =>
    `"${v.replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("\n", "\\n")}"`;
  appendFileSync(
    join(real, ".git", "config"),
    [
      "",
      "[core]",
      `\thooksPath = ${quoted(join(real, ".git", "mockingbird-no-hooks"))}`,
      "[user]",
      "\tname = mockingbird",
      "\temail = mockingbird@localhost",
      "[commit]",
      "\tgpgsign = false",
      "[mockingbird]",
      "\tproject = true",
      `\tid = ${randomBytes(4).toString("hex")}`,
      "",
    ].join("\n"),
  );
  // The user's own template for new repositories may have none (#1355).
  mkdirSync(join(real, ".git", "info"), { recursive: true });
  writeFileSync(join(real, ".git", "info", "exclude"), EXCLUDE);
  return real;
}
