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

  test("a clip to the very end of its source, its rounded times a hair past (#904)", async () => {
    const src = join(dir, "talk.mp4");
    // 100 frames at 29.97: 3.336667 s.
    ffmpeg([
      ...picture("320x180", "30000/1001", 4),
      ...["-f", "lavfi", "-i", "sine=duration=3.336667", "-frames:v", "100", src],
    ]);
    const made = async (name: string, clips: Clip[]) => {
      const out = join(dir, `${name}.mp4`);
      await render(src, clips, { out });
      const p = Bun.spawnSync([
        ...["ffprobe", "-v", "error", "-count_packets", "-show_entries"],
        ...["stream=codec_type,nb_read_packets,duration", "-of", "json", out],
      ]);
      const streams: { codec_type: string; nb_read_packets: string; duration: string }[] =
        JSON.parse(p.stdout.toString()).streams;
      const of = (type: string) => streams.find((s) => s.codec_type === type);
      // Picture and sound stay the same length.
      expect(Number(of("audio")?.duration)).toBeCloseTo(Number(of("video")?.duration), 1);
      return Number(of("video")?.nb_read_packets);
    };
    const next: Clip = { from: 0, to: 1 };
    // What follows stays where its unclamped times put it: 100 frames, then 30.
    expect(await made("plain", [{ from: 2, to: 3.337 }, next])).toBe(70);
    // As `pauses` gives it, to hundredths.
    expect(await made("pauses", [{ from: 0, to: 3.34 }])).toBe(100);
    const lead = { from: 1.5, to: 3.337 };
    await made("lead", [next, { from: 2, to: 3.337, sound: lead }]);
    await made("j-cut", [next, { from: 2, to: 3.34, sound: { from: 1.8, to: 3.34 } }]);
    await made("l-cut", [{ from: 1, to: 3, sound: { from: 1, to: 3.38 } }, next]);
    await expect(render(src, [{ from: 0, to: 3.4 }], {})).rejects.toThrow("after the end");
    await expect(
      render(src, [{ from: 1, to: 2, sound: { from: 1, to: 3.4 } }], {}),
    ).rejects.toThrow("needs sound until");
  }, 60_000);
});
