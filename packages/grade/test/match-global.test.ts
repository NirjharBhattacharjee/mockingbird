import { expect, test } from "bun:test";
import { gradePixel, parseCube } from "../src/bake.ts";
import type { BalanceRead } from "../src/balance-read.ts";
import { GRADE_DEFAULTS, type Grade } from "../src/index.ts";
import type { V3 } from "../src/inputs.ts";
import { matchSamples } from "../src/match.ts";
import { BANDING_MAX, bandSample, bandsUnder, distance, LIFT_MAX } from "../src/match-global.ts";
import { chromaLost, read } from "../src/metrics.ts";
import { random } from "../src/stats.ts";
import { H, rendered, samplesOf, W } from "./match-frames.ts";
import { asLog, pristine } from "./scenes.ts";

const clamp = (v: number) => Math.min(1, Math.max(0, v));

/** An interview: a near-black backdrop falling off from the middle, a blue flight suit, a face. */
function interview(seed: number): Float32Array {
  const r = random(seed);
  const out = new Float32Array(W * H * 3);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const d = Math.hypot((x - W / 2) / W, (y - H / 2) / H);
      const v = 0.13 - 0.2 * d;
      let c: V3 = [v, v, v];
      if (x >= 44 && x < 84 && y >= 30) c = [0.1, 0.2, 0.62];
      else if (x >= 56 && x < 72 && y >= 10 && y < 30) c = [0.72, 0.53, 0.43];
      for (let k = 0; k < 3; k++)
        out[(y * W + x) * 3 + k] = clamp((c[k] as number) + 0.004 * (r() - 0.5));
    }
  return out;
}

/** A warm interior: lifted blacks, browns, oranges and a lamp, and no blue at all. */
function interior(seed: number): Float32Array {
  const r = random(seed);
  const patches = Array.from({ length: 24 }, () => {
    const k = 0.1 + 1.5 * r();
    return [0.62 * k, 0.44 * k, 0.24 * k] as V3;
  });
  const out = new Float32Array(W * H * 3);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const c = patches[Math.floor(x / 22) + 6 * Math.floor(y / 18)] ?? [0.9, 0.6, 0.3];
      for (let k = 0; k < 3; k++)
        out[(y * W + x) * 3 + k] = clamp(0.03 + 0.95 * (c[k] as number) + 0.02 * (r() - 0.5));
    }
  return out;
}

test("a film with no blue: the backdrop doesn't band and the suit stays blue (#574)", () => {
  const clip = samplesOf([1, 2, 3, 4].map(interview));
  const ref = samplesOf([5, 6].map(interior));
  const r = matchSamples(ref, clip, GRADE_DEFAULTS);
  expect(r.after.sw).toBeLessThan(r.before.sw);
  expect(r.notes.join(" ")).toMatch(/The colour transfer is (mixed in at \d+%|left out)/);
  const out = rendered(clip, r);
  expect(chromaLost(clip.rgb, out.rgb)).toBeLessThan(0.1);
  const g = { ...GRADE_DEFAULTS, ...r.grade } as Grade;
  const lib = r.cube ? parseCube(r.cube) : undefined;
  const dark = bandSample(Float64Array.from(clip.rgb));
  expect(bandsUnder(dark, (c) => gradePixel(c, g, undefined, lib))).toBeLessThan(
    BANDING_MAX + 0.05,
  );
  // The backdrop stays black: the film's blacks lift little, if at all.
  expect(read(out).black).toBeLessThan(read(clip).black + LIFT_MAX + 0.01);
}, 60_000);

test("log against Rec.709: tone isn't matched, and the note says why (#574)", () => {
  const clip = pristine();
  const r = matchSamples(asLog(pristine(1), "slog3"), clip, GRADE_DEFAULTS);
  expect(r.notes.join(" ")).toMatch(/Tone not matched: the reference reads as log/);
  const [before, after] = [read(clip), read(rendered(clip, r))];
  expect(Math.abs(after.median - before.median)).toBeLessThan(0.02);
}, 60_000);

test("the means count a dark clip's cast, not its level: warming it is closer to a warm film (#574)", () => {
  const read = (means: V3): BalanceRead => ({
    gains: [1, 1],
    median: 0.2,
    black: 0.02,
    shadow: 0.03,
    highlight: 0.6,
    means,
    colourfulness: 0.1,
  });
  const film = read([0.41, 0.39, 0.32]);
  // Before #574's fix a gain that warmed the clip read as further away.
  expect(distance(film, read([0.08, 0.072, 0.057]))).toBeLessThan(
    distance(film, read([0.073, 0.072, 0.073])),
  );
});

test("banding is read on a bright clip too, and says 0 only when there's no gradient to band (#574)", () => {
  // A bright smooth wall, no dark pixels at all: luma 0.5 to 0.8.
  const ramp = Float64Array.from(
    { length: 60000 * 3 },
    (_, i) => 0.5 + (0.3 * Math.floor(i / 3)) / 60000,
  );
  const stretch = (c: V3) => c.map((v) => 0.65 + 3 * (v - 0.65)) as V3;
  const sample = bandSample(ramp);
  expect(bandsUnder(sample, (c) => c)).toBeLessThan(0.05);
  expect(bandsUnder(sample, stretch)).toBeGreaterThan(BANDING_MAX);
  // Flat colours have nothing to band; a grade that flattens a gradient reads as banded.
  const flat = bandSample(
    Float64Array.from({ length: 3000 }, (_, i) => [0.2, 0.6, 0.9][i % 3] as number),
  );
  expect(bandsUnder(flat, stretch)).toBe(0);
  expect(bandsUnder(sample, () => [0.5, 0.5, 0.5])).toBe(1);
});
