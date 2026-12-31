/** A film grade over several shots: which can share one, and what stays each one's own (docs/COLOUR_FILM.md). */
import { expect, test } from "bun:test";
import { gradePixel } from "../src/bake.ts";
import { displayToOklab, toLch } from "../src/colour.ts";
import { cameraGrade, filmGrade, forPeople } from "../src/film.ts";
import {
  type Pixels,
  pickFaces,
  pixels,
  pool,
  readFilm,
  sameLight,
  skinHue,
  stopsOff,
} from "../src/film-read.ts";
import { GRADE_DEFAULTS, type Grade, type Samples } from "../src/index.ts";
import type { V3 } from "../src/inputs.ts";
import { random } from "../src/stats.ts";

const [W, H] = [80, 45];
/** A room with a window and somebody in it, `bright` and lit by `cast`. */
function room(skin: V3, { x = 0.5, bright = 1, cast = [1, 1, 1] as V3 } = {}): Samples {
  const r = random(5);
  const face = { frame: 0, x: x - 0.1, y: 0.3, w: 0.2, h: 0.4 };
  const rgb = new Float32Array(W * H * 3);
  for (let i = 0; i < W * H; i++) {
    const [u, v] = [(i % W) / W, Math.floor(i / W) / H];
    const on = u > face.x && u < face.x + face.w && v > face.y && v < face.y + face.h;
    const c = on
      ? skin
      : v < 0.25
        ? [0.88, 0.88, 0.88]
        : v > 0.8
          ? [0.08, 0.08, 0.08]
          : [0.4, 0.4, 0.4];
    const k = bright * (0.95 + 0.1 * r());
    for (let j = 0; j < 3; j++)
      rgb[i * 3 + j] = Math.min(1, (c[j] as number) * k * (cast[j] as number));
  }
  return { rgb, width: W, height: H, shots: [0], faces: [face] };
}
const PINK: V3 = [0.72, 0.5, 0.47];
const OLIVE: V3 = [0.5, 0.36, 0.22];
const read = (s: Samples) => {
  const px = pixels(s);
  return readFilm(px.rgb, px, pickFaces(px.rgb, px));
};
const through = (c: V3, g: Grade) => gradePixel(c, { ...g });

test("shots in one light are told from shots in another", () => {
  const a = read(room(PINK));
  expect(sameLight(a, read(room(OLIVE, { x: 0.3, cast: [1.01, 1, 0.99] })))).toBe(true);
  expect(sameLight(a, read(room(PINK, { cast: [1.08, 1, 0.9] })))).toBe(false);
  expect(sameLight(a, read(room(PINK, { cast: [0.96, 1.04, 0.96] })))).toBe(false);
  expect(sameLight(a, read(room(PINK, { bright: 0.6 })))).toBe(false);
});

test("a picture is so many stops lighter or darker than most clips, by its middle and light tones", () => {
  const most = [0, 0, 0, 0.43, 0.61, 0.835, 1];
  const read = (q: number[], g: Partial<Grade>) => {
    const as = { ...GRADE_DEFAULTS, ...g };
    return stopsOff({ q: q.map((y) => through([y, y, y], as)[0]) }, as.input);
  };
  // In the stops `exposure` takes: one that's sent moves the reading by as much.
  for (const exposure of [-2, 0, 0.7])
    expect(read(most, { exposure, rolloff: 1 })).toBeCloseTo(exposure, 5);
  const log = (exposure: number) =>
    read([0, 0, 0, 0.35, 0.42, 0.55, 0.6], { input: "slog3", exposure });
  expect(log(1) - log(0)).toBeCloseTo(1, 5);
  // A dark wall behind somebody in good light is only part of the way there.
  expect(stopsOff({ q: most.with(3, 0.2) })).toBeWithin(-1, -0.8);
  expect(Number.isFinite(stopsOff({ q: most.map(() => 0) }))).toBe(true);
});

test("a clear sky isn't white in a blue light, and a white wall in one is no sky", () => {
  const cast: V3 = [0.9, 1, 1.1];
  /** Grass and something grey, in `light`, under what `above` is, `v` of the way down it. */
  const under = (above: (v: number) => V3, light: V3 = [1, 1, 1]) => {
    const r = random(3);
    const at = (u: number, v: number): V3 =>
      v < 0.6 ? above(v / 0.6) : u > 0.4 && u < 0.7 && v > 0.7 ? [0.6, 0.6, 0.6] : [0.3, 0.34, 0.2];
    const px = Array.from({ length: W * H }, (_, i) => {
      const k = 0.99 + 0.02 * r();
      return at((i % W) / W, Math.floor(i / W) / H).map((c, j) => c * k * (light[j] as number));
    });
    return { rgb: Float32Array.from(px.flat()), width: W, height: H, shots: [0] };
  };
  const up = (v: number): V3 => [0.4 + 0.35 * v, 0.6 + 0.25 * v, 0.86 + 0.08 * v];
  const sky = under(up);
  expect(Math.abs(read(sky).light.warm)).toBeLessThan(0.1);
  const { gainR, gainB } = filmGrade(sky).grade;
  expect(gainR / gainB).toBeWithin(0.96, 1.04);
  // The one picture shares its light with the next, whatever part of the sky each shows.
  expect(filmGrade(pool([pixels(sky), pixels(sky)])).before.light.warm).toBeCloseTo(0, 0);
  // Told that something in it is white, it finds what is, and not the sky, under a cast.
  const told = filmGrade(under(up, cast), undefined, "crisp", 1, "white").took.warm;
  expect(told).toBeCloseTo(2.4 * Math.log2(0.9 / 1.1), 0);
  // Dark enough that a camera's curve hides none of its colour.
  const wall = under(() => [0.55, 0.55, 0.55], cast);
  expect(read(wall).light.warm).toBeCloseTo(2.4 * Math.log2(0.9 / 1.1), 1);
});

test("several shots read as one: as much of each, with every face still its own", () => {
  const [a, b] = [pixels(room(PINK, { x: 0.3 })), pixels(room(OLIVE, { x: 0.7 }))];
  const both = pool([a, b]);
  expect(both.faces.map((f) => f.face.x)).toEqual([0.2, 0.6].map((v) => expect.closeTo(v, 5)));
  const mean = (k: number) => {
    const i = both.faces[k]?.i ?? [];
    return [0, 1, 2].map(
      (j) => i.reduce((n, p) => n + (both.rgb[p * 3 + j] as number), 0) / i.length,
    );
  };
  for (const [k, c] of [PINK, OLIVE].entries())
    mean(k).forEach((v, j) => {
      expect(v).toBeCloseTo(c[j] as number, 1);
    });
  expect(pool([a])).toBe(a);
  // A white shot and a black one are half and half, and no face is lost among forty cuts of a crowd.
  const [white, black] = [1, 0].map((v) => {
    const s = room(PINK);
    return pixels({ ...s, rgb: s.rgb.map(() => v) });
  }) as [Pixels, Pixels];
  const half = pool([white, black]);
  const own = Array.from({ length: half.n }, (_, i) => half.rgb[i * 3] as number);
  expect(own.reduce((n, v) => n + v, 0) / half.n).toBeCloseTo(0.5, 2);
  const crowd = room(PINK);
  const faces = Array.from({ length: 12 }, (_, i) => ({
    ...{ frame: 0, x: 0.02 + 0.08 * i, y: 0.4, w: 0.05, h: 0.12 },
  }));
  const cuts = pool(Array.from({ length: 40 }, () => pixels({ ...crowd, faces })));
  expect(cuts.faces).toHaveLength(480);
  expect(Math.min(...cuts.faces.map((f) => f.i.length))).toBeGreaterThan(0);
});

test("a face found inside black bars is where it is in the whole frame", () => {
  const s = room(PINK, { x: 0.3 });
  const [f] = pixels({ ...s, cut: { x: 0.25, y: 0, w: 0.5, h: 1 } }).faces.map((v) => v.face);
  expect(f).toMatchObject({ x: 0.25 + 0.5 * 0.2, y: 0.3, w: 0.1, h: 0.4 });
  expect(pixels(s).faces[0]?.face.x).toBeCloseTo(0.2, 5);
});

test("over a grade they share, each shot's face comes to film's hue, and the edges close round it", () => {
  // Dimmer than the rest: with the window near white there'd be no vignette, which would grey it.
  const shots = [room(PINK, { x: 0.3, bright: 0.9 }), room(OLIVE, { x: 0.7, bright: 0.9 })];
  const { grade } = filmGrade(pool(shots.map(pixels)));
  const own = shots.map((s, k) => forPeople(s, grade, { ...GRADE_DEFAULTS, grain: k / 10 }));
  expect(own.map((g) => [g.vignetteX, g.grain])).toEqual([
    [0.3, 0],
    [0.7, 0.1],
  ]);
  for (const [k, skin] of [PINK, OLIVE].entries())
    expect(skinHue(through(skin, own[k] as Grade))).toBeWithin(40, 66);
  expect(own[0]?.warp).not.toBe(own[1]?.warp);
});

test("the camera alone put right: a cast and a dark exposure go, and no look comes", () => {
  const s = room(PINK, { bright: 0.45, cast: [1.12, 1, 0.86] });
  const { grade, before, after } = cameraGrade(s, GRADE_DEFAULTS, 1, "white");
  const set = Object.keys(grade).filter(
    (k) => grade[k as keyof Grade] !== GRADE_DEFAULTS[k as keyof Grade],
  );
  expect(set.sort()).toEqual(["fitted", "gainB", "gainG", "gainM", "gainR"]);
  expect(before.light.warm).toBeGreaterThan(0.5);
  const white = through([0.88 * 0.45 * 1.12, 0.88 * 0.45, 0.88 * 0.45 * 0.86], grade);
  expect(toLch(displayToOklab(white))[1]).toBeLessThan(0.012);
  expect(after.q[5]).toBeGreaterThan(1.3 * (before.q[5] as number));
  // Run again it's the same, half of it is half of it, and a clip's own exposure is where it starts.
  expect(cameraGrade(s, grade, 1, "white").grade).toEqual(grade);
  const half = cameraGrade(s, grade, 0.5, "white").grade;
  expect(half.gainR).toBeWithin(grade.gainR, 1);
  expect(half.gainM).toBeWithin(1.01, grade.gainM);
  const lit = cameraGrade(s, { ...GRADE_DEFAULTS, exposure: 0.4 }, 1, "white").grade;
  expect(lit.exposure).toBe(0.4);
  expect(lit.gainM).toBeWithin(1, grade.gainM);
});
