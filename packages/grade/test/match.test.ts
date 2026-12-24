import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { displayToOklab, hueDelta, toLch } from "../src/colour.ts";
import { GRADE_DEFAULTS, type Grade, type MatchResult, type Samples } from "../src/index.ts";
import type { V3 } from "../src/inputs.ts";
import { matchSamples } from "../src/match.ts";
import { compare } from "../src/metrics.ts";
import { frame, gradeSamples, look, rendered, samplesOf, W } from "./match-frames.ts";

// A match reads 10k to 40k pixels and fits two LUTs: seconds, and over a minute
// for some at a load over 100 (#1136).
const SLOW = 120_000;
const WHEEL_KEYS = ["shadowA", "shadowB", "midA", "midB", "highA", "highB"] as const;

const clip = samplesOf([frame(1)]);

function healthy(r: MatchResult) {
  expect(r.checks.folds).toBe(0);
  expect(r.checks.monotone).toBe(true);
}

const wheelsOf = (r: MatchResult) => WHEEL_KEYS.map((k) => r.grade[k] ?? 0);

/** Each zone wheel the match gave within `tolerance` of `truth`'s. */
function wheelsNear(r: MatchResult, truth: Partial<Grade>, tolerance: number) {
  for (const k of WHEEL_KEYS)
    expect(Math.abs((r.grade[k] ?? 0) - (truth[k] ?? 0))).toBeLessThan(tolerance);
}

describe("ground truth: a known grade matched back", () => {
  test(
    "zone wheels: recovered within 0.005, settings within ΔE2000 1 of the match",
    () => {
      const truth = { shadowA: -0.02, shadowB: -0.03, highA: 0.01, highB: 0.03 };
      const r = matchSamples(gradeSamples(clip, truth), clip, GRADE_DEFAULTS);
      wheelsNear(r, truth, 0.005);
      expect(r.residual.p95).toBeLessThan(1);
      expect(r.before.sw).toBeGreaterThan(0.5);
      expect(r.after.sw).toBeLessThan(0.2);
      healthy(r);
    },
    SLOW,
  );

  test(
    "a curve, saturation and wheels together: under 1 JND after, wheels within 0.01",
    () => {
      const truth = {
        curve: "0/0.03 0.25/0.2 0.5/0.52 0.75/0.8 1/0.97",
        saturation: 1.2,
        shadowB: -0.03,
        highB: 0.03,
        midA: 0.01,
      };
      const r = matchSamples(gradeSamples(clip, truth), clip, GRADE_DEFAULTS);
      wheelsNear(r, truth, 0.01);
      expect(r.grade.saturation ?? 1).toBeGreaterThan(1.05);
      expect(r.before.sw).toBeGreaterThan(2);
      expect(r.after.sw).toBeLessThan(1);
      healthy(r);
    },
    SLOW,
  );

  test(
    "a look (warm-film): under 1 JND after, and the render does what `after` says",
    () => {
      const r = matchSamples(
        gradeSamples(clip, { lookMix: 1 }, look("warm-film")),
        clip,
        GRADE_DEFAULTS,
      );
      expect(r.after.sw).toBeLessThan(0.5);
      expect(r.after.sw).toBeLessThan(r.before.sw * 0.6);
      // A look isn't made of settings: what they can't say is the residual LUT's job.
      expect(r.residual.p95).toBeLessThan(2);
      healthy(r);
      const ref = gradeSamples(clip, { lookMix: 1 }, look("warm-film"));
      expect(Math.abs(compare(rendered(clip, r), ref).sw - r.after.sw)).toBeLessThan(0.1);
    },
    SLOW,
  );
});

describe("content", () => {
  test(
    "two shots with different dominant colours under one grade give that grade back",
    () => {
      const truth = { shadowB: -0.03, highB: 0.03, midA: 0.015 };
      const shots = [frame(2, [0.85, 0.55, 0.25]), frame(3, [0.2, 0.45, 0.8])];
      const ref = gradeSamples(samplesOf(shots), truth);
      const r = matchSamples(ref, samplesOf([frame(1)]), GRADE_DEFAULTS);
      wheelsNear(r, truth, 0.01);
      healthy(r);
    },
    SLOW,
  );

  test(
    "an orange-heavy shot under the identity reads as close to no grade",
    () => {
      const ref = samplesOf([frame(4, [0.9, 0.5, 0.15])]);
      const r = matchSamples(ref, clip, GRADE_DEFAULTS);
      for (const w of wheelsOf(r)) expect(Math.abs(w)).toBeLessThan(0.005);
      healthy(r);
    },
    SLOW,
  );
});

/** Skin's mean OkLCh hue in `s`'s skin patch (rows 16 to 29, columns 0 to 23 of each frame). */
function skinHue(s: Samples): number {
  let [x, y] = [0, 0];
  for (let r = 16; r < 30; r++)
    for (let c = 0; c < 24; c++) {
      const i = (r * W + c) * 3;
      const [, , h] = toLch(displayToOklab([s.rgb[i], s.rgb[i + 1], s.rgb[i + 2]] as V3));
      x += Math.cos((h * Math.PI) / 180);
      y += Math.sin((h * Math.PI) / 180);
    }
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

test(
  "skinLock 4: a strong teal-orange look moves skin's hue at most 4°",
  () => {
    const ref = gradeSamples(
      samplesOf([frame(5, undefined, false)]),
      { lookMix: 1 },
      look("teal-orange"),
    );
    const r = matchSamples(ref, clip, GRADE_DEFAULTS, { skinLock: 4 });
    // Without the lock the same look turns skin further than that.
    const free = matchSamples(ref, clip, GRADE_DEFAULTS, { skinLock: 30 });
    const moved = (m: MatchResult) => Math.abs(hueDelta(skinHue(clip), skinHue(rendered(clip, m))));
    expect(moved(r)).toBeLessThanOrEqual(4);
    expect(moved(free)).toBeGreaterThan(moved(r));
  },
  SLOW,
);

test(
  "the same inputs give the same .cube, twice",
  () => {
    const ref = gradeSamples(clip, { lookMix: 1 }, look("teal-orange"));
    const hash = () =>
      createHash("sha256")
        .update(matchSamples(ref, clip, GRADE_DEFAULTS).cube ?? "")
        .digest("hex");
    const first = hash();
    expect(first).toBe(hash());
  },
  SLOW,
);

describe("modes, strength and what's kept", () => {
  const ref = gradeSamples(clip, { saturation: 1.3, midB: 0.02 });

  test(
    "exact is the LUT alone, at full strength",
    () => {
      const r = matchSamples(ref, clip, GRADE_DEFAULTS, { mode: "exact" });
      expect(Object.keys(r.grade).sort()).toEqual(["lut"]);
      expect(r.grade.lut).toBe(
        `match-${createHash("sha256")
          .update(r.cube ?? "")
          .digest("hex")
          .slice(0, 12)}`,
      );
      expect(r.after.sw).toBeLessThan(r.before.sw / 2);
    },
    SLOW,
  );

  test(
    "strength 0.5 halves the settings and mixes the LUT at 0.5; base's correction and finishing stay, its look goes",
    () => {
      const base = {
        ...GRADE_DEFAULTS,
        exposure: 0.3,
        grain: 0.2,
        saturation: 0.5,
        look: "warm-film",
      } as Grade;
      const full = matchSamples(ref, clip, base);
      const half = matchSamples(ref, clip, base, { strength: 0.5 });
      expect(half.grade.saturation).toBeCloseTo(1 + ((full.grade.saturation as number) - 1) / 2, 6);
      if (half.grade.lut) expect(half.grade.lutMix).toBe(0.5);
      for (const g of [full.grade, half.grade]) {
        expect(g.exposure).toBe(0.3);
        expect(g.grain).toBe(0.2);
        expect(g.look).toBeUndefined();
      }
    },
    SLOW,
  );

  test(
    "matching again at another strength reuses the fit: fast, and the same match (#617)",
    () => {
      const [r, c] = [gradeSamples(clip, { saturation: 0.8 }), samplesOf([frame(7)])];
      const time = (s: number) => {
        const t = performance.now();
        return [
          matchSamples(r, c, GRADE_DEFAULTS, { strength: s }),
          performance.now() - t,
        ] as const;
      };
      const [first, slow] = time(1);
      const kept = structuredClone(first);
      first.notes.push("changed by a caller");
      first.checks.maxSlope = -1;
      const [half, fast] = time(0.5);
      const [again] = time(1);
      expect(fast).toBeLessThan(slow / 3);
      // What a caller does to a result doesn't reach the cached fit.
      expect(again).toEqual(kept);
      expect(half.before).toEqual(kept.before);
      if (half.grade.lut) expect(half.grade.lutMix).toBe(0.5);
    },
    SLOW,
  );

  test("an option out of its range is an error naming it", () => {
    expect(() => matchSamples(ref, clip, GRADE_DEFAULTS, { skinLock: 40 })).toThrow(/skinLock/);
    expect(() => matchSamples(ref, clip, GRADE_DEFAULTS, { mode: "loose" as "exact" })).toThrow(
      /mode/,
    );
  });
});
