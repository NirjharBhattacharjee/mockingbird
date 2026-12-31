import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Stalled, spawn } from "@mockingbird/motion/children";
import { ffmpeg } from "../src/render/run.ts";
import { withTurn } from "../src/turn.ts";

/** #1393: a hung ffmpeg fails its job and gives up its place; a slow one finishes. */
afterEach(() => {
  delete process.env.MOCKINGBIRD_STALL_MS;
});

describe.skipIf(process.platform === "win32" || !Bun.which("ffmpeg"))("a heavy job", () => {
  test("whose ffmpeg hangs fails, says why, and frees its place", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mockingbird-stall-"));
    try {
      const fifo = join(dir, "never.wav");
      expect(Bun.spawnSync(["mkfifo", fifo]).exitCode).toBe(0);
      process.env.MOCKINGBIRD_STALL_MS = "2000";
      const job = withTurn(() => ffmpeg(["-i", fifo, "-f", "null", "-"], "read it"));
      await expect(job).rejects.toThrow("ffmpeg made no progress for 2000 ms, so it was stopped.");
      expect(await withTurn(async () => "next")).toBe("next");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  test("whose ffmpeg waits for input that never comes fails too", async () => {
    process.env.MOCKINGBIRD_STALL_MS = "2000";
    const args = ["-f", "s16le", "-i", "-", "-f", "null", "-"];
    const proc = spawn(["ffmpeg", "-loglevel", "error", ...args], { stdin: "pipe" });
    await expect(proc.exited).rejects.toThrow(Stalled);
  }, 30_000);

  test("whose ffmpeg is slow but working finishes", async () => {
    process.env.MOCKINGBIRD_STALL_MS = "2000";
    // At the picture's own rate: 6 seconds of little work, three times the limit.
    const args = ["-re", "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=30", "-t", "6"];
    await withTurn(() => ffmpeg([...args, "-f", "null", "-"], "count"));
  }, 30_000);
});
