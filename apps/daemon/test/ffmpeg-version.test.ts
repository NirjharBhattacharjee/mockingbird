import { expect, spyOn, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { engineStatus } from "../src/cli.ts";
import { ffmpegTooOld } from "../src/install/ffmpeg-version.ts";
import { printStatus } from "../src/install/status.ts";
import { doctor } from "../src/setup.ts";
import { checks } from "../src/setup-checks.ts";

const says = (version: string) => `ffmpeg version ${version} Copyright (c) 2000-2026`;

test("only a plain version below 8.0 is too old (#1047, #1073)", () => {
  for (const old of [
    "4.4.2-0ubuntu0.22.04.1",
    "5.0",
    "5.1.8",
    "n6.0",
    "6.1.1-3ubuntu5",
    "7.0",
    "n7.0",
    "7.1.2",
  ]) {
    expect(ffmpegTooOld(says(old))).toContain("is older than 8.0");
  }
  for (const fine of [
    "8.0",
    "n8.0",
    "8.0.1-3ubuntu2",
    "9.0.2",
    "10.0",
    "N-118123-gabcdef",
    "git-2024-05-23-abc",
    "2024-05-23-git-abc-full_build-www.gyan.dev",
  ]) {
    expect(ffmpegTooOld(says(fine))).toBeNull();
  }
  expect(ffmpegTooOld("something else")).toBeNull();
  expect(ffmpegTooOld(says("5.1.8"), "darwin")).toContain("ffmpeg 5.1.8 ");
  expect(ffmpegTooOld(says("5.1"), "linux")).toContain("ffmpeg.org/download");
  expect(ffmpegTooOld(says("5.1"), "win32")).toContain("winget upgrade");
});

test("the Mac's remedy fits the ffmpeg that was found", () => {
  const brew = "/opt/homebrew/bin/ffmpeg";
  const advice = (found: string, ...fromBrew: string[]) =>
    ffmpegTooOld(says("5.1"), "darwin", found, (p) => fromBrew.includes(p))?.split(
      "For a newer one: ",
    )[1];
  for (const path of [brew, "/usr/local/bin/ffmpeg"]) {
    expect(advice(path, path)).toBe("`brew upgrade ffmpeg`");
  }
  // Another copy ahead of Homebrew's, an older keg of its own among them.
  for (const path of ["/opt/local/bin/ffmpeg", "/opt/homebrew/opt/ffmpeg@6/bin/ffmpeg"]) {
    expect(advice(path, brew, path)).toStartWith("put /opt/homebrew/bin before ");
    expect(advice(path, brew, path)).not.toContain("brew upgrade");
  }
  // One that isn't Homebrew's, with none of Homebrew's there, at its place or elsewhere.
  for (const path of ["/opt/local/bin/ffmpeg", "/usr/local/bin/ffmpeg"]) {
    expect(advice(path)).toStartWith("`brew install ffmpeg`, or a build from ");
  }
});

// The stand-ins are `#!/bin/sh` scripts, which Windows can't run.
test.skipIf(process.platform === "win32")(
  "doctor and status warn of an old ffmpeg, and accept a nightly (#1047)",
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "mb-ffver-"));
    try {
      for (const [version, old] of [
        ["4.4.2", true],
        ["N-118123-gabcdef", false],
      ] as const) {
        const ffmpeg = join(dir, `ffmpeg-${version}`);
        writeFileSync(ffmpeg, `#!/bin/sh\necho '${says(version)}'\n`);
        chmodSync(ffmpeg, 0o755);
        const which = (n: string) => (n === "ffmpeg" ? ffmpeg : null);
        const deps = {
          home: dir,
          mbHome: dir,
          env: {},
          which,
          run: () => ({ code: 0, out: says(version) }),
        };
        const found = checks(deps).find((c) => c.name === "ffmpeg version");
        expect(found?.needed ?? null).toBe(old ? false : null);
        const lines: string[] = [];
        doctor([], { ...deps, log: (l) => lines.push(l) });
        expect(lines.some((l) => l.startsWith("! ffmpeg version"))).toBe(old);
        // One remedy, in the detail: a `fix` would be a second one.
        expect(found?.fix).toBeUndefined();

        const s = await engineStatus(dir, which, {}, () => []);
        expect(s.ffmpegTooOld === null).toBe(!old);
        expect(s.ffmpegTooOld).toBe(found?.detail ?? null);
        const log = spyOn(console, "log").mockImplementation(() => {});
        printStatus(s);
        const printed = log.mock.calls.flat().join("\n");
        log.mockRestore();
        expect(printed.includes("older than 8.0")).toBe(old);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
