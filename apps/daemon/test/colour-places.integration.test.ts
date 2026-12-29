import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initProject, walk } from "@mockingbird/versions";
import { colourTools } from "../src/colour/tools.ts";
import { checkEffects } from "../src/effects/filters.ts";
import { PICTURES } from "../src/mcp/call.ts";

type Effect = { name: string } & Record<string, unknown>;

/** `color_grade` told what the camera did and which clips are one place (docs/COLOUR_FILM.md §2), on files. */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("color_grade's places (integration)", () => {
  let dir = "";
  const saved = process.env.MOCKINGBIRD_HOME;
  // An end past the picture's edge, or no seed, and ffmpeg makes another wall each time.
  const wall =
    "gradients=c0=0x181818:c1=0xE0E0E0:x0=0:y0=0:x1=639:y1=359:seed=1:speed=0.00001:s=640x360:r=25:d=2";
  const noise = "noise=alls=10:allf=t";
  const film = (name: string, vf: string, source = wall) => {
    const file = join(dir, name);
    const made = Bun.spawnSync([
      ...["ffmpeg", "-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i", source],
      ...["-vf", `${vf},format=yuv420p`, "-c:v", "libx264", "-preset", "ultrafast", "-crf", "14"],
      file,
    ]);
    if (made.exitCode !== 0) throw new Error(made.stderr.toString());
    return file;
  };
  /** A camera `warm` stops off, in linear light. */
  const off = (warm: number) =>
    `${noise},colorchannelmixer=rr=${2 ** (warm / 2 / 2.4)}:bb=${2 ** (-warm / 2 / 2.4)}`;
  const grade = async (args: Record<string, unknown>, call: object = {}) => {
    const tool = colourTools.find((t) => t.name === "color_grade");
    return JSON.parse(String(await tool?.run(args, call as never)));
  };
  const projectOf = (name: string, clips: object[], more = {}) => {
    const file = join(dir, name, "project.json");
    mkdirSync(join(dir, name), { recursive: true });
    const known = clips.map((c, i) => ({ id: `c${i + 1}`, from: 0, to: 1, ...c }));
    const p = { version: 1, clips: known, texts: [], inserts: [], audio: [], ...more };
    writeFileSync(file, JSON.stringify(p));
    return file;
  };
  const text = (file: string) => readFileSync(file, "utf8");
  const effects = (file: string, id: string): Effect[] => {
    const { clips, inserts } = JSON.parse(text(file));
    return [...clips, ...inserts].find((c: { id: string }) => c.id === id).effects;
  };
  const of = (file: string, id: string) =>
    effects(file, id)?.find((e) => e.name === "grade") as Effect;
  /** What of a grade a place shares: not the faces' or the edges'. */
  const shared = (file: string, id: string) => {
    const { warp: _, fitted: __, vignetteX: ___, vignetteY: ____, ...rest } = of(file, id);
    return rest;
  };
  let [room, blue, screen] = ["", "", ""];
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mb-places-"));
    process.env.MOCKINGBIRD_HOME = join(dir, "home");
    room = film("room.mp4", noise);
    blue = film("blue.mp4", off(-0.7));
    screen = film(
      "screen.mp4",
      "drawgrid=w=40:h=22:t=2:c=0x24292E",
      "color=c=0xF6F8FA:s=640x360:r=25:d=2",
    );
  });
  afterAll(() => {
    if (saved === undefined) delete process.env.MOCKINGBIRD_HOME;
    else process.env.MOCKINGBIRD_HOME = saved;
    rmSync(dir, { recursive: true, force: true });
  });

  test("a whole video in places is one edit, and what's by hand, a screen and a blend stay", async () => {
    const own = [{ name: "grade", saturation: 1.3 }];
    const inserts = [{ id: "b1", path: blue, from: 0, to: 1, blend: "screen" }];
    const file = projectOf(
      "all",
      [
        ...[{ path: room }, { path: blue }, { path: room, effects: own }, { path: screen }],
        ...[{ path: room, from: 1, to: 2 }, { path: room, effects: own }, { path: room }],
      ],
      { inserts },
    );
    initProject(join(dir, "all"));
    const n = walk(join(dir, "all")).length;
    const r = await grade({
      project: file,
      places: [
        { clips: ["c5", "c1", "c3", "c4", "b1"] },
        { clips: ["c2"], cast: { blue: 0.7 }, exposure: 0.3, strength: 0.5 },
      ],
    });
    expect(r.saved).toBe(file);
    expect(walk(join(dir, "all"))).toHaveLength(n + 1);
    expect(r.scenes.map((s: { pairs: string }) => s.pairs)).toEqual(["1: c5 c1", "2: c2"]);
    // c6 and c7 are in no place. One has a grade, and the other would stand out.
    expect(r.in_no_place).toStartWith("c7: never graded");
    expect(r.left_alone).toEqual({
      c3: expect.stringContaining("a grade of its own"),
      c4: expect.stringContaining("a screen"),
      b1: expect.stringContaining("blended"),
    });
    expect([effects(file, "c3"), effects(file, "c6")]).toEqual([own, own]);
    expect([effects(file, "c4"), effects(file, "b1")]).toEqual([undefined, undefined] as never);
    expect(of(file, "c2")).toMatchObject({ temperature: 70, exposure: 0.3 });
    checkEffects(effects(file, "c2"), "effects");
    const rest = await grade({ project: file, places: [{ clips: ["c7"] }] });
    // All but the screen have a grade by now.
    expect(rest.in_no_place).toStartWith("c4: never graded");
    // Named in the call's own `clips`, the one by hand is graded after all.
    await grade({ project: file, clips: ["c3"], exposure: 0.2 });
    expect(of(file, "c3")).toMatchObject({ exposure: 0.2 });
    expect(of(file, "c3")).toHaveProperty("fitted");
    const only = projectOf("only", [{ path: screen }]);
    expect(await grade({ project: only, places: [{ clips: ["c1"] }] })).toEqual({
      ...{ saved: null, left_alone: { c1: expect.stringContaining("a screen") } },
    });
  }, 60_000);

  test("a place from two files that read as two lights comes out with one curve and one balance", async () => {
    const file = projectOf("two", [{ path: room }, { path: blue }]);
    await grade({ project: file });
    expect(shared(file, "c1")).not.toEqual(shared(file, "c2"));
    const r = await grade({ project: file, places: [{ clips: ["c1", "c2"] }] });
    expect(r.scenes).toHaveLength(1);
    expect(shared(file, "c1")).toEqual(shared(file, "c2"));
    expect(r.apart).toEqual({ c2: expect.stringMatching(/warmth 0\.[67]\d cooler/) });
    expect(r.apart_means).toContain("second camera");
    // As the second camera it is, it lands beside the first.
    const places = [
      { clips: ["c1"], cast: {} },
      { clips: ["c2"], cast: { blue: 0.7 } },
    ];
    const two = await grade({ project: file, places });
    expect(two).not.toHaveProperty("apart");
    expect(two.scenes[1].light).toContain("0.70 stops cool (temperature 70, tint 0)");
    // This camera has no roll-off, so under a tenth of a stop is left in its brightest tones.
    expect(two.scenes[1].light).toMatch(/now reads (neutral|0\.0\d stops (warm|cool))/);
  }, 60_000);

  test("clips of a place that don't share an exposure are fitted apart, and `apart` says what's left", async () => {
    const dark = film("dark.mp4", `${noise},colorlevels=romax=0.66:gomax=0.66:bomax=0.66`);
    const lit = [{ name: "grade", exposure: 1.44 }];
    const file = projectOf("dark", [{ path: room }, { path: dark, effects: lit }]);
    const r = await grade({ project: file, places: [{ clips: ["c1", "c2"] }] });
    expect(r.scenes).toHaveLength(2);
    expect(of(file, "c2")).toMatchObject({ exposure: 1.44 });
    expect(r.apart.c2).toMatch(/middle 1\.\d+ darker > (alike|0\.[012]\d)/);
  }, 60_000);

  test("a cast is taken out once and whole, holds in every later call, and `{}` clears it", async () => {
    const file = projectOf("cast", [{ path: film("bluer.mp4", off(-2)) }]);
    const c1 = { project: file, clips: ["c1"] };
    const cast = { blue: 2 };
    /** The stops of warmth its grade puts in, all told. */
    const warm = () => {
      const { temperature = 0, gainR = 1, gainB = 1 } = of(file, "c1") as Record<string, number>;
      return (temperature as number) / 100 + 2.4 * Math.log2((gainR as number) / (gainB as number));
    };
    await grade({ ...c1, cast, film: "off" });
    const once = text(file);
    expect(warm()).toBeCloseTo(2, 2);
    // It fades toward white, as the camera's curve faded it on the way in.
    expect(of(file, "c1")).toMatchObject({ rolloff: 1 });
    await grade({ ...c1, cast });
    expect(text(file)).toBe(once);
    // A plain call takes nothing more out, and half the grade is still the whole of the cast.
    await grade({ project: file });
    expect(text(file)).toBe(once);
    await grade({ ...c1, strength: 0.5 });
    expect(warm()).toBeCloseTo(2, 2);
    await grade({ ...c1, cast, strength: 0.5, film: "warm" });
    // The film's own warmth is half as strong.
    expect(warm()).toBeWithin(2, 2.16);
    // Nor does a word about the light bring back the part of it that temperature can't hold.
    for (const light of ["keep", "auto"]) {
      await grade({ ...c1, light });
      expect(warm()).toBeWithin(2, 2.16);
    }
    await grade({ ...c1, cast: {}, film: "off" });
    expect(warm()).toBe(0);
    expect(of(file, "c1")).not.toHaveProperty("rolloff");
    const half = { project: file, exposure: 0.5, clips: ["c1"] };
    await grade(half);
    expect(of(file, "c1")).toMatchObject({ exposure: 0.5, rolloff: 1 });
    await grade({ ...half, exposure: 0 });
    for (const k of ["exposure", "rolloff"]) expect(of(file, "c1")).not.toHaveProperty(k);
    // Log has the display transform's own, and what a person set of a clip's light is as they left it.
    const effects = (g: object) => [{ name: "grade", ...g }];
    const more = projectOf("cast-more", [
      { path: blue, effects: effects({ input: "slog3" }) },
      { path: blue, effects: effects({ temperature: 40 }) },
      { path: blue, effects: effects({ temperature: 40, rolloff: 0.5 }) },
    ]);
    const c3 = { clips: ["c3"], cast };
    await grade({ project: more, places: [{ clips: ["c1"], cast }, { clips: ["c2"] }, c3] });
    expect(of(more, "c1")).toMatchObject({ temperature: 100 });
    expect(of(more, "c2")).toMatchObject({ temperature: 40 });
    for (const id of ["c1", "c2"]) expect(of(more, id)).not.toHaveProperty("rolloff");
    // How much of it somebody chose is theirs too, until there's no light left to fade.
    expect(of(more, "c3")).toMatchObject({ temperature: 100, rolloff: 0.5 });
    await grade({ project: more, ...c3, cast: {} });
    expect(of(more, "c3")).not.toHaveProperty("rolloff");
  }, 60_000);

  test("before is the clip as the call found it, as the sheet has it, and not with its cast and exposure in", async () => {
    const file = projectOf("before", [{ path: blue }, { path: blue, from: 1, to: 2 }]);
    const scenes = async (args: object) => (await grade({ project: file, ...args })).scenes;
    const tones = (s: Record<string, string>) =>
      [s.tone, s.colour].map((v) => v?.split(" > ")[0]) as [string, string];
    const [came] = await scenes({});
    const told = { clips: ["c1", "c2"], cast: { blue: 0.7 }, exposure: 0.8 };
    const [once] = await scenes(told);
    expect(tones(once)).toEqual(tones(came));
    expect(Number(tones(came)[1])).toBeGreaterThan(0.02);
    // They're the clip's own by the next call, which finds it a neutral grey and lit.
    const [again] = await scenes(told);
    expect(Number(tones(again)[1])).toBeLessThan(0.6 * Number(tones(came)[1]));
    expect(Number(tones(again)[0].split(" ")[1])).toBeGreaterThan(
      Number(tones(came)[0].split(" ")[1]) + 0.1,
    );
  }, 60_000);

  test("every film side by side has the cast and the exposure the call says", async () => {
    const c1 = { project: projectOf("films", [{ path: blue }]), clips: ["c1"], film: "all" };
    /** The middle of each picture on the sheet: the clip as it came, then a film each. */
    const across = async (args: object) => {
      const { sheets } = await grade({ ...c1, ...args });
      const vf = ["-vf", "scale=5:1:flags=area,format=rgb24", "-f", "rawvideo", "-"];
      const { stdout } = Bun.spawnSync(["ffmpeg", "-v", "error", "-i", sheets[0], ...vf]);
      const px = Array.from({ length: 5 }, (_, i) => [...stdout.subarray(3 * i, 3 * i + 3)]);
      return px.map(([r = 0, g = 0, b = 0]) => ({ warm: 2.4 * Math.log2(r / b), light: g }));
    };
    const [came, said] = [await across({}), await across({ cast: { blue: 0.7 }, exposure: -3 })];
    expect(said[0]).toEqual(came[0]);
    for (const i of [1, 2, 3, 4]) {
      // Of the 0.7, what a camera with no roll-off of its own shows once it's three stops down.
      expect(said[i]?.warm).toBeGreaterThan((came[i]?.warm as number) + 0.3);
      expect(said[i]?.light).toBeLessThan(0.8 * (came[i]?.light as number));
    }
  }, 60_000);

  test("a window alone in a place leaves the grades there as they are", async () => {
    const file = projectOf("window", [{ path: room }, { path: blue }]);
    await grade({ project: file });
    const was = of(file, "c1");
    const places = [
      { clips: ["c1"], relight: 1 },
      { clips: ["c2"], film: "crisp" },
    ];
    const r = await grade({ project: file, places });
    expect(r.relit).toEqual({ c1: expect.stringContaining("no face") });
    expect(r.scenes.map((s: object) => Object.keys(s).length > 1)).toEqual([false, true]);
    expect(of(file, "c1")).toEqual(was);
  }, 60_000);

  test("the sheets come as pictures too, and the text says which", async () => {
    const file = projectOf("sheets", [{ path: room }]);
    const got: [string, string | undefined][] = [];
    const show = (fits: boolean) => (jpeg: string, label?: string) => {
      got.push([jpeg, label]);
      return fits;
    };
    const r = await grade({ project: file }, { show: show(true) });
    expect(got).toEqual([[r.sheets[0], "Sheet 1 of 1"]]);
    expect(r.shown).toBe("in this reply: sheet 1 of 1");
    const none = await grade({ project: file }, { show: show(false) });
    expect(none.shown).toContain("in this reply: none of 1");
    expect(await grade({ project: file })).not.toHaveProperty("shown");
    // One that's more than a reply holds is never offered, or `show` would take it: it's the first.
    const square = "color=c=gray:s=1280x1280:r=25:d=1";
    const snow = film("loud.mp4", "noise=alls=100:allf=t", square);
    const loud = projectOf("loud", [{ path: snow }]);
    got.length = 0;
    const big = await grade({ project: loud, clips: ["c1"] }, { show: show(true) });
    if (Bun.file(big.sheets[0]).size > PICTURES) expect(got).toEqual([]);
    else throw new Error("the sheet isn't big enough to test with");
    expect(big.shown).toContain("at their paths");
  }, 60_000);
});
