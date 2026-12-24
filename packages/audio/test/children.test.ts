import { describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runBoundedProcess } from "../../video/src/index.ts";
import { decodeWithFfmpeg } from "../src/index.ts";

const alive = (pid: number) => {
  if (!pid) return false; // no pid yet; 0 would be the test run's own process group
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/**
 * A shell script named ffmpeg that starts `script` and notes its pid in `at`, already run once:
 * a Mac checks a new script before its first run, which alone took over the 1 s deadline on a
 * busy one, so the script was ended before it had started anything (#1119).
 */
function wrapping(dir: string, script: string) {
  const wrapper = join(dir, "ffmpeg");
  const at = join(dir, "pid");
  writeFileSync(
    wrapper,
    `#!/bin/sh\n[ "$1" = warm ] && exit\n${script} &\necho $! > "${at}"\nwait\n`,
  );
  chmodSync(wrapper, 0o755);
  Bun.spawnSync([wrapper, "warm"]);
  return { wrapper, at };
}

// An ffmpeg on PATH can be a wrapper script that doesn't exec the real one (#803).
describe.skipIf(process.platform === "win32")("a cancel kills what a wrapper started too", () => {
  for (const [name, run] of [
    ["decodeWithFfmpeg", (ffmpeg, signal) => decodeWithFfmpeg("talk.mp4", { ffmpeg, signal })],
    [
      "runBoundedProcess",
      (ffmpeg, signal) =>
        runBoundedProcess([ffmpeg], Date.now() + 60_000, undefined, false, undefined, signal),
    ],
  ] as [string, (ffmpeg: string, signal: AbortSignal) => Promise<unknown>][]) {
    test(name, async () => {
      const dir = mkdtempSync(join(tmpdir(), "mb-wrapper-"));
      let pid = 0;
      try {
        const { wrapper, at } = wrapping(dir, "sleep 60");
        const stop = new AbortController();
        const ended = run(wrapper, stop.signal).then(
          () => "finished",
          () => "failed",
        );
        const until = Date.now() + 5000;
        while (!pid && Date.now() < until) {
          await Bun.sleep(10);
          pid = Number(
            await Bun.file(at)
              .text()
              .catch(() => ""),
          ); // "" until it's written
        }
        expect(alive(pid)).toBe(true);
        stop.abort();
        const gone = Date.now() + 2000;
        while (alive(pid) && Date.now() < gone) await Bun.sleep(10);
        expect(alive(pid)).toBe(false);
        expect(await ended).toBe("failed");
      } finally {
        if (pid && alive(pid)) process.kill(pid, "SIGKILL");
        rmSync(dir, { recursive: true, force: true });
      }
    }, 15_000);
  }
});

// The deadline too, and it returns near it rather than when the grandchild ends (#821).
describe.skipIf(process.platform === "win32")(
  "a deadline doesn't wait for a wrapper's child",
  () => {
    const timed = async (script: string, signal?: AbortSignal) => {
      const dir = mkdtempSync(join(tmpdir(), "mb-deadline-"));
      let pid = 0;
      try {
        const { wrapper, at } = wrapping(dir, script);
        const started = performance.now();
        const run = runBoundedProcess(
          [wrapper],
          Date.now() + 1000,
          undefined,
          false,
          undefined,
          signal,
        );
        await expect(run).rejects.toThrow("timed out");
        const ms = performance.now() - started;
        pid = Number(await Bun.file(at).text());
        expect(pid).toBeGreaterThan(0);
        const gone = Date.now() + 500;
        while (alive(pid) && Date.now() < gone) await Bun.sleep(10);
        return { ms, left: alive(pid) };
      } finally {
        if (pid && alive(pid)) process.kill(pid, "SIGKILL");
        rmSync(dir, { recursive: true, force: true });
      }
    };

    test("in a call, the child ends too", async () => {
      const { ms, left } = await timed("sleep 8", new AbortController().signal);
      expect(left).toBe(false);
      expect(ms).toBeGreaterThan(900);
      expect(ms).toBeLessThan(2900); // 3 s is SIGKILL after the grace
    }, 15_000);

    test("in a call, a child that ignores SIGTERM is killed after the grace", async () => {
      const stubborn = `sh -c 'trap "" TERM; for i in $(seq 80); do sleep 0.1; done'`;
      const { ms, left } = await timed(stubborn, new AbortController().signal);
      expect(left).toBe(false);
      expect(ms).toBeGreaterThan(2900);
      expect(ms).toBeLessThan(6000); // left alone, the child ends at 8 s
    }, 15_000);

    test("outside a call it still returns, and the engine's own group is left alone", async () => {
      const { ms, left } = await timed("sleep 8");
      expect(left).toBe(true); // it shares our group, so Ctrl-C still reaches it
      expect(ms).toBeLessThan(6000); // waiting for the child would take 8 s
    }, 15_000);
  },
);
