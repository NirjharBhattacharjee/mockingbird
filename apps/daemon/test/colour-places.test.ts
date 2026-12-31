/** What `color_grade` can be told (docs/COLOUR_FILM.md §2): a cast, an exposure, and which clips are one place. No ffmpeg. */
import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GRADE_DEFAULTS, type Grade } from "@mockingbird/grade";
import { gradePixel } from "@mockingbird/grade/bake";
import { lightOf, pickFaces, pixels, readFilm, sameLight } from "@mockingbird/grade/film-read";
import type { V3 } from "@mockingbird/grade/inputs";
import { rolloffOf } from "@mockingbird/grade/rolloff";
import { random } from "@mockingbird/grade/stats";
import { gradeAll, type Scene } from "../src/colour/grade.ts";
import { orderOf, placesOf } from "../src/colour/places.ts";
import { castOf } from "../src/colour/read/picture.ts";
import { lightWords } from "../src/colour/read/show.ts";
import { apartWords, sceneWords, skinWords } from "../src/colour/report.ts";
import type { Seen } from "../src/colour/see.ts";
import { colourTools } from "../src/colour/tools.ts";

/** A display colour in a light `warm` stops off neutral and `up` stops brighter. */
const lit = (c: V3, warm: number, up = 0) =>
  c.map((v, k) => v * 2 ** ((up + ((1 - k) * warm) / 2) / 2.4)) as V3;

/** A clip of a grey room, as the camera made it: `warm` stops off and `up` stops brighter. */
function clip(id: string, path: string, { warm = 0, up = 0, base = {} as Partial<Grade> } = {}) {
  const r = random(5);
  const rgb = Array.from({ length: 4000 }, (_, i) => {
    const v = [0.1, 0.3, 0.5, 0.8][i % 4] as number;
    return lit([v, v, v], warm, up).map((x) => x * (0.97 + 0.06 * r()));
  }).flat();
  const px = pixels({ rgb: Float32Array.from(rgb), width: 100, height: 40, shots: [0] });
  const read = readFilm(px.rgb, px, pickFaces(px.rgb, px));
  const s = { id, path, px, read, base: { ...GRADE_DEFAULTS, ...base }, cuts: [] };
  return { ...s, kind: { kind: "display" } } as unknown as Seen;
}
/** `seen` graded as one place told `args`, as `gradeProject` does it. */
const place = async (seen: Seen[], args: Record<string, unknown> = {}) => {
  const { camera, relight: _, film: __, ...how } = orderOf(args);
  const based = seen.map((s) => ({ ...s, base: { ...s.base, ...camera } }));
  return gradeAll(based, { ...how, film: (args.film as "off") ?? undefined }, true);
};
const gradeOf = (scenes: Scene[], id: string) =>
  scenes.flatMap((s) => s.shots).find((s) => s.id === id)?.grade as Grade;
/** How far off neutral a grey the camera made `warm` stops off comes out of `g`. */
const left = (g: Grade, warm: number, v = 0.4) => {
  const [r, , b] = gradePixel(lit([v, v, v], warm), { ...g });
  return 2.4 * Math.log2(r / b);
};

test("a cast is all temperature and tint, however big", () => {
  const of = (cast: object) => {
    const { camera, light } = orderOf({ cast });
    return [camera?.temperature, camera?.tint, light];
  };
  const rest = (warm: number, green: number) => ({ cast: { warm, green } });
  // What the camera did is said, so to keep the light is to say it again.
  expect(orderOf({ cast: { blue: 0.7 }, light: "keep" })).toEqual(orderOf({ cast: { blue: 0.7 } }));
  expect(of({ blue: 0.7 })).toEqual([70, 0, rest(0, 0)]);
  expect(of({ orange: 0.4, green: 0.2 })).toEqual([-40, 40, rest(0, 0)]);
  expect(of({ orange: 2.5, magenta: 1.5 })).toEqual([-250, -300, rest(0, 0)]);
  expect(of({})).toEqual([0, 0, rest(0, 0)]);
  // Absolute, and nothing of the clip's own is touched when nothing's said.
  expect(orderOf({ exposure: 0 }).camera).toEqual({ exposure: 0 });
  expect(orderOf({ strength: 0.5 }).camera).toBeUndefined();
});

test("the whole cast goes at half strength, and is a neutral grey again", async () => {
  for (const [warm, cast] of [
    [-0.7, { blue: 0.7 }],
    [2, { orange: 2 }],
    [-3, { blue: 3 }],
  ] as const)
    for (const strength of [0, 0.5, 1]) {
      const scenes = await place([clip("c1", "a", { warm })], { cast, strength, film: "off" });
      expect(Math.abs(left(gradeOf(scenes, "c1"), warm))).toBeLessThan(0.02);
    }
});

/** `c` as a camera `warm` and `green` stops off gives it: the cast goes into the light, under its roll-off. */
function shot(c: V3, warm: number, green: number) {
  const camera = rolloffOf(1) as NonNullable<ReturnType<typeof rolloffOf>>;
  const k = [warm / 2 - green / 3, (2 * green) / 3, -warm / 2 - green / 3].map((v) => 2 ** v);
  const luma = (v: number[]) => 0.2126 * (v[0] ?? 0) + 0.7152 * (v[1] ?? 0) + 0.0722 * (v[2] ?? 0);
  const out = c.map((v, i) =>
    camera.on(((camera.off(v) ** 2.4 * (k[i] ?? 1)) / luma(k)) ** (1 / 2.4)),
  );
  return out.map((v) => Math.min(1, v)) as V3;
}
/** What `color_read` says of a thing that shows as `c`, and the settings that reading gives as `cast`. */
const readAs = (c: V3) =>
  lightOf(c.map((v) => (rolloffOf(1) as { off(v: number): number }).off(v)));
const given = (c: V3): Grade => {
  const { camera } = orderOf({ cast: castOf(readAs(c)) });
  return { ...GRADE_DEFAULTS, ...camera, rolloff: 1 };
};

test("a cast past a stop fades toward white, and leaves what's light neutral", () => {
  for (const v of [0.8, 0.85])
    for (const [warm, green] of [
      [-2, 0],
      [-1.5, 0],
      [1.5, 0],
      [2, 0],
      [-2, 0.5],
      [0, 1.5],
      [0, -1.5],
    ] as const) {
      const thing = shot([v, v, v], warm, green);
      const left = readAs(gradePixel(thing, given(thing)));
      expect([Math.abs(left.warm) < 0.1, Math.abs(left.green) < 0.1]).toEqual([true, true]);
    }
});

test("burnt white stays white with a cast of 2 stops taken out", () => {
  for (const cast of [{ blue: 2 }, { orange: 2 }, { green: 1.5 }, { magenta: 1.5 }]) {
    const g = { ...GRADE_DEFAULTS, ...orderOf({ cast }).camera, rolloff: 1 };
    for (const v of gradePixel([1, 1, 1], g)) expect(v).toBeCloseTo(1, 3);
  }
});

test("a grade with part of a cast in the fit keeps it there under `auto`", async () => {
  const fitted = "off 1 - x cast:-0.5,0";
  const base = { temperature: 100, rolloff: 1, fitted };
  for (const light of ["auto", "keep"]) {
    const scenes = await place([clip("c1", "a", { base })], { light, film: "off" });
    expect(gradeOf(scenes, "c1")).toMatchObject({ temperature: 100 });
    expect(gradeOf(scenes, "c1").gainB).toBeLessThan(1);
  }
});

test("clips of one place share a curve and a balance from any file, however they read", async () => {
  const seen = [clip("c1", "a"), clip("c2", "b", { warm: 0.9 }), clip("c3", "a", { up: -1.5 })];
  const [a, b, c] = seen as [Seen, Seen, Seen];
  expect([sameLight(a.read, b.read), sameLight(a.read, c.read)]).toEqual([false, false]);
  const scenes = await place(seen);
  expect(scenes).toHaveLength(1);
  const [one, two, three] = ["c1", "c2", "c3"].map((id) => gradeOf(scenes, id));
  expect(two).toEqual(one as Grade);
  expect(three).toEqual(one as Grade);
  // Without the word of somebody who sees them they're three lights.
  expect(await gradeAll(seen, {})).toHaveLength(3);
  // What's their own keeps them apart: an exposure one has, and a cast said of one before.
  const own = [a, clip("c2", "b", { base: { exposure: 0.5 } }), b, c].map((s, i) => ({
    ...s,
    id: `c${i + 1}`,
  }));
  expect((await place(own)).map((s) => s.shots.map((x) => x.id))).toEqual([
    ["c1", "c3", "c4"],
    ["c2"],
  ]);
  // Until the call gives them all the same.
  expect(await place(own, { exposure: 0.5 })).toHaveLength(1);
});

test("`apart` says how clips read against the place's first, before and after", async () => {
  const [a, warm, dark] = [
    clip("c1", "a"),
    clip("c2", "b", { warm: 0.9 }),
    clip("c3", "a", { up: -1.4, base: { exposure: 1.4 } }),
  ] as [Seen, Seen, Seen];
  const words = apartWords(await place([a, warm, dark, clip("c4", "b")]));
  expect(Object.keys(words)).toEqual(["c2", "c3"]);
  expect(words.c2).toMatch(
    /^beside c1, in stops: warmth 0\.\d+ warmer.*one grade, so as far apart/,
  );
  expect(Number(words.c2?.match(/warmth ([\d.]+)/)?.[1])).toBeCloseTo(0.9, 1);
  // Its exposure was put right, so it's fitted on its own and lands beside the first.
  expect(words.c3).toMatch(/middle 1\.\d+ darker > (alike|0\.[012])/);
  expect(words.c3).not.toContain("share one grade");
  expect(apartWords(await place([a]))).toEqual({});
});

test("the light line says what was taken out as the camera's, and where", async () => {
  const seen = [clip("c1", "a", { warm: -1.5 })];
  const [scene] = await place(seen, { cast: { blue: 1.5 }, film: "crisp" });
  const { light } = sceneWords(scene as Scene, {});
  expect(light).toContain("1.50 stops cool (temperature 150, tint 0)");
  expect(light).toContain("(`cast`)");
  const [right] = await place([clip("c1", "a")], { cast: {}, film: "crisp" });
  expect(sceneWords(right as Scene, {}).light).toBe(
    "the camera's, taken out: nothing; now reads neutral (`cast`)",
  );
  // What's left may be a wall's: it says how sure it is, and what it goes by.
  const [wall] = await place([clip("c1", "a", { warm: 0.8 })], { cast: {}, film: "crisp" });
  expect(sceneWords(wall as Scene, {}).light).toMatch(
    /now reads 0\.\d+ stops warm, sure \d\.\d of 1, off what's bright and plain: a light's/,
  );
});

test("a file in no project is told of nothing that call refuses", async () => {
  for (const light of ["auto", "white"] as const) {
    // More than light "white" takes out by itself.
    const [scene] = await place([clip("c1", "a", { warm: 2.4 })], { light, film: "crisp" });
    const words = (alone: boolean) => JSON.stringify(sceneWords(scene as Scene, { alone }));
    for (const only of ["`color_read`", "`cast`"]) {
      expect(words(false)).toContain(only);
      expect(words(true)).not.toContain(only);
    }
    expect(words(true)).toContain("`white`");
  }
});

test("a face's hue is never minus nothing", () => {
  const skin = { rgb: [0.4, 0.4, 0.4] as V3, chroma: 0.026, luma: 0.39, face: 0.3 };
  expect(skinWords({ ...skin, hue: -0.3 })).toBe("0° 0.026 0.39");
  expect(skinWords({ ...skin, hue: -12.4 })).toBe("-12° 0.026 0.39");
});

const doubtsOf = async (
  up: number,
  args: Record<string, unknown> = {},
  { alone = false, ...more }: { alone?: boolean; kind?: object } = {},
) => {
  const seen = { ...clip("c1", "a", { up }), ...more } as Seen;
  const [scene] = await place([seen], args);
  return (sceneWords(scene as Scene, { ...orderOf(args), alone }).doubts ?? []).join();
};

test("a picture darker or lighter than most says by how much and what can be why, until its exposure is said to be right", async () => {
  const asks = (words: string) => words.match(/`exposure` (-?[\d.]+) (on|with)/)?.[1];
  const dark = await doubtsOf(-2);
  expect(dark).toMatch(
    /^It came 2\.\d stops darker than most clips: a night, a light in the picture/,
  );
  for (const says of [
    ...["or a camera set too dark. The grade brought it up 1.", ". `exposure` 2."],
    ...["puts all of it back; 0 says it's right", 'film "moody"'],
  ])
    expect(dark).toContain(says);
  // Half of it said, the other half is still named, and what to send is still the same number:
  // 0 would take that half off again.
  const half = await doubtsOf(-2, { exposure: 1 });
  expect(half).toMatch(/^With `exposure` 1 it's 1\.\d stops darker/);
  expect(asks(half)).toBe(asks(dark));
  expect(half).not.toContain("0 says");
  const light = await doubtsOf(1.2);
  expect(light).toMatch(
    /^It came 1\.\d stops lighter than most clips: a bright sky.*set too bright/,
  );
  expect(asks(light)).toMatch(/^-1\.\d$/);
  for (const right of [{ exposure: 0 }, { exposure: 2.2 }])
    expect(await doubtsOf(-2, right)).not.toContain("darker than most");
  // A file in no project has its settings in `base`, where 0 is what it had.
  const alone = await doubtsOf(-2, {}, { alone: true });
  expect(alone).toContain("with `rolloff: 1` in `base` puts all of it back. A night");
  // So far off, a number would be made up, and could be more than `exposure` takes.
  const black = await doubtsOf(-5);
  expect(black).toMatch(/^It came more than 3 stops darker than most clips/);
  expect(asks(black)).toBeUndefined();
  expect(await doubtsOf(-2, { film: "off", strength: 0, exposure: 0 })).toBe("");
  expect(await doubtsOf(0)).toBe("");
});

test("a flat picture may only be dim, and one that reads as log has its stops said for Rec.709 (#1385)", async () => {
  const signs = ["highlights stop at 0.450", "range only 0.350"];
  const flat = await doubtsOf(-2, {}, { kind: { kind: "ambiguous", signs } });
  expect(flat).toContain("c1: flat and dull (highlights stop at 0.450, range only 0.350): haze");
  expect(flat).toContain("darker than most clips");
  const log = await doubtsOf(-2, {}, { kind: { kind: "log", confidence: 0.8, signs } });
  expect(log).toContain("c1: footage: log (confidence 80%");
  expect(log).toMatch(/If c1 is Rec\.709 and not log: It came 2\.\d stops darker than most clips/);
  const light = await doubtsOf(1.2, {}, { kind: { kind: "log", confidence: 0.8, signs } });
  expect(light).not.toContain("most clips");
  // Less far off than other footage has to be.
  const near = await doubtsOf(-0.6, {}, { kind: { kind: "log", confidence: 0.8, signs } });
  expect(near).toMatch(
    /If c1 is Rec\.709 and not log: It came 0\.\d stops darker.*`exposure` 0\.\d/,
  );
  expect(await doubtsOf(-0.6)).not.toContain("darker than most");
  // `color_read`'s line.
  const dim = clip("c1", "a", { up: -2 });
  const read = lightWords({ ...dim, kind: { kind: "log" } as Seen["kind"] });
  expect(read).toMatch(/, if it isn't log, 2\.\d stops darker than most$/);
  expect(lightWords(dim)).toMatch(/, 2\.\d stops darker than most$/);
  expect(lightWords(dim)).not.toContain("isn't log");
});

test("each thing that can't be said is refused, and says why", async () => {
  const run = colourTools.find((t) => t.name === "color_grade")?.run;
  const dir = mkdtempSync(join(tmpdir(), "mb-places-"));
  const project = join(dir, "project.json");
  const file = join(dir, "a.mp4");
  writeFileSync(file, "");
  const clips = ["c1", "c2"].map((id) => ({ id, path: file, from: 0, to: 1 }));
  const more = { texts: [], inserts: [], audio: [], size: "640x360" };
  writeFileSync(project, JSON.stringify({ version: 1, clips, ...more }));
  const bad = async (args: Record<string, unknown>, why: string) => {
    await expect(run?.({ project, ...args })).rejects.toThrow(why);
  };
  const c1 = { clips: ["c1"] };
  const cast = { blue: 0.7 };
  await bad({ cast }, "`cast` and `exposure` need `clips`");
  await bad({ exposure: 1 }, "`cast` and `exposure` need `clips`");
  await bad({ ...c1, exposure: 6 }, "exposure must be from -5 to 5; got 6");
  await bad({ ...c1, cast: { blue: -1 } }, "cast.blue must be from 0 to 3; got -1");
  await bad({ ...c1, cast: { green: 2 } }, "cast.green must be from 0 to 1.5; got 2");
  await bad({ ...c1, cast: { blue: 1, orange: 1 } }, "one way or the other: orange or blue");
  await bad({ ...c1, cast: { green: 1, magenta: 1 } }, "green or magenta");
  await bad({ ...c1, cast: { warm: 1 } }, "`magenta`, not `warm`");
  for (const odd of [null, 0.7, ["blue"], "blue"])
    await bad({ ...c1, cast: odd }, "{} says it had the light right");
  await bad({ ...c1, cast, light: "white" }, "leave out `light`");
  await bad({ ...c1, cast, white: { x: 0.5, y: 0.5 } }, "leave out `white`");
  // A file in no project has them in `base`.
  const alone = { project: undefined, clip: { path: file } };
  for (const said of [{ cast }, { exposure: 1 }, { places: [c1] }])
    await bad({ ...alone, ...said }, "has them in `base`");
  // Places.
  for (const places of [[], {}, null, Array.from({ length: 41 }, () => c1)])
    await bad({ places }, "places is a list of 1 to 40");
  for (const said of [
    ...[c1, { film: "warm" }, { strength: 1 }, { light: "keep" }, { cast }, { exposure: 0 }],
    ...[{ relight: 1 }, { white: { x: 0, y: 0 } }],
  ])
    await bad({ places: [c1], ...said }, `move \`${Object.keys(said)[0]}\` into a place`);
  await bad({ places: ["c1"] }, "places[0] is an object with `clips`");
  await bad({ places: [c1, {}] }, "places[1] needs `clips`");
  await bad({ places: [{ clips: "c1" }] }, 'places[0].clips is a list of ids, such as ["c2"].');
  await bad({ places: [{ ...c1, white: { x: 0, y: 0 } }] }, "places[0] takes `clips`");
  await bad({ places: [{ ...c1, film: "all" }] }, "places[0].film must be one of natural");
  await bad({ places: [c1, { clips: ["c2"], cast: { blue: 4 } }] }, "places[1].cast.blue must be");
  await bad({ places: [{ ...c1, cast, light: "white" }] }, "places[0].cast says all");
  await bad({ places: [c1, { clips: ["c2", "c1"] }] }, "c1 is in places[0] and places[1]");
  await bad({ places: [c1, { clips: ["c9"] }] }, "No clip c9 in the project; it has c1, c2.");
  // The same clip said twice in one place is only said twice.
  expect(placesOf({ places: [{ clips: ["c1", "c1"] }] })?.[0]?.clips).toEqual(["c1"]);
});
