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

// A fake ffprobe is a `#!/bin/sh` script, which Windows can't run.
test.skipIf(process.platform === "win32")(
  "too many frames says how many and the limit, not a generic output error (#361)",
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "mb-probe-"));
    const fake = join(dir, "ffprobe");
    // 1,000,001 frames of a 1920x1080 source, as ffprobe's CSV prints them.
    writeFileSync(
      fake,
      `#!/bin/sh\nawk 'BEGIN { for (i = 0; i <= 1000000; i++) print i * 512 ",512,1920,1080" }'\n`,
    );
    chmodSync(fake, 0o755);
    const metadata: VideoMetadata = {
      path: join(dir, "long.mp4"),
      width: 1920,
      height: 1080,
      geometry: {
        encoded: { width: 1920, height: 1080 },
        sampleAspectRatio: null,
        rotationTags: [],
        displayMatrices: [],
      },
      audio: false,
      videoTiming: { timeBase: "1/15360", duration: "2000" },
      streamStarts: [],
      formatTiming: { duration: "2000" },
    };
    // Bun finds programs on the PATH it started with, so the probe runs in a child with the fake first.
    const script = join(dir, "probe.ts");
    writeFileSync(
      script,
      `import { probeVideoSource } from ${JSON.stringify(join(import.meta.dir, "../src/index.ts"))};
probeVideoSource(${JSON.stringify(metadata)}, Date.now() + 60_000).then(
  () => console.log("no error"),
  (e) => console.log(e.message),
);`,
    );
    const run = Bun.spawnSync([process.execPath, script], {
      env: { ...process.env, PATH: `${dir}${delimiter}${process.env.PATH}` },
    });
    expect(run.stdout.toString()).toContain(
      "Video has 1000001 frames; screen tools read at most 1000000.",
    );
  },
);
