import { existsSync, mkdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { changesIn, subjectOf } from "./words.ts";

/**
 * A project folder versioned with git (#363). Only the folder's own top-level
 * `.json` and page files are tracked; footage and renders are referenced by
 * path and stay out, through `.git/info/exclude`, so nothing new appears in
 * the user's folder but `.git`.
 */

/** git's empty tree: what "before" is for a first commit. */
export const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

const EXCLUDE = `# Written by mockingbird: track the project and its pages, never footage or renders.
/*
!/*.json
!/*.html
!/*.css
!/*.js
`;

export type Run = { ok: boolean; out: string; err: string };

/**
 * git in `dir`. Arguments go straight to git, never through a shell. File
 * names come back unquoted, so a Bangla or accented name reads as itself.
 * The review page and an agent's edit can both be committing: a command
 * that finds the index locked waits for the other and tries again.
 */
export function git(dir: string, args: string[]): Run {
  for (let tries = 0; ; tries++) {
    const r = Bun.spawnSync(["git", "-C", dir, "-c", "core.quotePath=false", ...args], {
      stdin: "ignore",
    });
    const run = { ok: r.exitCode === 0, out: r.stdout.toString(), err: r.stderr.toString().trim() };
    if (run.ok || !run.err.includes("index.lock") || tries >= 20) return run;
    Bun.sleepSync(100);
  }
}

function must(dir: string, args: string[]): string {
  const r = git(dir, args);
  if (!r.ok) throw new Error(r.err || `git ${args[0]} failed`);
  return r.out;
}

/** Folders that hold more than one project: never made into a project repo. */
const SHARED = ["", "Desktop", "Documents", "Downloads"];

/**
 * Whether `dir` is a project repo mockingbird made. With `init`, makes one
 * when `dir` isn't inside any repo yet. A folder in someone's own repo, the
 * home folder, Desktop, Documents, Downloads and the temp folder itself are
 * never touched: their other files would go into the project's history.
 */
export function isProjectRepo(dir: string, init = false): boolean {
  if (!Bun.which("git") || !existsSync(dir)) return false;
  const real = realpathSync(dir);
  const top = git(real, ["rev-parse", "--show-toplevel"]);
  if (top.ok) {
    return (
      realpathSync(top.out.trim()) === real &&
      git(real, ["config", "--get", "mockingbird.project"]).out.trim() === "true"
    );
  }
  // ponytail: a fixed list of shared folders; ask the user first if projects turn up in others.
  // Joined, never read: touching Desktop or Documents makes macOS ask the user for access.
  const home = realpathSync(homedir());
  const shared = [...SHARED.map((d) => join(home, d)), realpathSync(tmpdir())];
  if (!init || shared.includes(real)) return false;
  must(real, ["init", "-q", "-b", "main"]);
  // Local identity, no signing and none of the user's global hooks, so a
  // commit never stops to ask for a key or fails a commit-message rule.
  for (const [k, v] of [
    ["core.hooksPath", join(real, ".git", "mockingbird-no-hooks")],
    ["user.name", "mockingbird"],
    ["user.email", "mockingbird@localhost"],
    ["commit.gpgsign", "false"],
    ["mockingbird.project", "true"],
  ] as const) {
    must(real, ["config", k, v]);
  }
  writeFileSync(join(real, ".git", "info", "exclude"), EXCLUDE);
  return true;
}

/** The commit HEAD points at, or undefined before the first. */
export const head = (dir: string): string | undefined => {
  const r = git(dir, ["rev-parse", "--verify", "-q", "HEAD"]);
  return r.ok ? r.out.trim() : undefined;
};

/** A file's text at `rev` ("" for the index), or undefined if it isn't there. */
export function show(dir: string, rev: string, name: string): string | undefined {
  const r = git(dir, ["show", `${rev}:${name}`]);
  return r.ok ? r.out : undefined;
}

/**
 * Commits whatever changed in the project folder, described in words. With
 * `init`, versions the folder first if it isn't yet. Never throws: a failed
 * commit mustn't fail the edit that saved the file ("degrade, don't break").
 * Returns the commit's subject, or undefined when there was nothing to commit.
 */
export function saveVersion(
  dir: string,
  { init = false, note }: { init?: boolean; note?: string } = {},
): string | undefined {
  try {
    if (!isProjectRepo(dir, init)) return;
    must(dir, ["add", "-A"]);
    const from = head(dir) ?? EMPTY_TREE;
    const changes = changesIn(dir, from, "");
    if (!changes.length) return;
    const lines = changes.map((c) => `- ${c.text}`);
    const subject = note ?? subjectOf(changes);
    must(dir, ["commit", "-q", "--no-verify", "-m", subject, "-m", lines.join("\n")]);
    return subject;
  } catch (error) {
    console.error(`mockingbird: not versioned: ${(error as Error).message}`);
    return;
  }
}

export type Commit = { sha: string; short: string; time: number; subject: string };

/** The current branch's commits, newest first, and every branch. */
export function history(dir: string) {
  const log = git(dir, ["log", "-n", "200", "--format=%H%x09%h%x09%ct%x09%s"]);
  const commits: Commit[] = log.ok
    ? log.out
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((l) => {
          const [sha = "", short = "", time = "0", ...subject] = l.split("\t");
          return { sha, short, time: Number(time), subject: subject.join("\t") };
        })
    : [];
  const branches = must(dir, ["branch", "--format=%(refname:short)"])
    .trim()
    .split("\n")
    .filter(Boolean);
  return { branch: must(dir, ["branch", "--show-current"]).trim(), branches, commits };
}

const REV = /^[0-9a-f]{4,40}$/;
const BRANCH = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,60}$/;

export function checkRev(rev: string): string {
  if (!REV.test(rev)) throw new Error(`${JSON.stringify(rev)} isn't a commit`);
  return rev;
}

export function checkBranch(name: string): string {
  if (!BRANCH.test(name) || name.includes("..") || name.endsWith(".lock")) {
    throw new Error(`${JSON.stringify(name)} isn't a branch name: letters, digits, . _ / -`);
  }
  return name;
}

/** A new commit putting the project back as it was at `rev`; history is kept. */
export function rollback(dir: string, rev: string): string {
  checkRev(rev);
  const subject = must(dir, ["log", "-1", "--format=%h %s", rev]).trim();
  must(dir, ["restore", `--source=${rev}`, "--staged", "--worktree", "--", "."]);
  return saveVersion(dir, { note: `Rolled back to ${subject}` }) ?? "Nothing to roll back";
}

export type Thread = { name: string; dir: string };

/**
 * The project's threads: the folder itself, then one git worktree per
 * thread, each on its own branch, so several agents can edit at once.
 */
export function threads(dir: string): Thread[] {
  return must(dir, ["worktree", "list", "--porcelain"])
    .split("\n\n")
    .map((block) => ({
      dir: /^worktree (.+)$/m.exec(block)?.[1] ?? "",
      name: /^branch refs\/heads\/(.+)$/m.exec(block)?.[1] ?? "",
    }))
    .filter((t) => t.dir && t.name);
}

export function threadDir(dir: string, name: string): string {
  const t = name ? threads(dir).find((x) => x.name === name) : threads(dir)[0];
  if (!t) throw new Error(`No thread called ${JSON.stringify(name)}.`);
  return t.dir;
}

/** Where threads and their conversations live: inside .git, so the folder shows nothing new. */
export const store = (dir: string, what: "threads" | "chats") =>
  join(
    must(dir, ["rev-parse", "--path-format=absolute", "--git-common-dir"]).trim(),
    `mockingbird-${what}`,
  );

/**
 * A new thread branched from `from`'s current version, in its own worktree.
 * Footage isn't in git, so each untracked file of the project folder is
 * linked in and the clips' relative paths still find it.
 */
export function newThread(dir: string, name: string, from = dir): string {
  const path = join(store(dir, "threads"), checkBranch(name));
  mkdirSync(dirname(path), { recursive: true });
  must(from, ["worktree", "add", "-q", "-b", name, path]);
  const main = threadDir(dir, "");
  // ponytail: linked once; footage added to the folder later needs a new thread.
  const untracked = must(main, ["ls-files", "-z", "-o", "-i", "--exclude-standard", "--directory"]);
  for (const f of untracked.split("\0").filter(Boolean)) {
    const n = f.replace(/\/$/, "");
    if (!existsSync(join(path, n))) symlinkSync(join(main, n), join(path, n));
  }
  return path;
}

/**
 * `name` merged into the current branch. On a conflict nothing changes: the
 * merge is aborted and the error says so (resolving conflicts is out of scope).
 */
export function merge(dir: string, name: string): string {
  const r = git(dir, ["merge", "--no-edit", "--no-verify", "-q", checkBranch(name)]);
  if (r.ok) return `Merged ${name}.`;
  const conflicted = git(dir, ["diff", "--name-only", "--diff-filter=U"]).out.trim();
  if (!conflicted) throw new Error(r.err || `Couldn't merge ${name}.`);
  git(dir, ["merge", "--abort"]);
  throw new Error(`${name} changes the same lines as this branch, so nothing was merged.`);
}
