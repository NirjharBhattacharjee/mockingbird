import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { probe } from "../src/inspect/probe.ts";
import { moving } from "../src/render/camera.ts";
import { render } from "../src/render/cut.ts";
import type { Clip } from "../src/render/types.ts";

// These render with ffmpeg, which on a busy Mac can take over Bun's 5 s (#1119).
setDefaultTimeout(30_000);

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
  // testsrc2 rounds an odd size down; a plain colour keeps it.
  const plain = (size: string) => ["-f", "lavfi", "-i", `color=c=red:size=${size}:duration=1`];
  const sizeOf = (path: string) =>
    Bun.spawnSync([
      ...["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries"],
      ...["stream=width,height", "-of", "csv=p=0:s=x", path],
    ])
      .stdout.toString()
      .trim();

  test("a source with an odd height, turned or with wide pixels too (#902)", async () => {
    const odd = join(dir, "odd.mkv");
    ffmpeg([...plain("641x361"), "-c:v", "ffv1", odd]);
    expect(sizeOf(odd)).toBe("641x361");
    expect((await probe(odd)).size).toBe("640x360");
    await render(odd, [{ from: 0, to: 1 }], { out: join(dir, "odd.mp4") });
    expect((await probe(join(dir, "odd.mp4"))).size).toBe("640x360");

    const stored = join(dir, "stored.mp4");
    const turned = join(dir, "turned.mp4");
    ffmpeg([...plain("641x360"), "-c:v", "mpeg4", stored]);
    expect(sizeOf(stored)).toBe("641x360");
    ffmpeg(["-display_rotation", "90", "-i", stored, "-c", "copy", turned]);
    expect((await probe(turned)).size).toBe("360x640");
    await render(turned, [{ from: 0, to: 1 }], { out: join(dir, "turned-cut.mp4") });

    const wide = join(dir, "wide.mkv");
    ffmpeg([...plain("321x241"), "-vf", "setsar=4/3", "-c:v", "ffv1", wide]);
    expect(sizeOf(wide)).toBe("321x241");
    expect((await probe(wide)).size).toBe("428x240");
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
    // The last frame starts at 3.303 s: from there on a sliver has one, a little later it has none.
    expect(await made("last-frame", [next, { from: 3.3, to: 3.37 }, next])).toBe(62);
    const none = { from: 3.32, to: 3.37 };
    for (const clips of [
      [next, none, next],
      [none],
      [{ from: 3, to: 3.37, sound: { from: 3.35, to: 3.37 } }],
    ]) {
      await expect(render(src, clips, {})).rejects.toThrow("after the end");
    }
    await expect(render(src, [{ from: 0, to: 3.4 }], {})).rejects.toThrow("after the end");
    await expect(
      render(src, [{ from: 1, to: 2, sound: { from: 1, to: 3.4 } }], {}),
    ).rejects.toThrow("needs sound until");
  }, 60_000);
});
