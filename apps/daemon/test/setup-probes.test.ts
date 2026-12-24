import { expect, spyOn, test } from "bun:test";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FFMPEG_NEEDS } from "../src/install/probes.ts";
import { wontStart } from "../src/install/whisper.ts";
import { setup } from "../src/setup.ts";
import { checks, runIt } from "../src/setup-checks.ts";

/** A full ffmpeg's `-encoders` and `-filters` listing. */
const lists = [...FFMPEG_NEEDS.encoders, ...FFMPEG_NEEDS.filters]
  .map((n) => ` V..... ${n}  something`)
  .join("\n");

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "mb-probes-"));
  // A temp home, never the real one.
  const home = join(dir, "home");
  mkdirSync(home);
  return { dir, home };
}

test("setup probes each program once when it installs nothing (#339)", async () => {
  const { dir, home } = fixture();
  const every = (n: string) => `/usr/bin/${n}`;
  const counts = new Map<string, number>();
  const probe = (argv: string[]) => {
    const key = argv.join(" ");
    counts.set(key, (counts.get(key) ?? 0) + 1);
    return { code: 0, out: argv[0] === "ffmpeg" ? lists : "" };
  };
  const logged: string[] = [];
  await setup([], {
    platform: "darwin",
    arch: "arm64",
    home: dir,
    mbHome: join(home, ".mockingbird"),
    env: { MOCKINGBIRD_WHISPER_SERVER: "/usr/bin/whisper-server" },
    which: every,
    run: probe,
    // A no to every download: nothing changes between the checks and doctor.
    ask: () => false,
    log: (line) => logged.push(line),
  });
  for (const key of [
    "ffmpeg -hide_banner -encoders",
    "ffmpeg -hide_banner -filters",
    "/usr/bin/whisper-server --help",
    "claude mcp list",
  ]) {
    expect({ key, runs: counts.get(key) }).toEqual({ key, runs: 1 });
  }
  // doctor's report is still printed once, from what setup read.
  expect(logged.filter((l) => l.includes("ffmpeg")).length).toBeGreaterThan(0);
});

test("setup probes again after it installs something (#339)", async () => {
  const { dir, home } = fixture();
  let encoders = 0;
  await setup([], {
    platform: "darwin",
    arch: "arm64",
    home: dir,
    mbHome: join(home, ".mockingbird"),
    env: { MOCKINGBIRD_WHISPER_SERVER: "/usr/bin/whisper-server" },
    which: (n) => `/usr/bin/${n}`,
    run: (argv) => {
      if (argv.join(" ") === "ffmpeg -hide_banner -encoders") encoders++;
      return { code: 0, out: argv[0] === "ffmpeg" ? lists : "" };
    },
    ask: () => true,
    pull: async () => 0,
    pullChrome: async () => 0,
    log: () => {},
  });
  // Once before the download and once for doctor's report on what it left.
  expect(encoders).toBe(2);
});

test("a whisper-server gets 60 s to start, and a slower one isn't told to reinstall (#857)", () => {
  const limits: Record<string, number | undefined> = {};
  const server = checks({
    platform: "darwin",
    arch: "arm64",
    mbHome: mkdtempSync(join(tmpdir(), "mb-slow-")),
    env: {},
    // Like Bun.which, a full path comes back as it is.
    which: (n) => (n.startsWith("/") ? n : `/usr/bin/${n}`),
    run: (argv, timeout) => {
      limits[argv[1] === "--help" ? "whisper" : "ffmpeg"] = timeout;
      return argv[1] === "--help"
        ? { code: 1, out: "ggml_metal_library_init: using embedded metal library", timedOut: true }
        : { code: 0, out: "" };
    },
  }).find((c) => c.name === "whisper-server");
  expect(limits).toEqual({ ffmpeg: 10_000, whisper: 60_000 });
  expect(server?.detail).toContain("took too long to answer");
  expect(server?.detail).not.toContain("ggml_metal");
  expect(server?.fix).not.toContain("install");
});

test("a probe that outruns its limit says so", () => {
  const at = performance.now();
  const r = runIt([process.execPath, "-e", "await Bun.sleep(5000)"], 100);
  expect(performance.now() - at).toBeLessThan(4_000); // left running, it takes 5 s
  expect(r.timedOut).toBe(true);
});

test("models pull gives whisper-server 60 s too (#857)", async () => {
  const timer = spyOn(globalThis, "setTimeout");
  try {
    await wontStart(process.execPath);
    expect(timer).toHaveBeenCalledWith(expect.any(Function), 60_000);
  } finally {
    timer.mockRestore();
  }
});
