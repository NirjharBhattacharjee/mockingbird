import { expect, test } from "bun:test";
import { gradePixel, parseCube } from "../src/bake.ts";
import { type BalanceRead, readBalance } from "../src/balance-read.ts";
import {
  displayToOklab,
  hueDelta,
  oklabToDisplay,
  skinWeight,
  zoneWeights,
} from "../src/colour.ts";
import { GRADE_DEFAULTS, type Grade } from "../src/index.ts";
import type { V3 } from "../src/inputs.ts";
import { matchSamples } from "../src/match.ts";
import {
  BANDING_MAX,
  bandSample,
  bandsUnder,
  distance,
  globalMatch,
  LIFT_MAX,
} from "../src/match-global.ts";
import {
  type RegionRead,
  readRegions,
  regionDistance,
  regionsOf,
  skinGap,
  spared,
  sparedAll,
} from "../src/match-region.ts";
import { chromaLost, read } from "../src/metrics.ts";
import { gradeAll, skinBump } from "../src/solve.ts";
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
  // Only computing: 12 s here, and over 400 s on a Mac at load 47 (#1119). Bun can't stop a test
  // that never yields, so the limit only marks a slow one; a wrong result fails as soon as it did.
}, 600_000);

test("log against Rec.709: tone isn't matched, and the note says why (#574)", () => {
  const clip = pristine();
  const r = matchSamples(asLog(pristine(1), "slog3"), clip, GRADE_DEFAULTS);
  expect(r.notes.join(" ")).toMatch(/Tone not matched: the reference reads as log/);
  const [before, after] = [read(clip), read(rendered(clip, r))];
  expect(Math.abs(after.median - before.median)).toBeLessThan(0.02);
}, 600_000);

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

/** `rgb` with a muted, olive face painted in, as a film's skin often is. */
function withFace(rgb: Float32Array): Float32Array {
  const out = rgb.slice();
  for (let y = 20; y < 50; y++)
    for (let x = 30; x < 60; x++) out.set([0.5, 0.39, 0.29], (y * W + x) * 3);
  return out;
}

test("by region: skin is followed through the grade, so the face takes the film's skin hue (#574)", () => {
  const clip = samplesOf([1, 2, 3, 4].map(interview));
  const ref = samplesOf([5, 6].map((s) => withFace(interior(s))));
  const out = rendered(clip, matchSamples(ref, clip, GRADE_DEFAULTS));
  const kinds = regionsOf(clip.rgb);
  const [film, was, now] = [
    readRegions(ref.rgb, regionsOf(ref.rgb)),
    readRegions(clip.rgb, kinds),
    readRegions(out.rgb, kinds),
  ];
  const hue = (r: RegionRead) => Math.abs(hueDelta(film.skin?.hue ?? 0, r.skin?.hue ?? 180));
  // Before #574's regions the warmed face left skin's locus, the hue stage
  // couldn't see it, and it went from 10° off to 12°.
  expect(hue(was)).toBeGreaterThan(8);
  expect(hue(now)).toBeLessThan(7);
  const shadows = (r: RegionRead) =>
    Math.hypot(r.zones[0].a - film.zones[0].a, r.zones[0].b - film.zones[0].b);
  expect(shadows(now)).toBeLessThan(shadows(was));
  expect(chromaLost(clip.rgb, out.rgb)).toBeLessThan(0.1);
}, 600_000);

test("by region: the wheels move the backdrop and leave the face (#574)", () => {
  const clip = samplesOf([1, 2, 3, 4].map(interview));
  const ref = samplesOf([5, 6].map((s) => withFace(interior(s))));
  const g = globalMatch(ref, clip);
  // Before, the wheels tinted the face with the backdrop's warmth and were
  // dropped for it. They now leave skin out, so they're kept.
  expect(g.notes.join(" ")).toMatch(/matched apart too, with the colour wheels/);
  const kinds = regionsOf(clip.rgb);
  const film = readRegions(ref.rgb, regionsOf(ref.rgb));
  const was = readRegions(clip.rgb, kinds);
  const full = { ...GRADE_DEFAULTS, ...g.settings };
  const now = readRegions(sparedAll(clip.rgb, full), kinds);
  const shadows = (r: RegionRead) =>
    Math.hypot(r.zones[0].a - film.zones[0].a, r.zones[0].b - film.zones[0].b);
  expect(shadows(now)).toBeLessThan(shadows(was));
  // The face is graded as if there were no wheels.
  const bare = { ...full, shadowA: 0, shadowB: 0, midA: 0, midB: 0, highA: 0, highB: 0 };
  const face = clip.rgb.findIndex((_, i) => i % 3 === 0 && kinds[i / 3] === 1) / 3;
  const c = [0, 1, 2].map((k) => clip.rgb[face * 3 + k]) as V3;
  expect(skinWeight(c)).toBe(1);
  expect(spared(full)(c)).toEqual(gradePixel(c, bare));
  expect(gradePixel(c, full)).not.toEqual(gradePixel(c, bare));
  // Skin's curve is fitted without the wheels: its bump sits on the face's
  // hue as the clip has it. Before, it kept the one fitted after the wheels
  // had moved the face, 2° off (0.1414 against 0.1355).
  const centre = Number(g.settings.hueHue?.split(" ")[1]?.split("/")[0]);
  expect(Math.abs(centre * 360 - (was.skin?.hue ?? 0))).toBeLessThan(0.5);
  // Skin's a/b gap counts in the distance: the same backdrop with the face off costs more.
  const off = { ...was, skin: was.skin && { ...was.skin, C: was.skin.C + 0.04 } };
  expect(skinGap(film, off)).toBeGreaterThan(skinGap(film, was));
  expect(regionDistance(film, off)).toBeGreaterThan(regionDistance(film, was));
}, 600_000);

test("a skin bump stays in a curve's range, however far off the skin is (#575)", () => {
  const ys =
    skinBump(
      0,
      180,
    )?.(1.5)
      .hueHue?.split(" ")
      .map((p) => Number(p.split("/")[1])) ?? [];
  expect(ys).toHaveLength(3);
  for (const y of ys) expect(y >= 0 && y <= 1).toBe(true);
});

test("a region read follows each pixel's region as read, wherever the grade takes it (#574)", () => {
  const clip = samplesOf([interview(1)]);
  const kinds = regionsOf(clip.rgb);
  const hot = Float32Array.from(
    gradeAll(Float64Array.from(clip.rgb), {
      ...GRADE_DEFAULTS,
      gainR: 1.4,
      gainB: 0.6,
      saturation: 2,
    }),
  );
  // Read afresh, the face is gone from skin; followed, it's all still there.
  expect(readBalance(hot).skin).toBeUndefined();
  expect(readRegions(hot, kinds).skin?.share).toBe(readRegions(clip.rgb, kinds).skin?.share);
});

test("by region: a split tone (warm shadows, cool highlights) is matched with the colour wheels (#574)", () => {
  // A smooth grey ramp, and the same ramp split-toned: no gain can do both.
  const ramp = (tone: boolean) =>
    Float32Array.from({ length: W * H * 3 }, (_, i) => {
      const v = 0.05 + (0.9 * Math.floor(i / 3)) / (W * H);
      if (!tone) return v;
      const [L, a, b] = displayToOklab([v, v, v]);
      const [w0, , w2] = zoneWeights(L);
      return clamp(oklabToDisplay([L, a, b + 0.03 * w0 - 0.03 * w2])[i % 3] as number);
    });
  const clip = samplesOf([ramp(false)]);
  const ref = samplesOf([ramp(true)]);
  const g = globalMatch(ref, clip);
  expect(g.notes.join(" ")).toMatch(/matched apart too, with the colour wheels/);
  const kinds = regionsOf(clip.rgb);
  const film = readRegions(ref.rgb, regionsOf(ref.rgb)).zones;
  const graded = Float32Array.from(
    gradeAll(Float64Array.from(clip.rgb), { ...GRADE_DEFAULTS, ...g.settings }),
  );
  const gap = (rgb: Float32Array) =>
    readRegions(rgb, kinds).zones.map((z, k) => Math.abs(z.b - (film[k]?.b ?? 0)));
  const [was, now] = [gap(clip.rgb), gap(graded)];
  for (const k of [0, 2]) expect(now[k] as number).toBeLessThan(0.5 * (was[k] as number));
});
