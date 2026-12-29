import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { edit } from "@mockingbird/timeline";
import { changesMany, git, initProject, saveVersion, TooSlow, walk, within } from "../src/index.ts";

/** A read of the versions ends in time, and says it did, with a git that hangs (#1092). */

const root = mkdtempSync(join(tmpdir(), "mb-within-"));
const project = join(root, "Film");
const file = join(project, "videos", "Film", "project.json");
afterAll(() => rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
beforeAll(() => {
  edit(file, [{ op: "add", type: "clip", path: "a.mp4", from: 0, to: 2 }]);
  initProject(project);
  saveVersion(project);
});

test("runs that each finish in time get to an answer, however long they take together", () => {
  using _ = stuck(0.7);
  const from = performance.now();
  expect(within(2500, () => [status(), status(), status(), status()].every((r) => r.ok))).toBe(
    true,
  );
  expect(performance.now() - from).toBeGreaterThan(2500);
}, 20_000);

/** Real git, stuck: `status` runs this hook and waits for it. */
function stuck(seconds: number) {
  const hook = join(root, "hook.sh");
  writeFileSync(hook, `#!/bin/sh\nsleep ${seconds}\n`);
  chmodSync(hook, 0o755);
  git(project, ["config", "core.fsmonitor", hook.replaceAll("\\", "/")]);
  return { [Symbol.dispose]: () => void git(project, ["config", "--unset", "core.fsmonitor"]) };
}
const status = () => git(project, ["status", "--porcelain"]);

test("a run that's given up on throws, though something caught it, and leaves no lock", () => {
  using _ = stuck(6);
  const log = spyOn(console, "error").mockImplementation(() => {});
  try {
    const from = performance.now();
    const seen: unknown[] = [];
    const read = () => {
      for (const run of [status, () => walk(project)]) {
        try {
          seen.push(run());
        } catch (error) {
          seen.push(error);
        }
      }
      return "half an answer";
    };
    expect(() => within(600, read)).toThrow(TooSlow);
    expect(performance.now() - from).toBeLessThan(3000);
    // Never `ok: false`, which reads as git's own no. The one after it isn't started.
    expect(seen).toEqual([expect.any(TooSlow), expect.any(TooSlow)]);
    expect(existsSync(join(project, ".git", "index.lock"))).toBe(false);
    const said = log.mock.calls.map((c) => String(c[0]));
    expect(said).toEqual([
      expect.stringMatching(/git status --porcelain was given up on after \d\.\d s$/),
    ]);
  } finally {
    log.mockRestore();
  }
  // The next read isn't held to the last one's time.
  expect(walk(project).length).toBe(1);
}, 20_000);

test("a save has no limit, and a slow run is logged without a path or a note", () => {
  using _ = stuck(2.2);
  const log = spyOn(console, "error").mockImplementation(() => {});
  try {
    edit(file, [{ op: "trim", id: "c1", to: 1 }]);
    expect(saveVersion(project, "--my-secret-note")).toBe("--my-secret-note");
    const said = log.mock.calls.map((c) => String(c[0])).join("\n");
    expect(said).toMatch(/git commit -q --no-verify -m … -m … took \d+\.\d s/);
    // The note's lines start with a dash, as an option does.
    for (const hidden of ["Film", "secret", "Clip", root]) expect(said).not.toContain(hidden);
  } finally {
    log.mockRestore();
  }
  expect(walk(project)[0]?.title).toBe("--my-secret-note");
}, 60_000);

// A git of its own on the PATH, which Windows would need a program for.
describe.skipIf(process.platform === "win32")("a git that hangs on one command", () => {
  test("no version is said to have no changes because reading them took too long", () => {
    const bin = join(root, "bin");
    mkdirSync(bin);
    writeFileSync(
      join(bin, "git"),
      `#!/bin/sh\ncase "$*" in *diff*) sleep 6;; *) exec "${Bun.which("git")}" "$@";; esac\n`,
      { mode: 0o755 },
    );
    const id = walk(project).at(-1)?.id ?? "";
    const path = process.env.PATH;
    process.env.PATH = `${bin}:${path}`;
    const log = spyOn(console, "error").mockImplementation(() => {});
    try {
      // `changesMany` doesn't throw for a version it can't read.
      expect(() => within(600, () => changesMany(project, [["root", id]]))).toThrow(TooSlow);
    } finally {
      process.env.PATH = path;
      log.mockRestore();
    }
    expect(within(5000, () => changesMany(project, [["root", id]]))[0]?.length).toBeGreaterThan(0);
  }, 20_000);
});
