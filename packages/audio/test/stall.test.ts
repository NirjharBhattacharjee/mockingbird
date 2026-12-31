import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { alsoMoving, Stalled, watched } from "../src/children.ts";
import { cpuMs } from "../src/stall.ts";
import { startsOf } from "../src/track.ts";

/** #1393: a program that does nothing is ended, and one that's slow isn't. */
const posix = process.platform !== "win32";

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "mockingbird-stall-"));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));
afterEach(() => {
  delete process.env.MOCKINGBIRD_STALL_MS;
});

/** `script` run as a program named ffmpeg, watched with a limit of `ms`. */
function run(script: string, ms = 1500, ...args: string[]) {
  const program = join(dir, "ffmpeg");
  writeFileSync(program, `#!/bin/sh\n${script}\n`);
  chmodSync(program, 0o755);
  process.env.MOCKINGBIRD_STALL_MS = String(ms);
  const cmd = [program, ...args];
  return watched(Bun.spawn(cmd, { cwd: dir, stdout: "ignore" }), cmd, dir);
}

test("reads the processor time ps gives", () => {
  expect(cpuMs("0:01.50")).toBe(1500);
  expect(cpuMs("01:02:03")).toBe(3_723_000);
  expect(cpuMs("2-00:00:01")).toBe(172_801_000);
});

describe.skipIf(!posix)("a watched program", () => {
  test("is ended once it does nothing, and says why", async () => {
    const proc = run("exec sleep 30");
    const why = await proc.exited.catch((error) => error);
    expect(why).toBeInstanceOf(Stalled);
    expect(why.message).toStartWith("ffmpeg made no progress for 1500 ms, so it was stopped.");
    expect(proc.signalCode).toBe("SIGKILL");
  }, 20_000);

  test("is left alone while it takes processor time", async () => {
    const proc = run('end=$(($(date +%s) + 4)); while [ "$(date +%s)" -lt "$end" ]; do :; done');
    expect(await proc.exited).toBe(0);
  }, 20_000);

  test("is left alone while what it started takes processor time", async () => {
    const proc = run("yes > /dev/null & sleep 4; kill $!");
    expect(await proc.exited).toBe(0);
  }, 20_000);

  test("is left alone while what it writes grows", async () => {
    const proc = run('for i in 1 2 3 4 5 6 7 8; do echo x >> "$1"; sleep 0.5; done', 1500, "out");
    expect(await proc.exited).toBe(0);
  }, 20_000);

  test("is left alone while the caller's sign moves", async () => {
    const proc = run("exec sleep 4");
    const began = Date.now();
    alsoMoving(proc, () => Math.floor((Date.now() - began) / 500));
    expect(await proc.exited).toBe(0);
  }, 20_000);

  test.skipIf(!Bun.which("ffprobe"))(
    "fails a hung ffprobe, not reads it as empty",
    async () => {
      const fifo = join(dir, "never.mp4");
      expect(Bun.spawnSync(["mkfifo", fifo]).exitCode).toBe(0);
      process.env.MOCKINGBIRD_STALL_MS = "1500";
      await expect(startsOf(fifo)).rejects.toThrow("ffprobe made no progress");
      await expect(startsOf(fifo)).rejects.toThrow("ffprobe made no progress");
    },
    30_000,
  );
});
