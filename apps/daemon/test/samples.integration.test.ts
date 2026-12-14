import { describe, expect, test } from "bun:test";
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
});
