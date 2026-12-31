import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { GRADE_DEFAULTS, type Grade } from "@mockingbird/grade";
import { filmGrade } from "@mockingbird/grade/film";
import { pickFaces, pixels, readFilm } from "@mockingbird/grade/film-read";
import { unrolled } from "@mockingbird/grade/pixel";
import type { Project } from "@mockingbird/timeline";
import { keep } from "../src/colour/read/kept.ts";
import { castOf, lightOfCamera, type Picture, stopsOfCamera } from "../src/colour/read/picture.ts";
import { wordsHeard } from "../src/colour/read/said.ts";
import { placesOf, sheetsOf } from "../src/colour/read/strip.ts";
import { tagWords } from "../src/colour/read/tags.ts";
import {
  against,
  alike,
  castAt,
  differs,
  middleOf,
  rgbOf,
  spotIn,
  squareAt,
} from "../src/colour/read/things.ts";
import { colourReadTools } from "../src/colour/read/tools.ts";
import { heardFile } from "../src/transcript/words.ts";

type Rgb = [number, number, number];
/** A 640x360 picture, 0 to 255, of what `at` gives for each pixel. */
function picture(at: (x: number, y: number) => Rgb): Picture {
  const [w, h] = [640, 360];
  const rgb = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rgb.set(at(x, y), (y * w + x) * 3);
  return { rgb, w, h };
}
/** The middle of a picture, read as something plain or not. */
const middle = (p: Picture, plain = true) => spotIn(p, squareAt(p, { x: 0.5, y: 0.5 }), plain);
const flat = (...c: Rgb) => middle(picture(() => c));
/** The same few levels up or down for each pixel, however often it's asked. */
const noise = (x: number, y: number, k: number, by: number) =>
  Math.round((((x * 7919 + y * 104729 + k * 1299709) % 101) / 50 - 1) * by);

describe("what a spot reads", () => {
  test("a cast is stops of linear light, in `cast`'s form, and grey has none", () => {
    expect(castAt(flat(128, 128, 128), "white")).toEqual({});
    // Red over blue in light is 2.4 log2(140/120).
    expect(castAt(flat(140, 130, 120), "grey").orange).toBeCloseTo(2.4 * Math.log2(140 / 120), 1);
    expect(castAt(flat(120, 130, 140), "white")).toMatchObject({ blue: 0.53 });
    expect(castAt(flat(130, 120, 130), "white")).toEqual({ magenta: 0.28 });
    expect(castOf({ warm: 0.029, green: -0.029 })).toEqual({});
  });

  test("a pale thing is measured against its own colour, not against neutral", () => {
    const cream = rgbOf("#f0e6d2");
    const s = flat(...(cream.map((v) => Math.round(v * 255)) as Rgb));
    expect(castAt(s, "#f0e6d2")).toEqual({});
    expect(castAt(s, "white").orange).toBeGreaterThan(0.3);
    // Worked back out of the camera's curve, its own colour is too.
    for (const input of ["rec709", "slog3"] as const) {
      const off = unrolled(input);
      const p = picture(() => cream.map((v) => Math.round(v * 255)) as Rgb);
      const back = spotIn(p, squareAt(p, { x: 0.5, y: 0.5 }), true, off);
      expect(castAt(back, "#f0e6d2", off)).toEqual({});
      expect(castAt(back, "#f0e6d2").orange).toBeGreaterThan(0.1);
    }
  });

  test("near white, the camera's reading has back what its curve hid, and the colour is as it's shown", () => {
    const read = (...c: Rgb) => {
      const p = picture(() => c);
      const box = squareAt(p, { x: 0.5, y: 0.5 });
      return [spotIn(p, box, true), spotIn(p, box, true, unrolled("rec709"))] as const;
    };
    const [shown, camera] = read(238, 228, 218);
    expect(camera.rgb).toEqual(shown.rgb);
    expect(camera.warm / shown.warm).toBeWithin(1.5, 2);
    expect(camera.light).toBeGreaterThan(shown.light + 0.2);
    const [dim, same] = read(150, 140, 130);
    expect(same).toEqual(dim);
  });

  test("burnt out, and nearly black for a plain thing, say so", () => {
    expect(flat(255, 250, 240).doubts).toEqual(["burnt out"]);
    expect(flat(250, 250, 250).doubts).toEqual([]);
    // Here one level of the darkest channel is a quarter of a stop and more.
    expect(2.4 * Math.log2(11 / 10)).toBeGreaterThan(0.25);
    expect(flat(20, 14, 9).doubts).toEqual(["nearly black, so mostly noise"]);
    // A brand's red has next to no blue, and that's its colour.
    expect(flat(228, 0, 43).doubts).toEqual(["nearly black, so mostly noise"]);
    expect(
      middle(
        picture(() => [228, 0, 43]),
        false,
      ).doubts,
    ).toEqual([]);
  });

  test("two colours in the square say so, and a camera's noise and a fold's shade don't", () => {
    const edge = picture((x) => (x < 320 ? [180, 160, 130] : [130, 160, 180]));
    expect(middle(edge).doubts).toEqual(["more than one colour in the square"]);
    // An edge that takes under a quarter of it leaves the middle where it was.
    const sliver = picture((x) => (x < 325 ? [160, 160, 160] : [120, 160, 200]));
    expect(middle(sliver).doubts).toEqual([]);
    const noisy = picture((x, y) => [0, 1, 2].map((k) => 150 + noise(x, y, k, 8)) as Rgb);
    expect(middle(noisy).doubts).toEqual([]);
    expect(castAt(middle(noisy), "white")).toEqual({});
    const fold = picture((x) => [0, 0, 0].map(() => 200 - Math.round((x - 312) * 3)) as Rgb);
    expect(middle(fold).doubts).toEqual([]);
    const shadow = picture((x) => (x < 320 ? [200, 200, 200] : [110, 110, 110]));
    // Its luma is rough, and nothing's wrong with its cast.
    expect(middle(shadow)).toMatchObject({ uneven: true, doubts: [] });
    expect(middle(fold).uneven || middle(edge).uneven).toBe(false);
  });

  test("a vivid thing with noise is one colour, and a logo's edge is two", () => {
    const red = picture((x, y) => [
      200 + noise(x, y, 0, 6),
      Math.max(0, 8 + noise(x, y, 1, 6)),
      Math.max(0, 40 + noise(x, y, 2, 6)),
    ]);
    expect(middle(red, false).doubts).toEqual([]);
    const logo = picture((x) => (x < 320 ? [200, 8, 40] : [240, 240, 240]));
    expect(middle(logo, false).doubts).toEqual(["more than one colour in the square"]);
  });

  test("the square is a fortieth of the width, held inside the picture", () => {
    const p = picture(() => [0, 0, 0]);
    expect(squareAt(p, { x: 0.5, y: 0.5 })).toEqual({ x: 312, y: 172, w: 16, h: 16 });
    expect(squareAt(p, { x: 0, y: 1 })).toEqual({ x: 0, y: 344, w: 16, h: 16 });
  });
});

test("the light isn't read off what's near white, unless that's all there is, and then behind its curve", () => {
  // A banner a camera flattened, and a grey wall that still has all of its 0.8 stops of orange.
  const room = (banner: number, white = [0.975, 0.972, 0.965]) => {
    const rgb = Float32Array.from({ length: 100 * 40 * 3 }, (_, i) => {
      const [x, k] = [Math.floor(i / 3) % 100, i % 3];
      const at = x < banner ? white[k] : 0.55 * 2 ** (((1 - k) * 0.4) / 2.4);
      return (at as number) + noise(x, i, k, 3) / 255;
    });
    const px = pixels({ rgb, width: 100, height: 40, shots: [0] });
    return { px, read: readFilm(px.rgb, px, pickFaces(px.rgb, px)), base: GRADE_DEFAULTS };
  };
  const half = room(60);
  expect(lightOfCamera(half).warm).toBeWithin(0.7, 0.95);
  // `color_grade` says the same number. Left to itself it goes by the white banner, and takes out next to nothing.
  const auto = filmGrade(half.px, GRADE_DEFAULTS, "crisp");
  expect(auto.before.light).toEqual(lightOfCamera(half));
  expect(Math.abs(auto.took.warm)).toBeLessThan(0.05);
  // Told the camera was off, it takes out what it read.
  const { before, took } = filmGrade(half.px, GRADE_DEFAULTS, "crisp", 1, "white");
  expect(before.light.warm).toBeWithin(0.7, 0.95);
  expect(took.warm).toBeCloseTo(before.light.warm, 5);
  // A white room shows under half of its cast, 0.17 stops, and it's all there once it's out of the curve.
  const white = [0.95, 0.93, 0.905] as const;
  const shown = 2.4 * Math.log2(white[0] / white[2]);
  expect(shown).toBeLessThan(0.2);
  expect(lightOfCamera(room(95, [...white])).warm).toBeWithin(1.8 * shown, 3 * shown);
  expect(lightOfCamera(room(100, [1, 1, 1])).sure).toBe(0);
  expect(lightOfCamera(room(95, [1, 1, 1])).sure).toBeLessThan(0.5);
});

test("a shot's stops are of its camera's picture, through its log and not its own exposure", () => {
  /** A room of greys whose light is `light` times itself, as `curve` records it. */
  const shot = (base: Partial<Grade>, light = 1, curve = (v: number) => v ** (1 / 2.4)) => {
    const greys = [0.02, 0.06, 0.12, 0.2, 0.35];
    const rgb = Float32Array.from({ length: 100 * 40 * 3 }, (_, i) =>
      curve(light * (greys[Math.floor(i / 3) % 5] as number)),
    );
    const px = pixels({ rgb, width: 100, height: 40, shots: [0] });
    const read = readFilm(px.rgb, px, { i: [], faces: [] });
    return { px, read, base: { ...GRADE_DEFAULTS, ...base } };
  };
  const plain = stopsOfCamera(shot({}));
  expect(plain).toBeWithin(-1.6, -0.6);
  expect(stopsOfCamera(shot({ exposure: 2 }))).toBe(plain);
  expect(stopsOfCamera(shot({}, 0.5)) - plain).toBeCloseTo(-1, 2);
  // S-Log3's own curve, in video range: through its `input`, a stop less light is a stop.
  const slog = (v: number) => (420 + 261.5 * Math.log10((v + 0.01) / 0.19) - 64) / 876;
  const [log, less] = [1, 0.5].map((v) => stopsOfCamera(shot({ input: "slog3" }, v, slog)));
  expect((less as number) - (log as number)).toBeCloseTo(-1, 2);
});

describe("what things say together", () => {
  test("neutral things are grouped by what they read alike, the most first, and a group gives its middle", () => {
    const at = (name: string, warm: number, green = 0) => ({ name, warm, green });
    const names = (all: ReturnType<typeof at>[]) => alike(all).map((g) => g.map((t) => t.name));
    // A workshop 0.8 stops too orange, where a shirt and a chair have a blue of their own.
    const [shirt, chair] = [at("shirt", 0.45, -0.1), at("chair", 0.46)];
    const rest = [at("wall", 0.85), at("floor", 0.83), at("leg", 0.87, -0.03), at("back", 0.75)];
    expect(names([shirt, ...rest, chair])).toEqual([
      ["wall", "floor", "leg", "back"],
      ["shirt", "chair"],
    ]);
    expect(middleOf(rest)).toEqual({ orange: 0.84 });
    // Nothing in between belongs to both, and green tells two lights apart as warmth does.
    expect(names([at("a", 0), at("b", 0.25), at("c", 0.5)])).toEqual([["a", "b"], ["c"]]);
    expect(names([at("a", 0), at("b", 0, 0.2)])).toEqual([["a"], ["b"]]);
    expect(alike([])).toEqual([]);
  });

  test("one thing in two clips is said in warmth, green and light", () => {
    expect(against(flat(150, 150, 150), flat(150, 150, 150))).toBe("the same");
    expect(against(flat(150, 150, 150), flat(100, 110, 120))).toMatch(
      /^0\.63 bluer, 1\.\d\d darker$/,
    );
  });

  test("how a colour is off is in light, colourfulness and hue", () => {
    expect(differs(rgbOf("#e4002b"), rgbOf("#e4002b"))).toBe("");
    expect(differs(rgbOf("#b30022"), rgbOf("#e4002b"))).toMatch(/^0\.8 stops darker/);
    expect(differs(rgbOf("#e45a00"), rgbOf("#e4002b"))).toMatch(/hue \d+° toward orange$/);
    expect(differs(rgbOf("#808080"), rgbOf("#e4002b"))).toMatch(/100% less colourful$/);
  });
});

describe("what a file says of itself", () => {
  test("an iPhone's time is where it was filmed; any other video's is UTC", () => {
    expect(
      tagWords({
        "com.apple.quicktime.make": "Apple",
        "com.apple.quicktime.model": "iPhone 15 Pro",
        "com.apple.quicktime.creationdate": "2026-11-02T17:41:09+0600",
        creation_time: "2026-11-02T11:41:09.000000Z",
      }),
    ).toBe("Apple iPhone 15 Pro, filmed 2026-11-02 17:41 +06:00");
    expect(tagWords({ creation_time: "2026-11-02T11:41:09.000000Z" })).toBe(
      "file made 2026-11-02 11:41 UTC",
    );
    expect(tagWords({ Make: "Canon", Model: "Canon EOS R5" })).toBe("Canon EOS R5");
    expect(tagWords({ DateTimeOriginal: "2026:05:01 09:30:00" })).toBe(
      "taken 2026-05-01 09:30, its camera's clock",
    );
  });

  test("a clock that was never set, and a web video's date, say nothing", () => {
    for (const day of ["1904-01-01", "1970-01-01", "2000-01-01"])
      expect(tagWords({ creation_time: `${day}T00:00:00.000000Z` })).toBe("");
    expect(tagWords({ date: "20240101", location: "+23.7+90.4/" })).toBe("");
  });
});

test("a strip is as few sheets as hold it at 24 each, shared out evenly", () => {
  expect([1, 24, 25, 60].map(sheetsOf)).toEqual([[1], [24], [12, 13], [20, 20, 20]]);
});

test("a sheet of the strip is 1568 pixels a side at most, and each shot's picture is in its own place", () => {
  for (const size of [
    [1280, 720],
    [1280, 544],
    [720, 1280],
    [1280, 1280],
  ] as [number, number][])
    for (let n = 1; n <= 24; n++) {
      const { w, h, places } = placesOf(Array.from({ length: n }, () => size));
      expect(Math.max(w, h)).toBeLessThanOrEqual(1568);
      const last = places.at(-1) as (typeof places)[number];
      expect([last.x + last.w, last.y + last.h]).toSatisfy(([x = 0, y = 0]) => x < w && y < h);
      // Six across of a small screen's width is as small as they get.
      expect(Math.max(last.w, last.h)).toBeGreaterThan(200);
    }
});

test("the newest reads are kept, and asking for one makes it new", () => {
  const map = new Map([
    ["a", 1],
    ["b", 2],
  ]);
  keep(map, "a", 1, 2);
  keep(map, "c", 3, 2);
  expect([...map.keys()]).toEqual(["a", "c"]);
});

const clip = join(import.meta.dir, "..", "..", "..", "bench", "fixtures", "clip.mp4");

describe("with a home of its own", () => {
  const home = mkdtempSync(join(tmpdir(), "mb-colour-read-"));
  const saved = process.env.MOCKINGBIRD_HOME;
  beforeAll(() => {
    process.env.MOCKINGBIRD_HOME = home;
  });
  afterAll(() => {
    if (saved === undefined) delete process.env.MOCKINGBIRD_HOME;
    else process.env.MOCKINGBIRD_HOME = saved;
    rmSync(home, { recursive: true, force: true });
  });

  test("the first words said come from the word cache, by the project's own choice", async () => {
    const model = "ggml-test.bin";
    mkdirSync(join(home, "models"), { recursive: true });
    writeFileSync(join(home, "models", model), "");
    const file = heardFile(clip, join(home, "models", model), "en", -40);
    mkdirSync(dirname(file), { recursive: true });
    const words = "one two three four five six seven eight nine ten eleven twelve thirteen"
      .split(" ")
      .map((word, i) => ({ word, start: i * 0.2, end: i * 0.2 + 0.1 }));
    writeFileSync(file, JSON.stringify({ covered: [{ from: 0, to: 3 }], words, gaps: [] }));
    const project = (transcription?: object) =>
      ({
        ...{ version: 1, clips: [], texts: [], inserts: [], audio: [], transcription },
        words: [{ path: clip, at: 0.4, word: "tree" }],
      }) as unknown as Project;
    const said = wordsHeard(project({ model, language: "en", silence: -40 }), home);
    expect(await said(clip, { from: 0, to: 3 })).toBe(
      "one two tree four five six seven eight nine ten eleven twelve…",
    );
    expect(await said(clip, { from: 1.55, to: 3 })).toBe("nine ten eleven twelve thirteen");
    // Bangla takes three bytes a letter, and is cut between two words.
    const bangla = "আমরা আজকে সকালে নদীর ধারে হাঁটতে গিয়েছিলাম তারপর সবাই মিলে চা খেয়েছি";
    const long = bangla
      .split(" ")
      .map((word, i) => ({ word, start: 4 + i / 10, end: 4.05 + i / 10 }));
    writeFileSync(file, JSON.stringify({ covered: [{ from: 0, to: 6 }], words: long, gaps: [] }));
    const some = (await said(clip, { from: 4, to: 6 })) as string;
    expect(Buffer.byteLength(some)).toBeLessThanOrEqual(153);
    expect(some).toMatch(/^আমরা আজকে.*…$/);
    expect(bangla.split(" ")).toContain(some.slice(0, -1).split(" ").at(-1) as string);
    writeFileSync(file, JSON.stringify({ covered: [{ from: 0, to: 3 }], words, gaps: [] }));
    // Nothing past where it's been heard to, and nothing by another choice.
    expect(await said(clip, { from: 4, to: 5 })).toBeUndefined();
    expect(await wordsHeard(project(), home)(clip, { from: 0, to: 3 })).toBeUndefined();
  });

  test("each refusal says what to do", async () => {
    const project = join(home, "p.json");
    const c1 = { id: "c1", path: clip, from: 0, to: 1 };
    writeFileSync(
      project,
      JSON.stringify({ version: 1, clips: [c1], texts: [], inserts: [], audio: [] }),
    );
    const thing = { name: "wall", clip: "c1", x: 0.5, y: 0.5 };
    const read = (a: object) => colourReadTools[0]?.run({ project, ...a }) as Promise<string>;
    const refused: [object, string][] = [
      [{ project: undefined }, "needs a `project`"],
      [{ project: join(home, "none.json") }, "No project at"],
      [{ things: [thing], clips: ["c1"] }, "can't be given with `clips`"],
      [{ things: [thing], camera: false }, "can't be given with `camera`"],
      [{ clips: ["c1", "c9"] }, "No clip c9 in the project; it has c1."],
      [{ clips: [] }, "clips is a list of ids"],
      [{ camera: "yes" }, "camera is true or false"],
      [{ things: [] }, "a list of 1 to 16"],
      [{ things: Array(17).fill(thing) }, "a list of 1 to 16"],
      [{ things: [{ ...thing, name: "x".repeat(41) }] }, "things[0].name is 1 to 40 characters"],
      [{ things: [thing, { ...thing, x: 1.2 }] }, "things[1].x"],
      [{ things: [{ ...thing, clip: undefined }] }, "things[0] needs `clip`"],
      [{ things: [{ ...thing, is: "red" }] }, "things[0].is must be white, grey or a colour like"],
      [{ things: [{ ...thing, clip: "c9" }] }, "No clip c9 in the project; it has c1."],
    ];
    for (const [a, why] of refused) expect(read(a)).rejects.toThrow(why);
    await Promise.allSettled(refused.map(([a]) => read(a)));
  });

  test("the tool's words are within their limits", () => {
    const [tool] = colourReadTools;
    expect(tool?.description.length).toBeLessThanOrEqual(900);
    const words = JSON.stringify(tool?.inputSchema).matchAll(/"description":"((?:[^"\\]|\\.)*)"/g);
    for (const [, said = ""] of words) expect(said.length).toBeLessThanOrEqual(240);
  });
});
