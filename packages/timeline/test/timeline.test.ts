import { describe, expect, test } from "bun:test";
import { apply, check, compile, outline } from "../src/index.ts";
import { base, native } from "./talk.ts";

describe("compile and outline", () => {
  test("times everything in the finished video", () => {
    const c = compile(base(), "/proj");
    expect(c.clips.map((x) => x.path)).toEqual([
      native("/proj/talk.mp4"),
      native("/abs/take2.mov"),
    ]);
    expect(c.texts).toEqual([
      { text: "Title", from: 0, to: 2, y: 0.2 },
      { text: "Later", from: 4, to: 5 },
    ]);
    expect(c.inserts).toEqual([{ path: native("/proj/broll.jpg"), from: 7, to: 9 }]);
    expect(c.sounds).toEqual([
      { path: native("/proj/music.m4a"), at: 0, volume: 0.15, loop: true, duck: true },
    ]);
  });

  test("outline lists each clip in the finished video with what's on it", () => {
    expect(outline(base(), "/proj/edit.json")).toBe(
      [
        "/proj/edit.json: 1080x1920, 0:10.00",
        "c1  0:00.00-0:06.00  talk.mp4 10-16",
        '    t1  0:00.00-0:02.00  text "Title" y 0.2',
        '    t2  0:04.00-0:05.00  text "Later"',
        "c2  0:06.00-0:10.00  take2.mov 3-7  zoom 1.2",
        "    b1  0:07.00-0:09.00  insert broll.jpg",
        "a1  0:00.00  audio music.m4a volume 0.15 loop duck",
      ].join("\n"),
    );
  });
});

describe("overlays (#163)", () => {
  test("an overlay is an insert whose picture is a page, and stays on its clip through split and remove", () => {
    const { project: p } = apply(base(), [
      { op: "add", type: "overlay", page: "cards/lower.html", clip: "c2", from: 1, to: 3 },
      { op: "split", id: "c2", at: 4 },
      { op: "remove", id: "c1" },
    ]);
    expect(p.inserts.find((i) => i.path === "cards/lower.html")?.clip).toBe("c3");
    expect(outline(p, "/proj/edit.json")).toContain("overlay lower.html");
    expect(compile(p, "/proj").inserts).toContainEqual({
      path: native("/proj/cards/lower.html"),
      from: 1,
      to: 3,
    });
    expect(() =>
      apply(base(), [{ op: "add", type: "overlay", page: "x.png", from: 0, to: 1 }]),
    ).toThrow("needs page");
  });
});

describe("generated music (#170)", () => {
  test("a sound takes a generator in place of a path, timed and resolved like a file", () => {
    const { project: p } = apply(base(), [
      {
        op: "add",
        type: "audio",
        generator: {
          generator: "beds/lofi.js",
          tempo: 80,
          energy: [
            [0, 0.2],
            [6, 0.8],
          ],
        },
        clip: "c2",
        at: 1,
        volume: 0.12,
        duck: true,
      },
    ]);
    const c = compile(p, "/proj");
    expect(c.length).toBe(10);
    expect(c.sounds.at(-1)).toEqual({
      generator: {
        generator: native("/proj/beds/lofi.js"),
        tempo: 80,
        energy: [
          [0, 0.2],
          [6, 0.8],
        ],
      },
      at: 7,
      volume: 0.12,
      loop: false,
      duck: true,
    });
    expect(outline(p, "/proj/edit.json")).toContain("a2  0:07.00  music lofi.js volume 0.12 duck");
  });

  test("a sound needs a path or a generator, and a generator's arguments are checked", () => {
    const sound = (s: object) =>
      check({ version: 1, clips: [], texts: [], inserts: [], audio: [{ id: "a1", at: 0, ...s }] });
    expect(() => sound({})).toThrow("needs a path or a generator");
    expect(() => sound({ path: "m.wav", generator: { generator: "g.js" } })).toThrow("not both");
    expect(() => sound({ generator: { generator: "g.wav" } })).toThrow("must be a .js module");
    expect(() => sound({ generator: { generator: "g.js", tempo: 500 } })).toThrow("tempo");
    expect(() =>
      sound({
        generator: {
          generator: "g.js",
          energy: [
            [2, 0.5],
            [1, 0.5],
          ],
        },
      }),
    ).toThrow("time order");
    expect(() => sound({ generator: { generator: "g.js", mood: "sad" } })).toThrow("mood");
  });
});

test("transcription is a model's file name and a language code (#235)", () => {
  const base = { version: 1, clips: [], texts: [], inserts: [], audio: [] };
  expect(
    check({ ...base, transcription: { model: "ggml-base.en.bin", language: "en" } }).transcription,
  ).toEqual({
    model: "ggml-base.en.bin",
    language: "en",
  });
  expect(() => check({ ...base, transcription: { model: "../data.db" } })).toThrow(
    "transcription.model",
  );
  expect(() => check({ ...base, transcription: { language: "english" } })).toThrow(
    "transcription.language",
  );
});

test("a generated sound can say how long its bed is (#266)", () => {
  const p = check({
    version: 1,
    clips: [],
    texts: [],
    inserts: [],
    audio: [{ id: "m", at: 0, generator: { generator: "/g/lofi.js", length: 74.4 } }],
  });
  expect(p.audio[0]?.generator?.length).toBe(74.4);
  expect(() =>
    check({
      version: 1,
      clips: [],
      texts: [],
      inserts: [],
      audio: [{ id: "m", at: 0, generator: { generator: "/g/lofi.js", length: 0 } }],
    }),
  ).toThrow("length must be a number from 1 to 7200");
});

test("level is true or { target }, and the outline says so (#265)", () => {
  const base = { version: 1, clips: [], texts: [], inserts: [], audio: [] };
  expect(check({ ...base, level: true }).level).toEqual({ target: -16 });
  expect(check({ ...base, level: { target: -18 } }).level).toEqual({ target: -18 });
  expect(check({ ...base, level: false }).level).toBeUndefined();
  expect(() => check({ ...base, level: { target: -2 } })).toThrow("level.target");
  expect(outline(check({ ...base, level: true }), "p.json")).toContain(
    "sources levelled to -16 LUFS",
  );
});

test("loudness is a target or off, ducking render's settings, and the outline says both (#977)", () => {
  const base = { version: 1, clips: [], texts: [], inserts: [], audio: [] };
  const p = check({ ...base, loudness: -23, ducking: { threshold: 0.1, ratio: 4 } });
  expect(p).toMatchObject({ loudness: -23, ducking: { threshold: 0.1, ratio: 4 } });
  expect(outline(p, "p.json")).toContain("loudness -23 LUFS, ducking threshold 0.1 ratio 4");
  for (const off of ["off", false])
    expect(outline(check({ ...base, loudness: off }), "p.json")).toContain("loudness off");
  for (const loudness of [-31, -5, "loud", true, null])
    expect(() => check({ ...base, loudness })).toThrow(
      'loudness must be from -30 to -6 LUFS, or "off"',
    );
  expect(() => check({ ...base, ducking: { ratio: 50 } })).toThrow(
    "ducking.ratio must be from 1 to 20; got 50",
  );
  expect(() => check({ ...base, ducking: { knee: 1 } })).toThrow("ducking has no knee");
  // A project without them has neither.
  expect(Object.keys(check(base))).not.toContain("loudness");
  const { project } = apply(p, [{ op: "set", loudness: null, ducking: null }]);
  expect([project.loudness, project.ducking]).toEqual([undefined, undefined]);
});

test("the outline shows the cue breaks a project's captions set (#741)", () => {
  const base = { version: 1, clips: [], texts: [], inserts: [], audio: [] };
  const line = (captions: object) => outline(check({ ...base, captions }), "p.json");
  expect(line({ perCue: 2 })).toContain("captions on (2 a cue)");
  expect(line({ maxSeconds: 2, pauseSeconds: 0.2 })).toContain(
    "captions on (at most 2 s a cue, new cue after a 0.2 s pause)",
  );
  expect(line({ lit: true })).toContain("captions on");
});
