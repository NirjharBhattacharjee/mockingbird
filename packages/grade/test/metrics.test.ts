import { expect, test } from "bun:test";
import { deltaE2000, displayToOklab, oklabToDisplay } from "../src/colour.ts";
import type { Samples } from "../src/index.ts";
import type { V3 } from "../src/inputs.ts";
import { banding, chromaLost, compare, read } from "../src/metrics.ts";
import { comparePalettes, transport } from "../src/palette.ts";
import { ks, slicedW2, w1 } from "../src/sliced.ts";
import { random } from "../src/stats.ts";

// Sharma, Wu and Dalal (2005), table 1: all 34 pairs.
test.each([
  [[50, 2.6772, -79.7751], [50, 0, -82.7485], 2.0425],
  [[50, 3.1571, -77.2803], [50, 0, -82.7485], 2.8615],
  [[50, 2.8361, -74.02], [50, 0, -82.7485], 3.4412],
  [[50, -1.3802, -84.2814], [50, 0, -82.7485], 1.0],
  [[50, -1.1848, -84.8006], [50, 0, -82.7485], 1.0],
  [[50, -0.9009, -85.5211], [50, 0, -82.7485], 1.0],
  [[50, 0, 0], [50, -1, 2], 2.3669],
  [[50, -1, 2], [50, 0, 0], 2.3669],
  [[50, 2.49, -0.001], [50, -2.49, 0.0009], 7.1792],
  [[50, 2.49, -0.001], [50, -2.49, 0.001], 7.1792],
  [[50, 2.49, -0.001], [50, -2.49, 0.0011], 7.2195],
  [[50, 2.49, -0.001], [50, -2.49, 0.0012], 7.2195],
  [[50, -0.001, 2.49], [50, 0.0009, -2.49], 4.8045],
  [[50, -0.001, 2.49], [50, 0.001, -2.49], 4.8045],
  [[50, -0.001, 2.49], [50, 0.0011, -2.49], 4.7461],
  [[50, 2.5, 0], [50, 0, -2.5], 4.3065],
  [[50, 2.5, 0], [73, 25, -18], 27.1492],
  [[50, 2.5, 0], [61, -5, 29], 22.8977],
  [[50, 2.5, 0], [56, -27, -3], 31.903],
  [[50, 2.5, 0], [58, 24, 15], 19.4535],
  [[50, 2.5, 0], [50, 3.1736, 0.5854], 1.0],
  [[50, 2.5, 0], [50, 3.2972, 0], 1.0],
  [[50, 2.5, 0], [50, 1.8634, 0.5757], 1.0],
  [[50, 2.5, 0], [50, 3.2592, 0.335], 1.0],
  [[60.2574, -34.0099, 36.2677], [60.4626, -34.1751, 39.4387], 1.2644],
  [[63.0109, -31.0961, -5.8663], [62.8187, -29.7946, -4.0864], 1.263],
  [[61.2901, 3.7196, -5.3901], [61.4292, 2.248, -4.962], 1.8731],
  [[35.0831, -44.1164, 3.7933], [35.0232, -40.0716, 1.5901], 1.8645],
  [[22.7233, 20.0904, -46.694], [23.0331, 14.973, -42.5619], 2.0373],
  [[36.4612, 47.858, 18.3852], [36.2715, 50.5065, 21.2231], 1.4146],
  [[90.8027, -2.0831, 1.441], [91.1528, -1.6435, 0.0447], 1.4441],
  [[90.9257, -0.5406, -0.9208], [88.6381, -0.8985, -0.7239], 1.5381],
  [[6.7747, -0.2908, -2.4247], [5.8714, -0.0985, -2.2286], 0.6377],
  [[2.0776, 0.0795, -1.135], [0.9033, -0.0636, -0.5514], 0.9082],
] as [V3, V3, number][])("CIEDE2000 %j against %j is %d", (a, b, want) => {
  expect(deltaE2000(a, b)).toBeCloseTo(want, 4);
});

/** A synthetic picture: a gradient from dark to light through warm and cool colours, `frames` frames. */
function picture(shift: V3 = [0, 0, 0], frames = 2, seed = 7): Samples {
  const [w, h] = [64, 36];
  const r = random(seed);
  const rgb = new Float32Array(frames * w * h * 3);
  for (let i = 0; i < frames * w * h; i++) {
    const x = (i % w) / w;
    const lab: V3 = [0.15 + 0.75 * x, 0.08 * Math.cos(9 * x) * r(), 0.08 * Math.sin(5 * x) * r()];
    const c = oklabToDisplay([lab[0] + shift[0], lab[1] + shift[1], lab[2] + shift[2]]);
    rgb.set(
      c.map((v) => Math.min(1, Math.max(0, v))),
      i * 3,
    );
  }
  return { rgb, width: w, height: h, shots: Array.from({ length: frames }, () => 0) };
}

test("sliced W2 is 0 for the same points, symmetric, and grows with a shift", () => {
  const a = picture();
  const same = compare(a, a);
  expect(same.sw).toBe(0);
  expect(same.swGrade).toBe(0);
  expect(same.swTone + same.swColour + same.tone.w1 + same.tone.ks + same.palette.emd).toBe(0);
  const small = picture([0, 0.01, 0]);
  const big = picture([0, 0.03, 0]);
  const ab = compare(small, a).sw;
  expect(compare(a, small).sw).toBeCloseTo(ab, 10);
  expect(compare(big, a).sw).toBeGreaterThan(ab);
  // A shift of 0.01 in a is half a JND (a little less where the gamut clips it).
  expect(ab).toBeGreaterThan(0.4);
  expect(ab).toBeLessThanOrEqual(0.5);
  // A move in a shows in colour, not in tone.
  expect(compare(big, a).swColour).toBeGreaterThan(5 * compare(big, a).swTone);
});

test("W1, KS and the curve's distance on plain numbers", () => {
  const a = Array.from({ length: 1000 }, (_, i) => i / 1000);
  const b = a.map((v) => v + 0.1);
  expect(w1(a, b)).toBeCloseTo(0.1, 6);
  expect(w1(a, b, true)).toBeCloseTo(0, 6);
  expect(ks(a, b)).toBeCloseTo(0.1, 2);
  // One point moved by 5 reads 5 in 3D, and the same in 2D.
  expect(slicedW2([0, 0, 0], [3, 4, 0], 3)).toBeCloseTo(5, 1);
  expect(slicedW2([0, 0], [3, 4], 2)).toBeCloseTo(5, 1);
});

test("a known tint in the shadows shows as the right signed delta there", () => {
  const ref = picture();
  // Green (−a) only where L is low.
  const clip = { ...ref, rgb: Float32Array.from(ref.rgb) };
  for (let i = 0; i < clip.rgb.length; i += 3) {
    const [L, a, b] = displayToOklab([
      clip.rgb[i] as number,
      clip.rgb[i + 1] as number,
      clip.rgb[i + 2] as number,
    ]);
    const k = Math.max(0, 1 - L / 0.5);
    clip.rgb.set(oklabToDisplay([L, a - 0.03 * k, b]), i);
  }
  const m = compare(clip, ref);
  expect(m.zones.shadows.da).toBeLessThan(-0.008);
  expect(Math.abs(m.zones.shadows.da)).toBeGreaterThan(3 * Math.abs(m.zones.highlights.da));
  expect(Math.abs(m.zones.shadows.db)).toBeLessThan(0.002);
});

test("skin's offset, the palette and colourfulness", () => {
  // Half the picture skin at OkLCh hue 45, half a blue wall.
  const skinAt = (h: number) => oklabToDisplay([0.7, 0.08 * Math.cos(h), 0.08 * Math.sin(h)]);
  const make = (hue: number): Samples => {
    const rgb = new Float32Array(100 * 3);
    for (let i = 0; i < 100; i++)
      rgb.set(i < 50 ? skinAt((hue * Math.PI) / 180) : [0.2, 0.3, 0.6], i * 3);
    return { rgb, width: 10, height: 10, shots: [0] };
  };
  const ref = read(make(45));
  expect(ref.skin?.share).toBeCloseTo(0.5, 6);
  expect(ref.skin?.hue).toBeCloseTo(45, 3);
  expect(ref.palette.length).toBe(2);
  expect(ref.palette[0]?.share).toBeCloseTo(0.5, 6);
  expect(ref.colourfulness).toBeGreaterThan(0.1);
  const m = compare(make(53), make(45));
  expect(m.skin?.dh).toBeCloseTo(8, 3);
  expect(m.skin?.cRatio).toBeCloseTo(1, 3);
  expect(m.palette.unmatched).toEqual([]);
  expect(compare(make(45), make(45)).palette.emd).toBe(0);
  // Grey has no colourfulness, and no skin.
  const grey: Samples = { rgb: new Float32Array(300).fill(0.5), width: 10, height: 10, shots: [0] };
  expect(read(grey).colourfulness).toBe(0);
  expect(read(grey).skin).toBeUndefined();
});

test("the palettes' distance is an exact transport, and far colours are unmatched", () => {
  // All of the first source has to go to the second sink: 1 · 2.
  expect(
    transport(
      [1, 0],
      [0, 1],
      [
        [5, 2],
        [0, 0],
      ],
    ),
  ).toBeCloseTo(2, 9);
  expect(
    transport(
      [0.3, 0.7],
      [0.6, 0.4],
      [
        [1, 3],
        [2, 1],
      ],
    ),
  ).toBeCloseTo(0.3 * 1 + 0.3 * 2 + 0.4 * 1, 9);
  const grey = { L: 0.5, a: 0, b: 0, share: 0.5 };
  const red = { L: 0.6, a: 0.2, b: 0.1, share: 0.5 };
  const { emd, unmatched } = comparePalettes([grey, { ...grey, L: 0.52 }], [grey, red]);
  expect(unmatched).toEqual([1]);
  expect(emd).toBeGreaterThan(5);
});

// 30 frames of 64x36 is more pixels than a compare measures, so this covers the seeded pick too.
test("paired samples add ΔE2000 pixel by pixel, and every number repeats", () => {
  const a = picture([0, 0, 0], 30);
  const b = picture([0.02, 0, 0], 30);
  const m = compare(b, a, true);
  expect(m.de00?.mean).toBeGreaterThan(0.5);
  expect(m.de00?.max).toBeGreaterThanOrEqual(m.de00?.p95 ?? 0);
  expect(JSON.stringify(compare(b, a, true))).toBe(JSON.stringify(m));
  const small = picture();
  expect(compare(small, small, true).de00).toEqual({ mean: 0, p95: 0, max: 0 });
  expect(compare(small, small).de00).toBeUndefined();
  expect(() => compare(small, a, true)).toThrow("same pixels");
}, 30_000);

test("banding reads a stretched dark gradient as starved levels (#578)", () => {
  const r = random(7);
  // A smooth dark gradient, codes 20 to 50 with a little noise, as 8-bit video has.
  const smooth = Array.from({ length: 20000 }, (_, i) =>
    Math.round(20 + (30 * i) / 20000 + (r() - 0.5) * 2),
  );
  expect(banding(smooth)).toBeLessThan(0.05);
  // Stretched by 2 and by 6 about its black: about 1 − 1/s of the levels starve.
  const twice = banding(smooth.map((c) => 20 + 2 * (c - 20)));
  expect(twice).toBeGreaterThan(0.4);
  expect(twice).toBeLessThan(0.65);
  expect(banding(smooth.map((c) => Math.min(255, 20 + 6 * (c - 20))))).toBeGreaterThan(0.75);
  // Flat colours, too few pixels a level to read: nothing to say.
  expect(banding([16, 16, 40, 40, 90, 90])).toBeNaN();
});

test("banding doesn't read a gradient's thin dark tail as a starved level (#574)", () => {
  // Blacks that thin out over three levels, the 1st percentile on the last
  // of them, then 30 full levels: no gap anywhere, so no banding.
  const level = (code: number, n: number) => Array<number>(n).fill(code);
  const codes = [
    ...level(21, 200),
    ...level(22, 500),
    ...level(23, 500),
    ...Array.from({ length: 30 }, (_, k) => level(24 + k, 3300)).flat(),
  ];
  expect(banding(codes)).toBe(0);
});

test("chroma lost counts vivid colour that went grey (#578)", () => {
  const blue = Array.from({ length: 300 }, (_, i) => (i % 3 === 2 ? 0.7 : 0.15));
  const grey = Array.from({ length: 300 }, () => 0.3);
  expect(chromaLost(blue, blue)).toBe(0);
  expect(chromaLost(blue, grey)).toBe(1);
  // A look that takes 30% of the saturation off loses none of it.
  const dull = blue.map((v) => {
    const y = 0.2126 * 0.15 + 0.7152 * 0.15 + 0.0722 * 0.7;
    return y + 0.7 * (v - y);
  });
  expect(chromaLost(blue, dull)).toBe(0);
  // A grey clip has no vivid colour to lose.
  expect(chromaLost(grey, grey)).toBe(0);
});
