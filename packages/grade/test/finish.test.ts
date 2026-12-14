import { expect, test } from "bun:test";
import { tmpdir } from "node:os";
import { graded, gradeFilter, gradeLut } from "../src/bake.ts";
import { finishFilter } from "../src/finish.ts";
import { FINISH_AMOUNTS, FINISH_KEYS, GRADE_DEFAULTS, type Grade } from "../src/index.ts";

const settings = (g: Partial<Grade> = {}) =>
  Object.fromEntries(FINISH_KEYS.map((k) => [k, { ...GRADE_DEFAULTS, ...g }[k]])) as Pick<
    Grade,
    (typeof FINISH_KEYS)[number]
  >;
const filter = (g: Partial<Grade>, width = 1920, tag = "c0") =>
  finishFilter(settings(g), { width, tag });
/** Every effect on, each as the others' neighbour. */
const ALL: Partial<Grade> = {
  halation: 0.5,
  bloom: 0.5,
  diffusion: 0.5,
  vignette: -0.5,
  grain: 0.5,
  sharpen: 0.5,
};
const labels = (f: string) => [...f.matchAll(/\[([^\]]+)\]/g)].map((m) => m[1] as string);

test("every amount at 0 makes no filter, and so leaves the grade's filter as it was", () => {
  expect(filter({})).toBe("");
  // The other settings shape an effect that's off; they don't turn it on.
  expect(
    filter({
      halationRadius: 0.05,
      bloomThreshold: 0,
      vignetteSize: 1,
      grainSize: 4,
      grainColor: 1,
    }),
  ).toBe("");
});

test("each amount turns on its own effect and no other", () => {
  const want: Record<(typeof FINISH_AMOUNTS)[number], RegExp> = {
    halation:
      /gblur=sigma=21\.504:planes=4,gblur=sigma=15\.36:planes=1,gblur=sigma=10\.752:planes=2/,
    bloom: /gblur=sigma=57\.6.*gblur=sigma=115\.2.*gblur=sigma=230\.4.*blend=all_mode=screen/,
    diffusion: /gblur=sigma=19\.2.*maskedmerge/,
    vignette: /geq=lum=.*scale2ref=w=iw:h=ih.*blend=all_mode=multiply/,
    grain: /noise=alls=.*all_seed=7.*blend=all_mode=multiply.*blend=all_mode=subtract/,
    sharpen:
      /^scale=out_color_matrix=bt709:out_range=pc,format=yuv444p16le,unsharp=5:5:0\.5:5:5:0,/,
  };
  const tell = (k: (typeof FINISH_AMOUNTS)[number]) => {
    const f = filter({ [k]: k === "vignette" ? -0.5 : 0.5 });
    return Object.entries(want)
      .filter(([, re]) => re.test(f))
      .map(([name]) => name);
  };
  for (const k of FINISH_AMOUNTS) expect([k, tell(k)]).toEqual([k, [k]]);
});

test("radii are fractions of the width; grain is pixels at 1080p, scaled", () => {
  const sigma = (f: string, re: RegExp) => Number(f.match(re)?.[1]);
  const halo = (w: number) => sigma(filter({ halation: 1 }, w), /gblur=sigma=([\d.]+):planes=1/);
  expect(halo(3840)).toBeCloseTo(2 * halo(1920), 3);
  expect(halo(1920)).toBeCloseTo(0.008 * 1920, 3);
  const bloom = (w: number) => sigma(filter({ bloom: 1 }, w), /gblur=sigma=([\d.]+),/);
  expect(bloom(960)).toBeCloseTo(0.03 * 960, 3);
  // 2 px grain at 1080p is 4 px on a picture twice as wide: the same grain to the eye.
  const grain = (w: number, size: number) =>
    sigma(filter({ grain: 1, grainSize: size }, w), /gblur=sigma=([\d.]+)\]?/);
  expect(grain(3840, 2)).toBeCloseTo(grain(1920, 4), 3);
  expect(filter({ grain: 1, grainSize: 1 })).not.toContain("gblur");
});

test("labels are unique in a graph, start with the tag, and are the same every time", () => {
  const a = filter(ALL, 1920, "c3g0");
  expect(a).toBe(filter(ALL, 1920, "c3g0"));
  // Each label is made once and used once.
  const names = labels(a);
  expect(names.length).toBeGreaterThan(20);
  for (const name of new Set(names)) {
    expect(name.startsWith("c3g0")).toBe(true);
    expect([name, names.filter((x) => x === name).length]).toEqual([name, 2]);
  }
  // Two clips in one graph share none.
  const b = new Set(labels(filter(ALL, 1920, "c4g0")));
  expect(labels(a).filter((x) => b.has(x))).toEqual([]);
  // And no label is a prefix trap: tag c1's effect 10 and tag c11's effect 0.
  const c = new Set(labels(filter(ALL, 1920, "c1g10")));
  expect(labels(filter(ALL, 1920, "c11g0")).filter((x) => c.has(x))).toEqual([]);
});

test("the chain joins onto a comma chain: it starts with a filter and ends on an open chain", () => {
  for (const g of [{ halation: 1 }, { bloom: 1 }, { diffusion: 1 }, { vignette: 1 }, ALL]) {
    const f = filter(g);
    expect(f).toMatch(/^[a-z]/);
    // The last chain takes its inputs by label and has no output label.
    const last = f.split(";").at(-1) as string;
    expect(last).not.toMatch(/\]$/);
  }
});

test("the vignette's roundness and sign change the mask, and the noise is seeded", () => {
  expect(filter({ vignette: -1, vignetteRoundness: 0 })).toContain("st(5,clip((ld(2)-0.5)/");
  expect(filter({ vignette: -1, vignetteRoundness: 1 })).toContain("1*ld(3)");
  expect(filter({ vignette: -1, vignetteRoundness: -1 })).toContain("1*ld(4)");
  expect(filter({ vignette: -0.5 })).toContain("pow(1-0.5*");
  expect(filter({ vignette: -0.5 })).not.toContain("addition");
  expect(filter({ vignette: 0.5 })).toContain("pow(1+0.5*");
  expect(filter({ vignette: 0.5 })).toContain("addition");
  // Colour grain adds a second noise with its own seed; luma-only has the one.
  expect(filter({ grain: 1, grainColor: 0 }).match(/all_seed=/g)).toHaveLength(1);
  expect(filter({ grain: 1, grainColor: 0.3 }).match(/all_seed=/g)).toHaveLength(2);
  expect(filter({ grain: 1, grainColor: 1 }).match(/all_seed=/g)).toHaveLength(1);
});

test("a grade with no finishing gets the filter it had before finishing existed", () => {
  const lut = gradeLut(GRADE_DEFAULTS, undefined, tmpdir());
  expect(graded(GRADE_DEFAULTS)).toBe(gradeFilter(lut, "rec709"));
  expect(graded({ ...GRADE_DEFAULTS, grain: 0.5 })).not.toBe(gradeFilter(lut, "rec709"));
});
