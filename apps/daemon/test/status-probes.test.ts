import { expect, spyOn, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { engineStatus } from "../src/cli.ts";
import { FFMPEG_NEEDS, ffmpegMissingAsync } from "../src/install/probes.ts";
import { printStatus } from "../src/install/status.ts";

/** A full ffmpeg's `-encoders` and `-filters` listing. */
const lists = [...FFMPEG_NEEDS.encoders, ...FFMPEG_NEEDS.filters]
  .map((n) => ` V..... ${n}  something`)
  .join("\n");

// The fakes are `#!/bin/sh` scripts, which Windows can't run, so those tests skip there.
const unix = test.skipIf(process.platform === "win32");

/** A program that appends a line to `log` each time it runs, then prints `out` and exits `code`. */
function program(dir: string, name: string, log: string, { out = "", code = 0, nap = 0 } = {}) {
  const file = join(dir, name);
  writeFileSync(
    file,
    `#!/bin/sh\necho ${name} >> ${log}\nsleep ${nap}\ncat <<'EOF'\n${out}\nEOF\nexit ${code}\n`,
  );
  chmodSync(file, 0o755);
  return file;
}
const ran = (log: string, name: string) =>
  (readFileSync(log, "utf8").match(new RegExp(`^${name}$`, "gm")) ?? []).length;

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "mb-probes-"));
  const log = join(dir, "log");
  writeFileSync(log, "");
  // A temp home, never the real one.
  const home = join(dir, "home");
  mkdirSync(home);
  return { dir, log, home };
}

unix("status probes ffmpeg and whisper-server once per process (#338)", async () => {
  const { dir, log, home } = fixture();
  const ffmpeg = program(dir, "ffmpeg", log, { out: lists });
  const server = program(dir, "whisper-server", log);
  const which = (n: string) => (n === "ffmpeg" ? ffmpeg : null);
  const env = { MOCKINGBIRD_WHISPER_SERVER: server };
  const first = await engineStatus(home, which, env);
  const second = await engineStatus(home, which, env);
  expect(first).toMatchObject({ ffmpeg: true, ffmpegMissing: [], whisperServer: true });
  expect(second).toEqual(first);
  // `-encoders`, `-filters` and `-version`, then `--help`: each once, not once per call.
  expect(ran(log, "ffmpeg")).toBe(3);
  expect(ran(log, "whisper-server")).toBe(1);
  // Upgrading the file runs the probe again.
  writeFileSync(ffmpeg, `${readFileSync(ffmpeg, "utf8")}# a newer build\n`);
  await engineStatus(home, which, env);
  expect(ran(log, "ffmpeg")).toBe(6);
});

unix(
  "a whisper-server that won't start is probed on every call, so fixing it shows (#338)",
  async () => {
    const { dir, log, home } = fixture();
    const server = program(dir, "whisper-server", log, { out: "no libc", code: 1 });
    const env = { MOCKINGBIRD_WHISPER_SERVER: server };
    expect((await engineStatus(home, () => null, env)).whisperServer).toBe(false);
    expect((await engineStatus(home, () => null, env)).whisperServer).toBe(false);
    expect(ran(log, "whisper-server")).toBe(2);
  },
);

unix("status doesn't block the event loop while ffmpeg answers (#338)", async () => {
  const { dir, log, home } = fixture();
  const ffmpeg = program(dir, "ffmpeg", log, { out: lists, nap: 0.5 });
  const started = performance.now();
  let ticked = Number.POSITIVE_INFINITY;
  setTimeout(() => {
    ticked = performance.now() - started;
  }, 50);
  await engineStatus(home, (n) => (n === "ffmpeg" ? ffmpeg : null), {});
  // Blocked, nothing runs until both 0.5 s listings are done.
  expect(ticked).toBeLessThan(300);
  expect(performance.now() - started).toBeGreaterThan(450);
});

unix("an ffmpeg that vanished after `which` degrades instead of throwing (#506)", async () => {
  const { dir } = fixture();
  // Gone (say, mid `brew upgrade`): the spawn fails, so nothing is listed as found.
  const gone = join(dir, "ffmpeg");
  await expect(ffmpegMissingAsync(gone)).resolves.toEqual(expect.any(Array));
  // Back, with a full build: the earlier failure isn't kept, so this answer is fresh.
  program(dir, "ffmpeg", join(dir, "log"), { out: lists });
  expect(await ffmpegMissingAsync(gone)).toEqual([]);
});

unix(
  "status answers within an MCP client's 60 s when whisper-server never does (#857)",
  async () => {
    const { dir, home } = fixture();
    const server = join(dir, "whisper-server");
    writeFileSync(server, "#!/bin/sh\nexec sleep 90\n", { mode: 0o755 });
    const started = performance.now();
    const s = await engineStatus(home, () => null, { MOCKINGBIRD_WHISPER_SERVER: server });
    expect(performance.now() - started).toBeLessThan(30_000);
    expect(s).toMatchObject({ whisperServer: false, whisperServerError: null });
    expect(s.whisperServerPending).toContain("hasn't answered");
    const log = spyOn(console, "log").mockImplementation(() => {});
    printStatus(s);
    const line = log.mock.calls.flat().find((l) => String(l).startsWith("whisper-server:"));
    log.mockRestore();
    expect(line).toContain("hasn't answered");
    expect(line).not.toMatch(/won't start|install /);
  },
  40_000,
);
