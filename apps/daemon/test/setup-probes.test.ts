import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FFMPEG_NEEDS } from "../src/install/probes.ts";
import { setup } from "../src/setup.ts";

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
