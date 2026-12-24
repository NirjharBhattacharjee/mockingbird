import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { still } from "../src/workspace/stills.ts";

/**
 * A graded still's grade sizes its finishing for a frame 1.5 times the still's width
 * (`withGrade`), so the frame it runs on must be that wide, a narrow source too (#574).
 */
describe.skipIf(!Bun.which("ffmpeg"))("a graded still's frame (needs ffmpeg)", () => {
  let dir = "";
  let clip = "";
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mb-still-frame-"));
    clip = join(dir, "narrow.mp4");
    const made = Bun.spawnSync([
      ...["ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi"],
      ...["-i", "testsrc2=size=320x180:rate=30:duration=1", "-pix_fmt", "yuv420p", clip],
    ]);
    if (made.exitCode !== 0) throw new Error(made.stderr.toString());
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  test("is 1.5 times the still's width, even from a narrower source", async () => {
    expect(await still(dir, clip, 0.5, 480, "null")).toBeDefined();
    const frames = join(dir, "cache", "frames");
    const [kept] = readdirSync(frames).filter((f) => f.endsWith(".mkv"));
    const probe = Bun.spawnSync([
      ...["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries"],
      ...["stream=width", "-of", "csv=p=0", join(frames, kept as string)],
    ]);
    expect(Number(probe.stdout.toString().trim())).toBe(720);
  });

  test("is made once for a filter that names its file by chance, and found by its key (#891)", async () => {
    const first = await still(dir, clip, 0.5, 240, "hue=s=0", "grey");
    // Made again, this filter would fail.
    expect(await still(dir, clip, 0.5, 240, "no-such-filter", "grey")).toBe(first as string);
    expect(first).toBeDefined();
  });
});
