/** What a film grade does when it's told where the faces are, or what the light is (docs/COLOUR_FILM.md). */
import { describe, expect, test } from "bun:test";
import { gradePixel } from "../src/bake.ts";
import { displayToOklab, luma, toLch } from "../src/colour.ts";
import {
  cameraGrade,
  type Film,
  filmGrade,
  filmOf,
  forPeople,
  relight,
  saidOf,
} from "../src/film.ts";
import { skinWarp, whiteBalance } from "../src/film-aims.ts";
import { checkGrade, GRADE_DEFAULTS, type Grade, type Samples } from "../src/index.ts";
import type { V3 } from "../src/inputs.ts";
import { random } from "../src/stats.ts";

const [W, H] = [80, 45];
/** A frame of `wall` with a dark floor and bright `sky` over it, and a face of `skin`, `tall` of the frame, at `x`. */
function frame(
  skin: V3,
  tall: number,
  { x = 0.5, sky = [0.9, 0.9, 0.9] as V3, cast = [1, 1, 1] } = {},
) {
  const r = random(3);
  const face = { frame: 0, x: x - tall * 0.2, y: 0.3, w: tall * 0.4, h: tall };
  const rgb = Float32Array.from({ length: W * H * 3 });
  for (let i = 0; i < W * H; i++) {
    const [u, v] = [(i % W) / W, Math.floor(i / W) / H];
    const on = u > face.x && u < face.x + face.w && v > face.y && v < face.y + face.h;
    const c = on ? skin : v < 0.25 ? sky : v > 0.8 ? [0.08, 0.08, 0.08] : [0.4, 0.4, 0.4];
    const k = 0.95 + 0.1 * r();
    c.forEach((a, j) => {
      rgb[i * 3 + j] = Math.min(1, a * k * (cast[j] as number));
    });
  }
  return { rgb, width: W, height: H, shots: [0], faces: [face] } satisfies Samples;
}
const look = (g: Grade, c: V3) => gradePixel(c, { ...g });
const hue = (c: V3) => toLch(displayToOklab(c))[2];
const chroma = (c: V3) => toLch(displayToOklab(c))[1];
const PINK: V3 = [0.72, 0.5, 0.47];

describe("a face that's found", () => {
  test("comes to film's hue on its own: the wall and a red coat stay put", () => {
    const { grade } = filmGrade(frame(PINK, 0.4));
    expect(grade.warp).not.toBe("");
    const without = { ...grade, warp: "" };
    expect(hue(look(grade, PINK))).toBeGreaterThan(38);
    expect(hue(look(grade, PINK))).toBeGreaterThan(hue(look(without, PINK)) + 4);
    for (const c of [
      [0.4, 0.4, 0.4],
      [0.7, 0.12, 0.12],
      [0.2, 0.35, 0.6],
    ] as V3[])
      look(grade, c).forEach((v, i) => {
        expect(v).toBeCloseTo(look(without, c)[i] as number, 2);
      });
  });

  test("that's dark gets some light when the shot is about it, and no more: it may be dark skin, not shade", () => {
    const shade: V3 = [0.3, 0.2, 0.17];
    const [near, far] = [0.45, 0.09].map((tall) => filmGrade(frame(shade, tall)).grade) as [
      Grade,
      Grade,
    ];
    expect(luma(look(near, shade))).toBeGreaterThan(1.1 * luma(shade));
    expect(luma(look(near, shade))).toBeLessThan(1.25 * luma(shade));
    expect(luma(look(far, shade))).toBeLessThan(1.1 * luma(shade));
    expect(luma(look(far, shade))).toBeGreaterThan(0.9 * luma(shade));
  });

  test("holds the vignette's middle, unless the clip has its own vignette", () => {
    const { grade } = filmGrade(frame(PINK, 0.4, { x: 0.3, sky: [0.6, 0.6, 0.6] }));
    expect(grade.vignette).toBeLessThan(-0.2);
    expect(grade.vignetteX).toBeCloseTo(0.3, 1);
    const own = { ...GRADE_DEFAULTS, vignette: -0.6 };
    expect(filmGrade(frame(PINK, 0.4, { x: 0.3 }), own).grade).toMatchObject({
      vignette: -0.6,
      vignetteX: 0.5,
    });
  });

  test("against a blown sky gets no vignette, which would turn it grey", () => {
    const { grade } = filmGrade(frame(PINK, 0.4, { sky: [1, 1, 1] }));
    expect(grade.vignette).toBeCloseTo(0, 5);
  });

  test("too vivid comes down to film's colour, too pale comes up, and in coloured light stays", () => {
    const film: [number, number] = [0.05, 0.085];
    const to = (c: V3, strength = 1) => {
      const [, hex] = skinWarp(c, film, strength).split(">");
      return [0, 2, 4].map((i) => Number.parseInt((hex as string).slice(i, i + 2), 16) / 255) as V3;
    };
    expect(chroma(to([0.75, 0.45, 0.35]))).toBeCloseTo(0.085, 2);
    expect(chroma(to([0.62, 0.57, 0.53]))).toBeCloseTo(0.05, 2);
    const half = chroma(to([0.75, 0.45, 0.35], 0.5));
    expect(half).toBeWithin(0.09, chroma([0.75, 0.45, 0.35]) - 0.01);
    expect(skinWarp([0.8, 0.2, 0.7], film, 1)).toBe("");
  });

  test("off film's hue says how far the light is off, less so in the shade, and in it says nothing", () => {
    const took = (rgb: V3) => {
      const skin = { rgb, hue: hue(rgb), chroma: chroma(rgb), luma: luma(rgb), face: 0.4 };
      const q = [0.02, 0.05, 0.2, 0.4, 0.6, 0.9, 0.97];
      const none = { warm: 0, green: 0, sure: 0 };
      const read = { q, peak: 1, chroma: 0.1, light: none, shown: none, skin };
      return whiteBalance(read, "auto", 0);
    };
    const pink = took(PINK);
    expect(pink.warm).toBeLessThan(-0.05);
    expect(took(PINK.map((v) => v * 0.4) as V3).warm).toBeWithin(0.5 * pink.warm, 0);
    expect(took([0.72, 0.52, 0.42])).toEqual({ warm: 0, green: 0 });
  });

  test("that isn't the colour of skin is no face: a cloud, a clock", () => {
    const { grade, before } = filmGrade(frame([0.5, 0.6, 0.9], 0.4));
    expect(before.skin).toBeUndefined();
    expect(grade.warp).toBe("");
  });
});

describe("what the light is, said by somebody who can see it", () => {
  const WALL: V3 = [0.4, 0.4, 0.4];
  const cast = [1.06, 1, 0.84];
  const wall = WALL.map((v, i) => v * (cast[i] as number)) as V3;
  const warm = (g: Grade) => displayToOklab(look({ ...g, shadowB: 0, highB: 0 }, wall))[2];
  const shot = frame([0.55, 0.42, 0.34], 0.3, { cast });
  const by = (light: Parameters<typeof filmGrade>[4]) =>
    warm(filmGrade(shot, undefined, "crisp", 1, light).grade);

  test("`white` takes the whole cast out, `keep` none of it, and `auto` some", () => {
    const [white, keep, auto] = [by("white"), by("keep"), by("auto")];
    expect(Math.abs(white)).toBeLessThan(0.012);
    expect(keep).toBeGreaterThan(0.03);
    expect(auto).toBeGreaterThan(white + 0.005);
    expect(auto).toBeLessThan(0.8 * keep);
  });

  test("pixels off something white settle it", () => {
    const paper = { white: Float32Array.from(Array.from({ length: 30 }, () => wall).flat()) };
    expect(Math.abs(by(paper))).toBeLessThan(0.006);
  });

  test("a pale face isn't greyed by a warm-looking light behind it", () => {
    const pale: V3 = [0.62, 0.57, 0.53];
    const { grade } = filmGrade(frame(pale, 0.4, { sky: [0.95, 0.9, 0.72] }));
    expect(chroma(look(grade, pale))).toBeGreaterThan(0.9 * chroma(pale));
  });
});

describe("a window of light, asked for by somebody who sees the face is in shade", () => {
  const shade: V3 = [0.3, 0.2, 0.17];
  const shot = frame(shade, 0.4);

  test("gives the face the stops asked for and hardly moves a bright sky behind it", () => {
    const { grade } = filmGrade(shot);
    const r = relight(shot, grade, 1.5);
    if (!r) throw new Error("no window");
    const window = { ...GRADE_DEFAULTS, ...r.window };
    const lit = (c: V3) => luma(look(window, look(grade, c)));
    const stops = 2.4 * Math.log2(lit(shade) / luma(look(grade, shade)));
    expect(stops).toBeWithin(1.2, 1.7);
    const sky: V3 = [0.9, 0.9, 0.9];
    expect(2.4 * Math.log2(lit(sky) / luma(look(grade, sky)))).toBeLessThan(0.25);
    expect(relight(shot, grade, 0.5)?.is).toBeLessThan(r.is);
    // A gamma alone would thin the face's colour as it lifts it.
    expect(chroma(look(window, look(grade, shade)))).toBeGreaterThan(chroma(look(grade, shade)));
  });

  test("needs a face", () => {
    expect(relight({ ...shot, faces: [] }, GRADE_DEFAULTS, 1)).toBeUndefined();
  });
});

describe("whose a grade is", () => {
  const shot = frame(PINK, 0.4, { x: 0.3, sky: [0.6, 0.6, 0.6] });
  const fit = (base: Grade, film: Film, strength = 1) =>
    (film === "off" ? cameraGrade(shot, base, strength) : filmGrade(shot, base, film, strength))
      .grade;

  test("a fit's mark says what it was fitted to and how much of it, until somebody changes the colour", () => {
    const fits = [
      ["natural", 1],
      ["warm", 0.6],
      ["moody", 0],
      ["off", 0.5],
    ] as const;
    for (const [film, strength] of fits) {
      const grade = fit(GRADE_DEFAULTS, film, strength);
      expect(checkGrade(grade)).toEqual({ ok: true, grade });
      expect(filmOf(grade)).toEqual({ film, strength });
      // The camera's own settings and the finishing aren't the film's, and stay when it's fitted again.
      const same = { ...grade, exposure: 0.3, tint: 4, grain: 0.2, vignette: -0.5 };
      expect(filmOf(same)).toEqual({ film, strength });
      for (const own of [{ saturation: 1.3 }, { curve: "0/0 1/0.9" }, { look: "faded" }])
        expect(filmOf({ ...grade, ...own } as Grade)).toBeUndefined();
    }
    expect(filmOf(GRADE_DEFAULTS)).toBeUndefined();
    expect(filmOf({ ...GRADE_DEFAULTS, saturation: 1.2, gainR: 1.1 })).toBeUndefined();
  });

  test("the mark keeps what was said of the light, whoever changed the colour since", () => {
    const paper = Float32Array.from({ length: 90 }, (_, i) => [0.9, 0.85123, 0.7][i % 3] as number);
    const lights = [
      ["white", "white"],
      ["keep", "keep"],
      [{ white: paper }, { white: [0.9, 0.8512, 0.7] }],
    ] as const;
    for (const [light, kept] of lights)
      for (const film of ["warm", "off"] as const) {
        const { grade } =
          film === "off"
            ? cameraGrade(shot, GRADE_DEFAULTS, 0.6, light)
            : filmGrade(shot, GRADE_DEFAULTS, film, 0.6, light);
        expect(checkGrade(grade)).toEqual({ ok: true, grade });
        expect(filmOf(grade)).toEqual({ film, strength: 0.6, light: kept });
        expect(saidOf(forPeople(shot, grade, GRADE_DEFAULTS, film, 0.6))?.light).toEqual(kept);
        const own = { ...grade, saturation: 1.3 };
        expect(filmOf(own)).toBeUndefined();
        expect(saidOf(own)).toEqual({ film, strength: 0.6, light: kept });
        // Read back off the mark, it's the same light.
        const again =
          film === "off"
            ? cameraGrade(shot, grade, 0.6, saidOf(grade)?.light)
            : filmGrade(shot, grade, film, 0.6, saidOf(grade)?.light);
        expect(again.grade).toEqual(grade);
      }
    expect(saidOf(fit(GRADE_DEFAULTS, "warm"))).not.toHaveProperty("light");
    for (const fitted of ["", "sepia 1 - x", "- - - - white"])
      expect(saidOf({ ...GRADE_DEFAULTS, fitted })).toBeUndefined();
  });

  test("the vignette a fit drew follows the next fit, and one somebody set, moved or took off stays", () => {
    const natural = fit(GRADE_DEFAULTS, "natural");
    const moody = fit(natural, "moody");
    expect(natural.vignette).toBeLessThan(0);
    expect(moody.vignette).toBeLessThan(natural.vignette - 0.1);
    expect(fit(moody, "natural")).toEqual(natural);
    for (const theirs of [{ vignette: -0.6 }, { vignetteX: 0.7 }, { vignette: 0 }]) {
      const once = fit({ ...natural, ...theirs }, "moody");
      expect(once).toMatchObject(theirs);
      expect(fit(once, "natural")).toMatchObject(theirs);
    }
    // Only the camera put right has none, and nor has a split, whose edges aren't the video's.
    const plain = { vignette: 0, vignetteX: 0.5 };
    expect(fit(moody, "off")).toMatchObject(plain);
    expect(fit(fit(moody, "off"), "natural")).toEqual(natural);
    expect(forPeople(shot, moody, moody, "moody", 1, false)).toMatchObject(plain);
  });
});
