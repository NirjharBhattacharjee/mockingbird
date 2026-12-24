import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GRADE_DEFAULTS, type MatchResult } from "@mockingbird/grade";
import { cube, parseCube } from "@mockingbird/grade/bake";
import { deltaE2000, displayToLab } from "@mockingbird/grade/colour";
import { readCdl } from "@mockingbird/grade/interchange";
import type { MatchRequest } from "../src/colour/match.ts";
import { colourToolsWith } from "../src/colour/tools.ts";
import { checkEffects } from "../src/effects/filters.ts";

const clip = join(import.meta.dir, "..", "..", "..", "bench", "fixtures", "clip.mp4");
const home = mkdtempSync(join(tmpdir(), "mb-colour-tools-"));
const saved = process.env.MOCKINGBIRD_HOME;
beforeAll(() => {
  process.env.MOCKINGBIRD_HOME = home;
});
afterAll(() => {
  if (saved === undefined) delete process.env.MOCKINGBIRD_HOME;
  else process.env.MOCKINGBIRD_HOME = saved;
  rmSync(home, { recursive: true, force: true });
});

const spread = { mean: 0.4, p95: 0.9, max: 1.5 };
const metrics = (sw: number) =>
  ({
    sw,
    swGrade: sw,
    swTone: sw / 2,
    swColour: sw / 2,
    tone: { w1: 0.04, ks: 0.1, curveDist: 0.02 },
    zones: {
      shadows: { da: -0.02, db: 0.001, dl: 0.03, dh: 10, dc: -0.01 },
      mids: { da: 0, db: 0, dl: 0, dh: 0, dc: 0 },
      highlights: { da: 0.01, db: -0.03, dl: -0.01, dh: -5, dc: 0.02 },
    },
    skin: { dh: 3, cRatio: 1.1, dl: 0.01 },
    palette: { emd: 6.2, unmatched: [2] },
  }) as never;

/** What F1's `matchFiles` gives, made up: a warm grade and a LUT, with the request kept. */
const seen: MatchRequest[] = [];
const stub = async (r: MatchRequest): Promise<MatchResult & { lutPath?: string }> => {
  seen.push(r);
  return {
    grade: {
      ...r.base,
      shadowA: -0.02,
      saturation: 1.15,
      lut: "match-0123456789ab",
      lutMix: r.options?.strength ?? 1,
    },
    residual: spread,
    confidence: { blacks: 0.9, skin: 0.4 },
    checks: { monotone: true, folds: 0, maxSlope: 3, maxShift: 0.2 },
    notes: ["The colour transfer is mixed in at 50% over the global match."],
    before: metrics(5.5),
    after: metrics(0.8),
    lutPath: join(home, "luts", "match-0123456789ab.cube"),
  };
};
const [film, match, lut] = colourToolsWith(stub);
const call = async (tool: typeof match, args: Record<string, unknown>) =>
  JSON.parse(await (tool as NonNullable<typeof match>).run(args));

describe("color_match", () => {
  test("gives a grade effect that edit accepts, with the match's numbers and the metrics in words", async () => {
    const r = await call(match, {
      reference: { path: clip, from: 0, to: 1 },
      clip: { path: clip },
      base: { name: "grade", exposure: 0.3, grain: 0.2 },
      strength: 0.8,
      contentTolerance: 0.3,
    });
    expect(r.effect).toMatchObject({
      name: "grade",
      exposure: 0.3,
      grain: 0.2,
      lut: "match-0123456789ab",
      lutMix: 0.8,
    });
    const others = [{ name: "denoise", amount: 0.5 }];
    expect(checkEffects([...others, r.effect], "effects")).toHaveLength(2);
    expect(r.lut.name).toBe("match-0123456789ab");
    expect(r.residual).toEqual(spread);
    expect(r.notes).toEqual(["The colour transfer is mixed in at 50% over the global match."]);
    expect(r.before[0]).toContain("distance to the reference 5.50 JND");
    expect(r.after[0]).toContain("0.80 JND");
    expect(r.before).toContain("shadows: 0.020 greener, 0.030 lighter than the reference");
    expect(r.before).toContain("mids: matches");
    expect(r.before.join("\n")).toContain("skin: hue 3.0°");
    const sent = seen.at(-1);
    expect(sent?.reference).toEqual({ path: clip, from: 0, to: 1 });
    expect(sent?.base).toMatchObject({ exposure: 0.3, grain: 0.2, saturation: 1 });
    expect(sent?.options).toEqual({ mode: "editable", strength: 0.8, contentTolerance: 0.3 });
  });

  test("checks its arguments and says what's wrong", async () => {
    const ok = { reference: { path: clip }, clip: { path: clip } };
    const bad = (args: Record<string, unknown>, why: string) =>
      expect(match?.run({ ...ok, ...args })).rejects.toThrow(why);
    await bad({ reference: {} }, "reference needs a `path`");
    await bad({ clip: { path: join(home, "nope.mp4") } }, "clip not found");
    await bad({ clip: { path: clip, from: 3, to: 2 } }, "needs from < to");
    await bad({ mode: "fast" }, "mode must be one of editable, exact");
    await bad({ strength: 2 }, "strength must be from 0 to 1");
    await bad({ skinLock: 31 }, "skinLock must be from 0 to 30");
    await bad({ base: { warmth: 1 } }, "base: warmth isn't a grade setting");
    await bad({ base: { name: "denoise" } }, 'base is a grade, not a "denoise" effect');
    await bad({ reference: null }, "`color_grade` grades without one");
  });
});

describe("color_grade", () => {
  test("checks its arguments and says what's wrong", async () => {
    const bad = (args: Record<string, unknown>, why: string) =>
      expect(film?.run({ clip: { path: clip }, ...args })).rejects.toThrow(why);
    await bad({ clip: undefined }, "Give a `project`, or a `clip`");
    await bad({ project: join(home, "project.json") }, "Give a `project`, or a `clip`");
    await bad({ clip: { path: join(home, "nope.mp4") } }, "clip not found");
    await bad({ film: "noir" }, "film must be one of natural, warm, moody, crisp, off, all");
    await bad({ light: "sunny" }, "light must be one of auto, white, keep");
    await bad({ strength: 2 }, "strength must be from 0 to 1");
    await bad({ white: { x: 0.5 } }, "white.y must be from 0 to 1");
    await bad({ relight: 3 }, "relight must be from 0 to 2.5");
    await bad({ base: { warmth: 1 } }, "base: warmth isn't a grade setting");
    await expect(film?.run({ project: join(home, "none.json") })).rejects.toThrow("No project at");
    // A lone id, or an empty list, isn't every clip.
    for (const clips of ["c2", [], [2]])
      await expect(film?.run({ project: join(home, "none.json"), clips })).rejects.toThrow(
        "clips is a list of ids",
      );
  });
});

describe("color_lut", () => {
  const cubeText = (f: (r: number, g: number, b: number) => number[]) =>
    [
      "LUT_3D_SIZE 2",
      ...[0, 1].flatMap((b) => [0, 1].flatMap((g) => [0, 1].map((r) => f(r, g, b).join(" ")))),
    ].join("\n");

  test("imports a .cube into the library, lists it, and refuses a bad name or file", async () => {
    expect((await call(lut, { op: "list" })).luts).toEqual([]);
    const file = join(home, "Teal Orange (v2).cube");
    writeFileSync(
      file,
      cubeText((r, g, b) => [b, g, r]),
    );
    const done = await call(lut, { op: "import", path: file });
    expect(done).toMatchObject({ kind: "lut", name: "teal-orange-v2", format: "cube", from: "2" });
    expect(parseCube(readFileSync(done.path, "utf8")).size).toBe(33);
    await call(lut, { op: "import", path: file, name: "mine" });
    expect((await call(lut, { op: "list" })).luts).toEqual(["mine", "teal-orange-v2"]);
    await expect(lut?.run({ op: "import", path: file, name: "Bad Name" })).rejects.toThrow(
      "isn't a LUT name",
    );
    await expect(lut?.run({ op: "import", path: join(home, "gone.cube") })).rejects.toThrow(
      "not found",
    );
    const text = join(home, "notes.txt");
    writeFileSync(text, "x");
    await expect(lut?.run({ op: "import", path: text })).rejects.toThrow("Can't read a .txt");
    await expect(lut?.run({ op: "import" })).rejects.toThrow("needs a `path`");
  });

  test("imports a CDL as grade settings by id, ready for a grade effect", async () => {
    const file = join(home, "look.ccc");
    writeFileSync(
      file,
      `<ColorCorrectionCollection xmlns="urn:ASC:CDL:v1.2"><ColorCorrection id="warm"><SOPNode><Slope>1.1 1 0.9</Slope><Offset>0 0 0</Offset><Power>1 1 1</Power></SOPNode><SATNode><Saturation>1.2</Saturation></SATNode></ColorCorrection></ColorCorrectionCollection>`,
    );
    const r = await call(lut, { op: "import", path: file });
    expect(r.corrections).toEqual([
      { id: "warm", settings: { cdlSlopeR: 1.1, cdlSlopeB: 0.9, cdlSat: 1.2 } },
    ]);
    const effect = { name: "grade", ...r.corrections[0].settings };
    expect(checkEffects([effect], "effects")).toHaveLength(1);
  });

  test("exports a grade's colour part as a .cube, and its CDL read back equal", async () => {
    const grade = { exposure: 0.2, contrast: 1.1, saturation: 1.2, grain: 0.3 };
    const out = join(home, "out", "grade.cube");
    const done = await call(lut, { op: "export", format: "cube", path: out, grade, size: 17 });
    expect(done.left_out).toEqual(["grain"]);
    const text = readFileSync(out, "utf8");
    expect(parseCube(text).size).toBe(17);
    expect(text).toBe(cube({ ...GRADE_DEFAULTS, ...grade }, undefined, 17));

    const cdl = { cdlSlopeR: 1.15, cdlOffsetG: -0.02, cdlPowerB: 0.9, cdlSat: 1.1 };
    const file = join(home, "out", "grade.ccc");
    await call(lut, { op: "export", format: "cdl", path: file, grade: cdl });
    const [back] = readCdl(readFileSync(file, "utf8"));
    expect(back?.id).toBe("grade");
    expect(back?.cdl).toMatchObject(cdl);
    expect((await call(lut, { op: "import", path: file })).corrections[0].settings).toEqual(cdl);
  });

  test("refuses a CDL of a grade that sets more, unless forced, and a wrong extension", async () => {
    const grade = { cdlSlopeR: 1.1, exposure: 0.5, look: "punchy" };
    const file = join(home, "out", "more.cc");
    await expect(lut?.run({ op: "export", format: "cdl", path: file, grade })).rejects.toThrow(
      "also sets exposure, look",
    );
    expect(existsSync(file)).toBe(false);
    const forced = await call(lut, { op: "export", format: "cdl", path: file, grade, force: true });
    expect(forced.left_out).toEqual(["exposure", "look"]);
    expect(readFileSync(file, "utf8")).toContain("<Slope>1.1 1 1</Slope>");
    await expect(
      lut?.run({ op: "export", format: "cdl", path: join(home, "x.txt"), grade: {} }),
    ).rejects.toThrow("ending .cc");
    await expect(
      lut?.run({ op: "export", format: "cube", path: join(home, "x.lut"), grade: {} }),
    ).rejects.toThrow("ending .cube");
    await expect(lut?.run({ op: "export", path: file, grade: {} })).rejects.toThrow(
      "needs `format`",
    );
    await expect(lut?.run({ op: "export", format: "cube", path: file })).rejects.toThrow(
      "needs the `grade`",
    );
    await expect(lut?.run({ op: "burn" })).rejects.toThrow("op must be");
  });
});

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("Hald CLUT (integration)", () => {
  test("an identity Hald image graded by ffmpeg and imported back is the grade's LUT, under 0.5 ΔE2000", async () => {
    const grade = {
      ...GRADE_DEFAULTS,
      exposure: 0.3,
      temperature: 25,
      contrast: 1.15,
      saturation: 1.25,
      gainB: 0.92,
    };
    const truth = join(home, "truth.cube");
    writeFileSync(truth, cube(grade));
    mkdirSync(join(home, "hald"), { recursive: true });
    const identity = join(home, "hald", "identity.png");
    expect((await call(lut, { op: "hald", path: identity })).level).toBe(8);
    const graded = join(home, "hald", "graded.png");
    const proc = Bun.spawn([
      "ffmpeg",
      "-nostdin",
      "-loglevel",
      "error",
      "-y",
      "-i",
      identity,
      "-vf",
      `lut3d=file=${truth}:interp=trilinear`,
      graded,
    ]);
    expect(await proc.exited).toBe(0);
    const done = await call(lut, { op: "import", path: graded, name: "from-hald" });
    expect(done).toMatchObject({ name: "from-hald", format: "png", from: 64 });
    const [a, b] = [
      parseCube(readFileSync(truth, "utf8")),
      parseCube(readFileSync(done.path, "utf8")),
    ];
    const d: number[] = [];
    for (let i = 0; i < a.data.length; i += 3) {
      const px = (l: typeof a) =>
        displayToLab([l.data[i] as number, l.data[i + 1] as number, l.data[i + 2] as number]);
      d.push(deltaE2000(px(a), px(b)));
    }
    const mean = d.reduce((s, v) => s + v, 0) / d.length;
    const p95 = [...d].sort((x, y) => x - y)[Math.floor(d.length * 0.95)] as number;
    console.log(
      `Hald round trip over ${d.length} points: ΔE2000 mean ${mean.toFixed(3)}, p95 ${p95.toFixed(3)}, max ${Math.max(...d).toFixed(3)}`,
    );
    expect(mean).toBeLessThan(0.5);
    expect(p95).toBeLessThan(0.5);
  });

  test("a PNG that isn't a Hald CLUT is refused", async () => {
    await expect(lut?.run({ op: "hald", path: join(home, "x.jpg") })).rejects.toThrow(".png");
    mkdirSync(join(home, "hald"), { recursive: true });
    const frame = join(home, "hald", "frame.png");
    const proc = Bun.spawn([
      "ffmpeg",
      "-nostdin",
      "-loglevel",
      "error",
      "-y",
      "-i",
      clip,
      "-frames:v",
      "1",
      frame,
    ]);
    await proc.exited;
    await expect(lut?.run({ op: "import", path: frame })).rejects.toThrow("isn't a Hald CLUT");
  }, 30_000);
});
