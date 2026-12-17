import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { mustSteps } from "./git.ts";
import type { Steps } from "./steps.ts";

/** Where `ownCopySteps` moves a copy's threads, until `kept` says what to do with them. */
const aside = (dir: string) => join(dir, ".git", "mockingbird-worktrees-aside");
const listed = (dir: string) => join(dir, ".git", "worktrees");

/**
 * Puts back threads an open that stopped partway (the engine killed) left moved aside, unless
 * the repository lists threads again since. Run before deciding what the folder is: the
 * project's own folder may be gone by then, and the next open is a move, not a copy.
 */
export function putThreadsBack(dir: string): void {
  if (existsSync(aside(dir)) && !existsSync(listed(dir))) renameSync(aside(dir), listed(dir));
}

/**
 * Makes a copy of a project folder its own project: a new id, and none of the original's
 * threads, which the copied `.git` still listed. They're moved aside, not deleted: `kept`'s
 * `done` deletes them and its `putBack` puts them back. Returns the id.
 */
export function* ownCopySteps(dir: string): Steps<string> {
  if (existsSync(listed(dir))) renameSync(listed(dir), aside(dir));
  const id = randomBytes(4).toString("hex");
  yield* mustSteps(dir, ["config", "mockingbird.id", id]);
  return id;
}

const read = (file: string) => (existsSync(file) ? readFileSync(file) : undefined);
const same = (a?: Buffer, b?: Buffer) => (a && b ? a.equals(b) : a === b);
const tidy = (f: () => void) => {
  try {
    f();
  } catch {}
};

/**
 * What adding a repository that's already there as a project can change in it, kept to put
 * back if adding it fails (#642): what's staged, its settings (a copy's id), and a copy's
 * threads. `done` once it's added. `failed` reads what the open left, and gives back what
 * puts the rest back: a file that changed since (the user staging something) is left as it
 * is. Whatever can't be put back is left; it never hides why the folder couldn't be added.
 */
export function kept(dir: string) {
  const names = ["index", "config"];
  const now = () => Object.fromEntries(names.map((n) => [n, read(join(dir, ".git", n))]));
  const had = now();
  return {
    done: () => tidy(() => rmSync(aside(dir), { recursive: true, force: true })),
    failed() {
      const left = now();
      return ({ index = true }: { index?: boolean } = {}) => {
        for (const name of names) {
          if (name === "index" && !index) continue;
          const file = join(dir, ".git", name);
          if (!same(read(file), left[name])) continue;
          const was = had[name];
          tidy(() => {
            if (!was) return rmSync(file, { force: true });
            // Whole or not at all: git never reads half a file of ours.
            const temp = `${file}.mockingbird-${randomBytes(4).toString("hex")}`;
            writeFileSync(temp, was);
            renameSync(temp, file);
          });
        }
        if (!existsSync(aside(dir))) return;
        tidy(() => rmSync(listed(dir), { recursive: true, force: true }));
        tidy(() => renameSync(aside(dir), listed(dir)));
      };
    },
  };
}
