import { expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cancellable } from "@mockingbird/motion/children";
import { removeDir } from "@mockingbird/versions";
import { jobMemory } from "../src/memory.ts";
import { sandboxed } from "../src/motion/run.ts";

// What a cancelled draw leaves behind (#940).

test.skipIf(process.platform === "win32")(
  "what outlives the runner in its group is ended before the temp folder goes",
  async () => {
    const real = Bun.spawn;
    let pid = 0;
    let temp = "";
    // In place of the runner, one that leaves a program writing into the temp folder, as
    // Chrome can for a moment after a cancel.
    const spawned = spyOn(Bun, "spawn").mockImplementation(((cmd: string[], options: object) => {
      if (!cmd.some((part) => part.endsWith("runner.ts"))) return real(cmd, options);
      const writes =
        '(while :; do mkdir -p "$TMPDIR/profile"; : > "$TMPDIR/profile/$$.$RANDOM"; done) ' +
        ">/dev/null 2>&1 & sleep 0.2";
      temp = (options as { env: Record<string, string> }).env.TMPDIR as string;
      const proc = real(["/bin/sh", "-c", writes], options);
      pid = proc.pid;
      return proc;
    }) as typeof Bun.spawn);
    try {
      await cancellable(new AbortController().signal, () => sandboxed({}, "the page"));
      // Nothing is left in the group to signal.
      expect(() => process.kill(-pid, 0)).toThrow();
      expect(existsSync(temp)).toBe(false);
    } finally {
      spawned.mockRestore();
      try {
        process.kill(-pid, "SIGKILL");
      } catch {
        // Already ended, as it should be.
      }
      rmSync(temp, { recursive: true, force: true });
    }
  },
);

test("whatever is drawn, the runner is told how much memory it may take (#1357)", async () => {
  const real = Bun.spawn;
  let given = "";
  const runner = spyOn(Bun, "spawn").mockImplementation(((cmd: string[], options: object) => {
    if (!cmd.some((part) => part.endsWith("runner.ts"))) return real(cmd, options);
    given = cmd.at(-1) as string;
    return real([process.execPath, "-e", ""], options);
  }) as typeof Bun.spawn);
  try {
    await sandboxed({ script: "a.html" }, "the page");
    expect(JSON.parse(given)).toEqual({ script: "a.html", memory: jobMemory() });
  } finally {
    runner.mockRestore();
  }
  expect(jobMemory(8 * 1024 ** 3)).toBe((8 * 1024 ** 3) / 3);
  expect(jobMemory(64 * 1024 ** 3)).toBe(4 * 1024 ** 3);
});

test("a draw's clean-up tries its folder again", async () => {
  const real = Bun.spawn;
  const runner = spyOn(Bun, "spawn").mockImplementation(((cmd: string[], options: object) =>
    cmd.some((part) => part.endsWith("runner.ts"))
      ? real([process.execPath, "-e", ""], options)
      : real(cmd, options)) as typeof Bun.spawn);
  const rm = fs.rmSync;
  const refused: string[] = [];
  const remove = spyOn(fs, "rmSync").mockImplementation((path, options) => {
    if (String(path).includes("mockingbird-motion-") && refused.length < 2) {
      refused.push(String(path));
      throw Object.assign(new Error("not empty"), { code: "ENOTEMPTY" });
    }
    rm(path, options);
  });
  try {
    await sandboxed({}, "the page");
    expect(refused.length).toBe(2);
    expect(existsSync(refused[0] as string)).toBe(false);
  } finally {
    remove.mockRestore();
    runner.mockRestore();
  }
});

test("a folder something is still writing into is tried again", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mb-motion-cleanup-"));
  let tries = 0;
  const remove = (path: string) => {
    if (++tries < 3) throw Object.assign(new Error("not empty"), { code: "ENOTEMPTY" });
    rmSync(path, { recursive: true, force: true });
  };
  await removeDir(dir, remove, undefined, true);
  expect(tries).toBe(3);
  expect(existsSync(dir)).toBe(false);
  // Any other folder's is said at once.
  tries = 0;
  await expect(removeDir(dir, remove)).rejects.toThrow("not empty");
  expect(tries).toBe(1);
});

test("who holds a draw's folder isn't looked up, since nobody reads it", async () => {
  const held = () => {
    throw Object.assign(new Error("busy"), { code: "EBUSY" });
  };
  // The lookup, and what stands for it elsewhere, is added to the error.
  await expect(removeDir("x", held, 1)).rejects.toThrow("Couldn't delete x");
  await expect(removeDir("x", held, 1, true)).rejects.toThrow(/^busy$/);
});
