/** Runs git; its output, or undefined when it fails. */
export type Git = (args: string[]) => string | undefined;

/** Whether the engine runs from Homebrew's folder, which `brew uninstall` removes. */
export const isHomebrew = (root: string) => /\/(Cellar|opt)\/mockingbird(\/|$)/.test(root);

/**
 * Whether deleting a clone can lose nothing of the user's: no changes, no
 * files git ignores other than what `bun install`, the Go build, the
 * workspace's page and Finder make, no stash, and no commit that isn't on a remote branch or a tag. Anything
 * uncertain counts as not pristine, and the clone is left alone.
 */
export function clonePristine(dir: string, git: Git): boolean {
  const status = git(["-C", dir, "status", "--porcelain", "--ignored"]);
  if (status === undefined) return false;
  // The command on Windows, mockingbird.exe, isn't in .gitignore, so it's `??`.
  const made =
    /^(!! ((.*\/)?(node_modules\/|\.DS_Store)|apps\/web\/dist(\.new)?\/)|(!!|\?\?) apps\/cli\/mockingbird(\.exe)?)$/;
  const theirs = status.split("\n").filter((l) => l && !made.test(l));
  return (
    theirs.length === 0 &&
    !!git(["-C", dir, "for-each-ref", "--contains", "HEAD", "refs/remotes", "refs/tags"]) &&
    git(["-C", dir, "log", "--branches", "--not", "--remotes", "--tags", "--oneline"]) === "" &&
    git(["-C", dir, "stash", "list"]) === ""
  );
}
