import { describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { probeVideoSource, type VideoMetadata } from "../src/index.ts";

const fixture = join(import.meta.dir, "../../../bench/fixtures/clip.mp4");
const later = () => Date.now() + 60_000;

describe.skipIf(!Bun.which("ffprobe"))("probeVideoSource", () => {
  test("reads every frame's timestamp, the same as ffprobe's JSON says", async () => {
    const source = await probeVideoSource(fixture, later());
    const json = Bun.spawnSync([
      "ffprobe",
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-show_frames",
      "-show_entries",
      "frame=pts",
      "-of",
      "json",
      fixture,
    ]);
    const pts = (JSON.parse(json.stdout.toString()) as { frames: { pts: number }[] }).frames.map(
      (f) => BigInt(f.pts),
    );
    expect(source.ticks).toEqual(pts);
    expect(source.duration).toBeGreaterThan(1.9);
  });
});

// Runs the probe against a fake ffprobe that runs `body` (shell) and prints what it reports.
// A fake ffprobe is a `#!/bin/sh` script, which Windows can't run.
function probeWithFake(body: string, width: number, height: number, seconds?: string, ms = 60_000) {
  const dir = mkdtempSync(join(tmpdir(), "mb-probe-"));
  const fake = join(dir, "ffprobe");
  writeFileSync(fake, `#!/bin/sh\n${body}\n`);
  chmodSync(fake, 0o755);
  const metadata: VideoMetadata = {
    path: join(dir, "clip.mp4"),
    width,
    height,
    geometry: {
      encoded: { width, height },
      sampleAspectRatio: null,
      rotationTags: [],
      displayMatrices: [],
    },
    // With sound and no stream duration, the last frame's duration sets where the video ends.
    audio: true,
    videoTiming: { timeBase: "1/15360" },
    streamStarts: [],
    formatTiming: { duration: seconds },
  };
  // Bun finds programs on the PATH it started with, so the probe runs in a child with the fake first.
  const script = join(dir, "probe.ts");
  writeFileSync(
    script,
    `import { probeVideoSource } from ${JSON.stringify(join(import.meta.dir, "../src/index.ts"))};
probeVideoSource(${JSON.stringify(metadata)}, Date.now() + ${ms}).then(
  (s) => console.log(JSON.stringify({ ticks: s.ticks.map(String), duration: s.duration })),
  (e) => console.log(e.message),
);`,
  );
  const run = Bun.spawnSync([process.execPath, script], {
    env: { ...process.env, PATH: `${dir}${delimiter}${process.env.PATH}` },
  });
  return run.stdout.toString();
}

const posix = process.platform !== "win32";

test.skipIf(!posix)(
  "too many frames says how many and the limit, not a generic output error (#361)",
  () => {
    // 1,000,001 frames of a 1920x1080 source, as ffprobe's CSV prints them.
    const out = probeWithFake(
      `awk 'BEGIN { for (i = 0; i <= 1000000; i++) print "pts=" i * 512 ",duration=512,width=1920,height=1080" }'`,
      1920,
      1080,
      "2000",
    );
    expect(out).toContain("Video has 1000001 frames; screen tools read at most 1000000.");
  },
);

test.skipIf(!posix)("reads frames from FFmpeg before 6.0, which has pkt_duration only", () => {
  // Older ffprobe leaves out `duration`, a key it doesn't know, rather than printing it empty.
  const out = probeWithFake(
    `printf 'pts=0,pkt_duration=512,width=64,height=36\npts=512,pkt_duration=512,width=64,height=36\n'`,
    64,
    36,
    "1",
  );
  expect(JSON.parse(out)).toEqual({ ticks: ["0", "512"], duration: 1024 / 15360 });
});

test.skipIf(!posix)("reads a frame that has side data", () => {
  const out = probeWithFake(
    `printf 'pts=0,duration=512,width=64,height=36,\npts=512,duration=512,width=64,height=36\n'`,
    64,
    36,
    "1",
  );
  expect(JSON.parse(out).ticks).toEqual(["0", "512"]);
});

const FRAMES = `printf 'pts=0,duration=512,width=64,height=36\npts=512,duration=512,width=64,height=36\n'`;

test.skipIf(!posix)(
  "decodes on every core, and says what helps when that's too slow (#882)",
  () => {
    const threads = `case "$*" in *"-threads 0"*) ${FRAMES};; *) echo one core >&2; exit 1;; esac`;
    expect(JSON.parse(probeWithFake(threads, 64, 36, "1")).ticks).toEqual(["0", "512"]);
    const slow = probeWithFake("exec sleep 20", 64, 36, "1", 500);
    expect(slow).toContain("A narrower range won't help");
    expect(slow).toContain("cut out the part you need");
  },
  20_000,
);

test.skipIf(!posix)("a file that doesn't store its length ends with its last frame (#883)", () => {
  expect(JSON.parse(probeWithFake(FRAMES, 64, 36)).duration).toBe(1024 / 15360);
});
