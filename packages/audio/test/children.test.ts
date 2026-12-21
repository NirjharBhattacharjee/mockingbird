import { describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runBoundedProcess } from "../../video/src/index.ts";
import { decodeWithFfmpeg } from "../src/index.ts";

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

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
        const wrapper = join(dir, "ffmpeg");
        const at = join(dir, "pid");
        writeFileSync(wrapper, `#!/bin/sh\nsleep 60 &\necho $! > "${at}"\nwait\n`);
        chmodSync(wrapper, 0o755);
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
