/** Runs git; its output, or undefined when it fails. */
export type Git = (args: string[]) => string | undefined;

/** Whether the engine runs from Homebrew's folder, which `brew uninstall` removes. */
export const isHomebrew = (root: string) => /\/(Cellar|opt)\/mockingbird(\/|$)/.test(root);

/** Tags the project's own repository has beside its branches, so a commit under one isn't only here. */
const OURS = ["v[0-9]*.*.*", "staging-*", "wip/live-transcriptio[n]"].map((t) => `--tags=${t}`);

/**
 * Whether deleting a clone can lose nothing of the user's: no changes, no
 * files git ignores other than what `bun install`, the Go build, the
 * workspace's page and Finder make, no stash, no second worktree, no
 * submodule fetched, and no commit that isn't on a remote branch or under a
 * tag of ours. What the user's git settings would hide is asked for in full.
 * Anything uncertain counts as not pristine, and the clone is left alone.
 */
export function clonePristine(dir: string, git: Git): boolean {
  // A file watcher of the user's can say nothing changed, and status would believe it.
  const run = (...args: string[]) => git(["-C", dir, "-c", "core.fsmonitor=false", ...args]);
  const status = run("status", "--porcelain", "--ignored", "--untracked-files=normal");
  if (status === undefined) return false;
  // The command on Windows, mockingbird.exe, isn't in .gitignore, so it's `??`.
  const made =
    /^(!! ((.*\/)?(node_modules\/|\.DS_Store)|apps\/web\/dist(\.new)?\/)|(!!|\?\?) apps\/cli\/mockingbird(\.exe)?)$/;
  const theirs = status.split("\n").filter((l) => l && !made.test(l));
  // A file marked assume-unchanged (a small letter) or skip-worktree (S) has its edits hidden.
  const hidden = run("ls-files", "-v");
  const submodules = run("submodule", "status");
  const worktrees = run("worktree", "list", "--porcelain");
  return (
    theirs.length === 0 &&
    hidden !== undefined &&
    !/^[a-zS] /m.test(hidden) &&
    submodules !== undefined &&
    !/^[^-]/m.test(submodules) &&
    worktrees !== undefined &&
    worktrees.split("\n").filter((l) => l.startsWith("worktree ")).length < 2 &&
    run("log", "HEAD", "--branches", "--tags", "--not", "--remotes", ...OURS, "--oneline") === "" &&
    run("stash", "list") === ""
  );
}
