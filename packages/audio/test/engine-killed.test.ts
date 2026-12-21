import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const posix = process.platform !== "win32";
const children = join(import.meta.dir, "../src/children.ts");
const forever = "setInterval(() => {}, 1000)";

const alive = (pid: number) => {
  if (!(pid > 0)) throw new Error(`not a pid: ${pid}`); // 0 would be the test run's own group
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const goneIn = async (pid: number, ms: number) => {
  const until = Date.now() + ms;
  while (alive(pid) && Date.now() < until) await Bun.sleep(10);
  return !alive(pid);
};

/**
 * An engine that starts `cmd` as a call does, says its pid,
 * and collects garbage while it waits.
 */
const engine = (cmd: string[], signal = "new AbortController().signal") =>
  Bun.spawn(
    [
      process.execPath,
      "-e",
      `const { killOnAbort, ownGroup } = await import(${JSON.stringify(children)});
       const signal = ${signal};
       const proc = Bun.spawn(${JSON.stringify(cmd)}, { stdin: "ignore", stdout: "ignore", stderr: "ignore", detached: ownGroup(signal) });
       killOnAbort(proc, signal);
       console.log(proc.pid);
       setInterval(() => Bun.gc(true), 50);`,
    ],
    { stdout: "pipe", stderr: "inherit" },
  );
const line = async (e: { stdout: ReadableStream<Uint8Array> }) => {
  const reader = e.stdout.getReader();
  const { value } = await reader.read();
  reader.releaseLock();
  return Number(new TextDecoder().decode(value));
};
/** The shells watching the group `pid`. */
const watchers = (pid: number) =>
  Bun.spawnSync(["pgrep", "-f", `kill -s KILL -- .* sh ${pid}$`])
    .stdout.toString()
    .split("\n")
    .filter(Boolean).length;

// On every OS: on Windows the program goes with the engine's job, with no watcher.
test("a program goes with an engine that's killed outright (#827)", async () => {
  const e = engine([process.execPath, "-e", forever]);
  const pid = await line(e);
  try {
    // Garbage collection in the engine mustn't close the watcher's pipe.
    await Bun.sleep(500);
    expect(alive(pid)).toBe(true);
    e.kill("SIGKILL");
    expect(await goneIn(pid, 3000)).toBe(true);
  } finally {
    e.kill("SIGKILL");
    if (alive(pid)) process.kill(pid, "SIGKILL");
  }
}, 15_000);

test.skipIf(!posix)(
  "so does what a wrapper started, and no watcher stays",
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "mb-engine-killed-"));
    const at = join(dir, "pid");
    writeFileSync(join(dir, "ffmpeg"), `#!/bin/sh\nsleep 60 &\necho $! > "${at}"\nwait\n`, {
      mode: 0o755,
    });
    const e = engine([join(dir, "ffmpeg")]);
    const pid = await line(e);
    try {
      const until = Date.now() + 5000;
      let inner = 0;
      while (!inner && Date.now() < until) {
        await Bun.sleep(10);
        inner = Number(
          await Bun.file(at)
            .text()
            .catch(() => ""),
        );
      }
      expect(alive(inner)).toBe(true);
      expect(watchers(pid)).toBe(1);
      e.kill("SIGKILL");
      expect(await goneIn(inner, 3000)).toBe(true);
      await Bun.sleep(100);
      expect(watchers(pid)).toBe(0);
    } finally {
      e.kill("SIGKILL");
      if (alive(pid)) process.kill(-pid, "SIGKILL");
      rmSync(dir, { recursive: true, force: true });
    }
  },
  15_000,
);

test.skipIf(!posix)(
  "the watcher ends with its program while the engine lives on",
  async () => {
    const e = engine(["sleep", "1"]);
    const pid = await line(e);
    try {
      expect(watchers(pid)).toBe(1);
      expect(await goneIn(pid, 5000)).toBe(true);
      await Bun.sleep(300);
      expect(watchers(pid)).toBe(0);
      expect(e.exitCode).toBe(null);
    } finally {
      e.kill("SIGKILL");
    }
  },
  15_000,
);

test.skipIf(!posix)(
  "outside a call nothing is watched: the group is the engine's own",
  async () => {
    const e = engine(["sleep", "1"], "undefined");
    const pid = await line(e);
    try {
      expect(alive(pid)).toBe(true);
      expect(watchers(pid)).toBe(0);
    } finally {
      e.kill("SIGKILL");
    }
  },
  15_000,
);
