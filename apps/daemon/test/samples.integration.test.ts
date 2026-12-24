import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GRADE_DEFAULTS } from "@mockingbird/grade";
import { graded } from "@mockingbird/grade/bake";
import { samples } from "../src/inspect/samples.ts";

const clip = join(import.meta.dir, "..", "..", "..", "bench", "fixtures", "clip.mp4");
const mean = (a: Float32Array) => a.reduce((s, v) => s + v, 0) / a.length;

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("samples (integration)", () => {
  test("frames come as 0-1 RGB numbered by shot, and a grade's filter changes them", async () => {
    const plain = await samples(clip, { frames: 10, cuts: [1] });
    expect(plain.shots).toEqual([0, 0, 0, 0, 0, 1, 1, 1, 1, 1]);
    expect(plain.rgb.length).toBe(10 * plain.width * plain.height * 3);
    expect(plain.rgb.every((v) => v >= 0 && v <= 1)).toBe(true);
    const brighter = await samples(clip, {
      frames: 10,
      filter: graded({ ...GRADE_DEFAULTS, exposure: 1 }),
    });
    expect(mean(brighter.rgb)).toBeGreaterThan(mean(plain.rgb) + 0.03);
  });

  test("off keyframes alone, each frame is from the moment it says, and the cuts between are found", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mb-samples-"));
    try {
      // It gets lighter all the way, so how light a frame is says when it's from; and at 41 s it's a chart.
      const file = join(dir, "long.mp4");
      const made = Bun.spawnSync([
        ...["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=c=0x202020:s=64x36:r=10:d=60"],
        ...["-f", "lavfi", "-i", "testsrc=s=64x36:r=10:d=60", "-filter_complex"],
        "[0]geq=lum='32+3*T':cb=128:cr=128[a];[a][1]overlay=enable='gte(t,41)',format=yuv420p",
        ...["-c:v", "libx264", "-crf", "10", "-g", "70", "-sc_threshold", "0", file],
      ]);
      expect(made.stderr.toString()).toBe("");
      for (const from of [0, 3.5]) {
        const s = await samples(file, { from, to: 60, frames: 12, keys: true, watch: true });
        expect(s.at).toHaveLength(s.shots.length);
        const size = s.width * s.height * 3;
        for (const [i, at] of (s.at ?? []).entries()) {
          expect(at % 7).toBeCloseTo(0, 2);
          const there = await samples(file, { from: at, to: at + 0.04, frames: 1 });
          const frame = s.rgb.subarray(i * size, (i + 1) * size);
          expect(Math.abs(mean(frame) - mean(there.rgb))).toBeLessThan(0.002);
        }
        expect(s.cuts?.map((c) => Math.round(c * 10) / 10)).toEqual([41]);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});
