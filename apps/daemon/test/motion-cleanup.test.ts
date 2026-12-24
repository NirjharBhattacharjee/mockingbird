import { expect, spyOn, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cancellable } from "@mockingbird/motion/children";
import { removeDir } from "@mockingbird/versions";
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

test("a folder something is still writing into is tried again", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mb-motion-cleanup-"));
  let tries = 0;
  await removeDir(dir, (path) => {
    if (++tries < 3) throw Object.assign(new Error("not empty"), { code: "ENOTEMPTY" });
    rmSync(path, { recursive: true, force: true });
  });
  expect(tries).toBe(3);
  expect(existsSync(dir)).toBe(false);
});
