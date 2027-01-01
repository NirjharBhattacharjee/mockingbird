import { afterEach, expect, spyOn, test } from "bun:test";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { edit } from "@mockingbird/timeline";
import { kept } from "@mockingbird/versions";
import { adoptProject, adoptProjectAsync } from "../src/workspace/adopt.ts";
import { workspaceDb } from "../src/workspace/projects.ts";

/** A failed Open a folder of a copied project leaves its `.git` as the user had it (#642). */

const dirs: string[] = [];
const temp = () => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-copy-")));
  dirs.push(d);
  return d;
};
const open: { close(): void }[] = [];
afterEach(() => {
  for (const ws of open.splice(0)) ws.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const git = (dir: string, ...args: string[]) =>
  Bun.spawnSync(["git", "-C", dir, ...args]).stdout.toString();

/** Every file under `dir`, and its bytes. */
const tree = (dir: string): Record<string, string> =>
  existsSync(dir)
    ? Object.fromEntries(
        readdirSync(dir, { recursive: true, withFileTypes: true })
          .filter((e) => e.isFile())
          .map((e) => join(e.parentPath, e.name))
          .map((f) => [relative(dir, f), readFileSync(f).toString("base64")])
          .sort(),
      )
    : {};

/** What Open a folder may change in a repository that was there: read without writing it. */
const state = (dir: string) => ({
  config: readFileSync(join(dir, ".git", "config")).toString("base64"),
  index: readFileSync(join(dir, ".git", "index")).toString("base64"),
  worktrees: tree(join(dir, ".git", "worktrees")),
  status: git(dir, "--no-optional-locks", "status", "--porcelain"),
  // Loose objects a failed `add -A` leaves are harmless; Windows lists them with backslashes.
  files: Object.keys(tree(join(dir, ".git"))).filter((f) => !/^objects[\\/]/.test(f)),
});

/**
 * A project added to the list, with a thread. `copy` copies it with its `.git` and gives the
 * copy a new file: Open a folder of the copy makes it a project of its own.
 */
function original() {
  const ws = workspaceDb(temp());
  open.push(ws);
  const parent = temp();
  const a = join(parent, "A");
  mkdirSync(a);
  edit(join(a, "short.json"), [{ op: "add", type: "clip", path: "/clips/a.mp4", from: 0, to: 2 }]);
  adoptProject(ws, a);
  git(a, "worktree", "add", "-q", join(parent, "thread"));
  const copy = (name = "B") => {
    const b = join(parent, name);
    cpSync(a, b, { recursive: true });
    writeFileSync(join(b, "new.json"), '{"x":1}\n');
    return b;
  };
  return { ws, a, copy };
}

function copied() {
  const { ws, a, copy } = original();
  return { ws, a, b: copy() };
}

/** The two ways a git run fails: it can't be started (too many processes or files), or it says no. */
const failures = [
  [
    "can't be started",
    (): string[] => {
      throw new Error("EAGAIN: resource temporarily unavailable, posix_spawn 'git'");
    },
  ],
  // The git command after `git -C <dir> -c x -c y` swapped for one git doesn't have.
  ["exits non-zero", (cmd: string[]) => cmd.map((a, i) => (i === 7 ? "no-such-command" : a))],
] as const;

for (const [how, broken] of failures) {
  for (const [path, adopt] of [
    ["the command line", async (...a: Parameters<typeof adoptProject>) => adoptProject(...a)],
    ["the server", adoptProjectAsync],
  ] as const) {
    test(`from ${path}, a copy's open whose git run ${how} at any step after its new id leaves its .git as it was`, async () => {
      let failed = 0;
      // One original for every step: making it anew each time was most of the test's time, and on
      // a slow Windows runner took it past its limit.
      const { ws, copy } = original();
      // The nth git run in the copy from the one that writes its new id, until there's none.
      for (let n = 0; ; n++) {
        const b = copy(`B${n}`);
        const before = state(b);
        const listed = ws.projects().map((p) => p.dir);
        let runs = -1;
        const { spawn, spawnSync } = Bun;
        const wrap = (real: unknown) =>
          ((cmd: string[], o: object) => {
            if (cmd[2] === b && cmd.includes("mockingbird.id") && !cmd.includes("--get")) runs = 0;
            else if (cmd[2] === b && runs >= 0) runs++;
            return (real as (c: string[], o: object) => unknown)(runs === n ? broken(cmd) : cmd, o);
          }) as never;
        const spies = [
          spyOn(Bun, "spawn").mockImplementation(wrap(spawn)),
          spyOn(Bun, "spawnSync").mockImplementation(wrap(spawnSync)),
        ];
        let error: unknown;
        try {
          await adopt(ws, b);
        } catch (e) {
          error = e;
        } finally {
          for (const s of spies) s.mockRestore();
        }
        if (runs < n) {
          expect(error).toBeUndefined();
          break;
        }
        // A run that fails without failing the open (a setting git can't read) is just no version.
        if (error === undefined) continue;
        failed++;
        expect(state(b)).toEqual(before);
        expect(ws.projects().map((p) => p.dir)).toEqual(listed);
      }
      expect(failed).toBeGreaterThan(0);
    });
  }
}

test("a copy that opens has its own id and none of the original's threads", () => {
  const { ws, a, b } = copied();
  const p = adoptProject(ws, b);
  expect(p.id).not.toBe(ws.project(a)?.id);
  expect(git(b, "config", "mockingbird.id").trim()).toBe(p.id);
  expect(existsSync(join(b, ".git", "worktrees"))).toBe(false);
  expect(readdirSync(join(b, ".git")).filter((f) => f.includes("worktrees"))).toEqual([]);
  expect(git(b, "status", "--porcelain")).toBe("");
  expect(git(a, "worktree", "list")).toContain("thread");
});

test("a copy's open that fails once its version is saved leaves nothing staged or unstaged", () => {
  const { ws, a, b } = copied();
  const add = spyOn(ws, "addProject").mockImplementation(() => {
    throw new Error("disk full");
  });
  expect(() => adoptProject(ws, b)).toThrow("disk full");
  add.mockRestore();
  expect(git(b, "status", "--porcelain")).toBe("");
  expect(ws.projects().map((p) => p.dir)).toEqual([a]);
});

test("threads an open left aside when it stopped partway are back when the folder opens again", () => {
  const { ws, a, b } = copied();
  // The engine killed while a copy's open had moved its threads aside; then A is gone.
  renameSync(join(b, ".git", "worktrees"), join(b, ".git", "mockingbird-worktrees-aside"));
  rmSync(a, { recursive: true, force: true });
  const p = adoptProject(ws, b);
  expect(p.dir).toBe(b);
  expect(existsSync(join(b, ".git", "mockingbird-worktrees-aside"))).toBe(false);
  expect(git(b, "worktree", "list")).toContain("thread");
});

test("what the user staged while an open was failing is left as they staged it", () => {
  const { b } = copied();
  const was = kept(b);
  git(b, "add", "new.json"); // the open's own staging
  const back = was.failed();
  writeFileSync(join(b, "mine.json"), "{}\n");
  git(b, "add", "mine.json"); // the user's, after the open failed
  const theirs = readFileSync(join(b, ".git", "index"));
  back();
  expect(readFileSync(join(b, ".git", "index"))).toEqual(theirs);

  // Left as the open had it, it's put back.
  const before = readFileSync(join(b, ".git", "index"));
  const again = kept(b);
  git(b, "reset", "-q", "mine.json");
  again.failed()();
  expect(readFileSync(join(b, ".git", "index"))).toEqual(before);
});
