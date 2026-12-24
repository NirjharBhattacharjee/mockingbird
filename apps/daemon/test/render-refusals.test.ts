import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { probe } from "../src/inspect/probe.ts";
import { moving } from "../src/render/camera.ts";
import { render } from "../src/render/cut.ts";
import type { Clip } from "../src/render/types.ts";

// Things render refused that it should take (#902, #903, #904). ffmpeg only, on tiny files.
describe.skipIf(!Bun.which("ffmpeg"))("render takes", () => {
  let dir = "";
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mb-refusals-"));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const ffmpeg = (args: string[]) => {
    const p = Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", "-y", ...args]);
    if (p.exitCode !== 0) throw new Error(p.stderr.toString());
    return p.stdout.toString();
  };
  const picture = (size: string, rate = "30", d = 1) => [
    ...["-f", "lavfi", "-i", `testsrc2=size=${size}:rate=${rate}:duration=${d}`],
  ];

  test("a source with an odd height, turned or with wide pixels too (#902)", async () => {
    const odd = join(dir, "odd.mkv");
    ffmpeg([...picture("641x361"), "-c:v", "ffv1", odd]);
    expect((await probe(odd)).size).toBe("640x360");
    await render(odd, [{ from: 0, to: 1 }], { out: join(dir, "odd.mp4") });
    expect((await probe(join(dir, "odd.mp4"))).size).toBe("640x360");

    const stored = join(dir, "stored.mp4");
    const turned = join(dir, "turned.mp4");
    ffmpeg([...picture("641x360"), "-c:v", "mpeg4", stored]);
    ffmpeg(["-display_rotation", "90", "-i", stored, "-c", "copy", turned]);
    expect((await probe(turned)).size).toBe("360x640");
    await render(turned, [{ from: 0, to: 1 }], { out: join(dir, "turned-cut.mp4") });

    const wide = join(dir, "wide.mkv");
    ffmpeg([...picture("321x241"), "-vf", "setsar=4/3", "-c:v", "ffv1", wide]);
    expect((await probe(wide)).size).toBe("426x240");
    await render(wide, [{ from: 0, to: 1 }], { out: join(dir, "wide-cut.mp4") });

    const even = join(dir, "even.mkv");
    ffmpeg([...picture("320x180"), "-c:v", "ffv1", even]);
    expect((await probe(even)).size).toBe("320x180");
  });

  test("200 camera moves on one clip (#903)", () => {
    const moves = Array.from({ length: 200 }, (_, i) => ({
      at: (i + 1) / 100,
      zoom: i % 2 ? 1 : 2,
      focus: { x: (i % 10) / 10, y: 0.5 },
    }));
    const clip: Clip = { from: 0, to: 2, moves };
    const frames = ffmpeg([
      ...picture("320x180", "30", 2),
      ...["-vf", moving(clip, "320x180", 30), "-f", "framemd5", "-"],
    ]);
    expect(frames.split("\n").filter((l) => l && !l.startsWith("#"))).toHaveLength(60);
  });
});
