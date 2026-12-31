import { expect, test } from "bun:test";
import type { Rgb } from "../src/lib/hive.ts";
import {
  cornersOf,
  hueRound,
  LONE,
  ownColour,
  skyAt,
  strength,
  whiteness,
} from "../src/lib/scope-paint.ts";
import { chroma, H, LAYER, levelAt, traceOf, W } from "../src/lib/scopes.ts";

const dark = cornersOf(false);
const near = (got: Rgb, want: Rgb) => {
  for (let n = 0; n < 3; n++) expect(got[n] as number).toBeCloseTo(want[n] as number, 0);
};
const at = (r: number, g: number, b: number) => hueRound(...chroma(r, g, b), dark, [0, 0, 0]);

test("the corners are the Hex page's, red first", () => {
  near(dark[0] as Rgb, [240, 112, 143]);
  near(dark[2] as Rgb, [143, 220, 138]);
  near(dark[4] as Rgb, [122, 156, 248]);
  near(cornersOf(true)[5] as Rgb, [164, 56, 222]);
});

test("round the vectorscope each target has its corner's colour, and the middle is grey", () => {
  const bars: [number, number, number][] = [
    [191, 0, 0],
    [191, 191, 0],
    [0, 191, 0],
    [0, 191, 191],
    [0, 0, 191],
    [191, 0, 191],
  ];
  bars.forEach((bar, i) => {
    near(at(...bar), dark[i] as Rgb);
  });
  near(hueRound(0, 0, dark, [0, 0, 0]), [122, 126, 150]);
});

test("the hues run into each other all the way round", () => {
  let last = hueRound(0.3, 0, dark, [0, 0, 0]);
  for (let d = 1; d <= 360; d++) {
    const a = (d * Math.PI) / 180;
    const next = hueRound(0.3 * Math.cos(a), 0.3 * Math.sin(a), dark, [0, 0, 0]);
    for (let n = 0; n < 3; n++)
      expect(Math.abs((next[n] as number) - (last[n] as number))).toBeLessThan(8);
    last = next;
  }
});

test("the wave is pale for a grey picture and its hue's full colour for a strong one", () => {
  near(ownColour(128, 128, 128, dark, false, [0, 0, 0]), [186, 194, 222]);
  near(ownColour(0, 0, 0, dark, false, [0, 0, 0]), [186, 194, 222]);
  near(ownColour(128, 128, 128, dark, true, [0, 0, 0]), [120, 124, 146]);
  near(ownColour(191, 0, 0, dark, false, [0, 0, 0]), dark[0] as Rgb);
});

test("a little light already shows, more is stronger, and only a dark ground goes to white", () => {
  expect(strength(0, LONE.waveform)).toBe(0);
  expect(strength(0.1, LONE.waveform)).toBeGreaterThan(strength(0.01, LONE.waveform));
  expect(strength(1, LONE.waveform)).toBeCloseTo(1 - Math.exp(-1.5), 6);
  expect(strength(100, LONE.waveform)).toBeCloseTo(1, 6);
  expect(whiteness(1, false)).toBe(0);
  expect(whiteness(1000, false)).toBeCloseTo(0.55, 6);
  expect(whiteness(1000, true)).toBe(0);
});

test("one bright pixel in a black picture shows on every scope", () => {
  const src = { data: new Uint8ClampedArray(512 * 288 * 4), width: 512, height: 288 };
  src.data.set([255, 60, 60, 255], (100 * 512 + 256) * 4);
  for (const scope of ["waveform", "parade", "vectorscope"] as const) {
    // Where only it can be: over the picture's black, or out from the vectorscope's middle.
    const light = traceOf(scope, src).light[0] as Float32Array;
    const [w, black] = [W * LAYER, (levelAt(0.2) * LAYER) | 0];
    let most = 0;
    for (let i = 0; i < light.length; i++) {
      const [x, y] = [i % w, (i / w) | 0];
      const away = scope !== "vectorscope" || Math.hypot(x - w / 2, y - (H * LAYER) / 2) > 40;
      if (away && y < black) most = Math.max(most, strength(light[i] as number, LONE[scope]));
    }
    expect({ scope, shows: most > 0.15 }).toEqual({ scope, shows: true });
  }
});

test("the sky is a blue, brighter higher up", () => {
  for (const light of [false, true]) {
    const [low, high] = [skyAt(-1, light), skyAt(1, light)];
    expect(high[0] + high[1] + high[2]).toBeGreaterThan(low[0] + low[1] + low[2]);
    expect(low[2]).toBeGreaterThan(low[0]);
  }
});
