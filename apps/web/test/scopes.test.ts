import { expect, test } from "bun:test";
import {
  BAND,
  BANDS,
  chroma,
  chromaAt,
  FIELD,
  H,
  LAYER,
  LEFT,
  levelAt,
  levelsOf,
  luma,
  PAD,
  type Px,
  TALL,
  targets,
  traceOf,
  W,
} from "../src/lib/scopes.ts";

const WIDE = W * LAYER;
const HIGH = H * LAYER;
const TRACES = ["waveform", "parade", "vectorscope"] as const;

function picture(width: number, height: number, at: (x: number, y: number) => number[]): Px {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) data.set([...at(x, y), 255], (y * width + x) * 4);
  }
  return { data, width, height };
}
const flat = (r: number, g: number, b: number, width = 64, height = 36) =>
  picture(width, height, () => [r, g, b]);

/** Where the light is centred, in the page's px, and how much there is. */
function centre(light: Float32Array) {
  let sum = 0;
  let x = 0;
  let y = 0;
  for (let i = 0; i < light.length; i++) {
    const v = light[i] as number;
    sum += v;
    x += v * ((i % WIDE) + 0.5);
    y += v * (Math.floor(i / WIDE) + 0.5);
  }
  return { sum, x: x / sum / LAYER, y: y / sum / LAYER };
}

test("white, black and mid grey land at their levels", () => {
  expect(levelAt(1)).toBe(PAD + 2);
  expect(levelAt(0)).toBe(PAD + TALL - 2);
  for (const v of [255, 0, 128]) {
    const wave = centre(traceOf("waveform", flat(v, v, v)).light[0] as Float32Array);
    expect(wave.y).toBeCloseTo(levelAt(v / 255), 1);
    expect(wave.x).toBeCloseTo(LEFT + FIELD / 2, 1);
  }
});

test("grey is in the vectorscope's middle, and a pure hue is towards its target", () => {
  const [mx, my] = chromaAt(0, 0);
  expect([mx, my]).toEqual([W / 2, H / 2]);
  const grey = centre(traceOf("vectorscope", flat(128, 128, 128)).light[0] as Float32Array);
  expect(grey.x).toBeCloseTo(mx, 1);
  expect(grey.y).toBeCloseTo(my, 1);
  const { at, skin } = targets();
  expect(at.map((t) => t.name)).toEqual(["R", "Yl", "G", "Cy", "B", "Mg"]);
  for (const t of at) {
    const bar = { R: [1, 0, 0], Yl: [1, 1, 0], G: [0, 1, 0], Cy: [0, 1, 1], B: [0, 0, 1] };
    const [r, g, b] = (t.name === "Mg" ? [1, 0, 1] : bar[t.name]).map((v) => v * 255);
    const got = centre(
      traceOf("vectorscope", flat(r as number, g as number, b as number)).light[0] as Float32Array,
    );
    const turn = Math.atan2(got.y - my, got.x - mx) - Math.atan2(t.y - my, t.x - mx);
    expect(Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn)))).toBeLessThan(0.02);
    expect(Math.hypot(got.x - mx, got.y - my)).toBeGreaterThan(Math.hypot(t.x - mx, t.y - my));
  }
  expect(Math.hypot(skin.x - mx, skin.y - my)).toBeCloseTo(76, 9);
  expect(skin.x).toBeLessThan(mx);
  expect(skin.y).toBeLessThan(my);
  expect(luma(255, 255, 255)).toBeCloseTo(1, 9);
  expect(chroma(255, 0, 0)[1]).toBeGreaterThan(0.4);
});

test("the light adds up the same whatever the picture's size", () => {
  const mix = (w: number, h: number) => picture(w, h, (x, y) => [(x * 255) / w, (y * 255) / h, 90]);
  for (const scope of TRACES) {
    const small = traceOf(scope, mix(128, 72)).light;
    const big = traceOf(scope, mix(512, 288)).light;
    expect(small.length).toBe(scope === "parade" ? 3 : 1);
    small.forEach((light, c) => {
      expect(light.length).toBe(WIDE * HIGH);
      expect(centre(big[c] as Float32Array).sum / centre(light).sum).toBeCloseTo(1, 2);
    });
  }
});

test("the waveform keeps a flat picture's own colour", () => {
  const { light, colour } = traceOf("waveform", flat(210, 120, 40));
  let seen = 0;
  for (let i = 0; i < WIDE * HIGH; i++) {
    if (!(light[0] as Float32Array)[i]) continue;
    seen++;
    expect(colour?.[i * 3]).toBeCloseTo(210, 2);
    expect(colour?.[i * 3 + 1]).toBeCloseTo(120, 2);
    expect(colour?.[i * 3 + 2]).toBeCloseTo(40, 2);
  }
  expect(seen).toBeGreaterThan(0);
});

test("one lit pixel in a black picture still shows", () => {
  const src = picture(512, 288, (x, y) => (x === 200 && y === 100 ? [255, 255, 255] : [0, 0, 0]));
  const light = traceOf("waveform", src).light[0] as Float32Array;
  const top = light.subarray(0, WIDE * Math.ceil((levelAt(1) + 8) * LAYER));
  expect(top.reduce((a, b) => Math.max(a, b), 0)).toBeGreaterThan(0.002);
});

test("the parade keeps each channel in its own field", () => {
  const { light } = traceOf("parade", flat(255, 128, 0));
  [255, 128, 0].forEach((v, c) => {
    const got = centre(light[c] as Float32Array);
    expect(got.x).toBeCloseTo(LEFT + (BANDS[c] as number) + BAND / 2, 1);
    expect(got.y).toBeCloseTo(levelAt(v / 255), 1);
  });
});

test("levels peak at 1 at the brightness most pixels have", () => {
  // Three quarters of the red at 200; green and blue half as often at any one brightness.
  const src = picture(64, 4, (x, y) => [y ? 200 : 20, x % 2 ? 60 : 180, x % 2 ? 90 : 240]);
  const [r, g, b] = levelsOf(src);
  expect(r[200]).toBe(1);
  expect(r[20]).toBeCloseTo(1 / 3, 5);
  expect(g[60]).toBeCloseTo(2 / 3, 5);
  expect(b[90]).toBeCloseTo(2 / 3, 5);
  expect(r[120]).toBe(0);
});

test("odd sizes and a lone pixel of a picture draw without a NaN", () => {
  for (const src of [flat(12, 200, 99, 1, 1), flat(255, 0, 255, 17, 9), flat(0, 0, 0, 3, 701)]) {
    for (const scope of TRACES) {
      const { light, colour } = traceOf(scope, src);
      for (const a of light) {
        expect(centre(a).sum).toBeGreaterThan(0);
        expect(a.every(Number.isFinite)).toBe(true);
      }
      if (colour) expect(colour.every(Number.isFinite)).toBe(true);
    }
    for (const a of levelsOf(src)) expect(a.every(Number.isFinite)).toBe(true);
  }
});
