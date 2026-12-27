import { afterEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { type Script, scripted } from "@mockingbird/agents";
import { load, type Project } from "@mockingbird/timeline";
import type { Timeline } from "@mockingbird/wire";
import { cleanup, FIRST, NOT_PLAIN, setup } from "./workspace-setup.ts";

afterEach(cleanup);

const BOX = { x: 0.1, y: 0.1, w: 0.3, h: 0.3 };
const PATH = [
  { at: 0, x: 0.1, y: 0.1 },
  { at: 1, x: 0.4, y: 0.2 },
];
const CAPTIONS = { perCue: 2, upper: true, style: "subtitle" };
/** `FIRST`, with a picture in a box (b2), one whose box follows something (b3), a low text (t2) and captions. */
const PICK = [
  ...FIRST,
  { op: "add", type: "insert", path: "../../assets/logo.png", from: 0, to: 1, box: BOX },
  {
    op: "add",
    type: "insert",
    path: "../../assets/tag.png",
    from: 0,
    to: 1,
    box: { ...BOX, path: PATH },
  },
  { op: "add", type: "text", text: "Low", from: 2, to: 3, y: 0.9 },
  { op: "set", captions: CAPTIONS },
];

const UNREAD =
  "That change couldn't be read, so nothing was changed. Reload the page and try again.";
const OUTSIDE = "That would put it outside the picture, so nothing was changed.";
const TOO_SMALL = "That would make it too small to see, so nothing was changed.";
const FOLLOWS = "That one follows something in the picture, so it can't be moved by hand.";

test("a timeline says where each thing sits in the picture", async () => {
  const { video } = await setup({ first: PICK });
  const [t] = (await video()).timelines;
  // A text without a place of its own is where texts go unless told.
  expect(t?.texts.map((x) => [x.id, x.y])).toEqual([
    ["t1", 0.7],
    ["t2", 0.9],
  ]);
  expect(t?.inserts.map((x) => [x.id, x.box, x.follows])).toEqual([
    ["b1", undefined, undefined],
    ["b2", BOX, undefined],
    // The box alone: the points it follows stay on the server.
    ["b3", BOX, true],
  ]);
  expect([t?.captions, t?.captionsY]).toEqual([true, 0.7]);
  expect(t?.clips.some((c) => "y" in c || "box" in c)).toBe(false);
});

type Step = [op: object, said: RegExp, check: (p: Project) => void];
/**
 * Each change is a version, so each costs a few runs of git, which a Windows runner starts
 * slowly. The changes are in a few short tests, so none runs near its timeout (#484).
 */
const CHANGES: Record<string, { steps: Step[]; after: (t: Timeline | undefined) => void }> = {
  texts: {
    steps: [
      [
        { op: "set", id: "t1", y: 0.25 },
        /^Text "A title" at 0:00\.5 moved up \d+% of the picture$/,
        (p) =>
          expect(p.texts[0]).toMatchObject({ text: "A title", clip: "c1", from: 0.5, y: 0.25 }),
      ],
      [
        { op: "set", id: "t2", y: 1 },
        /^Text "Low" at 0:02\.0 moved down \d+% of the picture$/,
        (p) => expect(p.texts[1]?.y).toBe(1),
      ],
      [
        { op: "set", id: "t2", y: 0 },
        /^Text "Low" at 0:02\.0 moved up \d+% of the picture$/,
        (p) => expect(p.texts[1]?.y).toBe(0),
      ],
      [
        { op: "set", id: "t1", text: "New words", y: 0.5 },
        /^Text "New words" at 0:00\.5 moved down \d+% of the picture\nText "A title" at 0:00\.5 now reads "New words"$/,
        (p) => expect(p.texts[0]).toMatchObject({ text: "New words", y: 0.5 }),
      ],
    ],
    after: (t) => expect(t?.texts.map((x) => x.y)).toEqual([0.5, 0]),
  },
  "pictures moved and sized": {
    steps: [
      [
        { op: "set", id: "b1", box: { x: 0.5, y: 0.5, w: 0.4, h: 0.4 } },
        /^Picture pic\.png at 0:04\.\d made smaller( and moved [a-z ]+)?$/,
        (p) => expect(p.inserts[0]?.box).toEqual({ x: 0.5, y: 0.5, w: 0.4, h: 0.4 }),
      ],
      [
        { op: "set", id: "b2", box: { ...BOX, x: 0.6 } },
        /^Picture logo\.png at 0:00\.0 moved [a-z ]+$/,
        (p) => expect(p.inserts[1]).toMatchObject({ from: 0, to: 1, box: { ...BOX, x: 0.6 } }),
      ],
      [
        { op: "set", id: "b2", box: { x: 0.6, y: 0.1, w: 0.4, h: 0.4 } },
        /^Picture logo\.png at 0:00\.0 made bigger( and moved [a-z ]+)?$/,
        (p) => expect(p.inserts[1]?.box).toEqual({ x: 0.6, y: 0.1, w: 0.4, h: 0.4 }),
      ],
    ],
    after: (t) =>
      expect(t?.inserts.map((x) => [x.box, x.follows])).toEqual([
        [{ x: 0.5, y: 0.5, w: 0.4, h: 0.4 }, undefined],
        [{ x: 0.6, y: 0.1, w: 0.4, h: 0.4 }, undefined],
        [BOX, true],
      ]),
  },
  "pictures at the picture's edges, and one that follows something": {
    steps: [
      [
        // The whole picture, and a side a hair past it, as the project file allows.
        { op: "set", id: "b2", box: { x: 0, y: 0, w: 1, h: 1 } },
        /^Picture logo\.png at 0:00\.0 made bigger( and moved [a-z ]+)?$/,
        (p) => expect(p.inserts[1]?.box).toEqual({ x: 0, y: 0, w: 1, h: 1 }),
      ],
      [
        { op: "set", id: "b2", box: { x: 0.5, y: 0, w: 0.5005, h: 1 } },
        /^Picture logo\.png at 0:00\.0 made smaller( and moved [a-z ]+)?$/,
        (p) => expect(p.inserts[1]?.box?.w).toBe(0.5005),
      ],
      [
        // One that follows something keeps what it follows when its times change.
        { op: "set", id: "b3", from: 0.25 },
        /^Picture tag\.png at 0:00\.3 now starts 0\.25s later$/,
        (p) => expect(p.inserts[2]).toMatchObject({ from: 0.25, box: { ...BOX, path: PATH } }),
      ],
    ],
    after: (t) =>
      expect(t?.inserts.map((x) => [x.box, x.follows])).toEqual([
        [undefined, undefined],
        [{ x: 0.5, y: 0, w: 0.5005, h: 1 }, undefined],
        [BOX, true],
      ]),
  },
  captions: {
    steps: [
      [
        { op: "captions", y: 0.5 },
        /^Captions moved up \d+% of the picture$/,
        (p) => expect(p.captions).toEqual({ ...CAPTIONS, y: 0.5 }),
      ],
      [
        { op: "captions", y: 0.85 },
        /^Captions moved down \d+% of the picture$/,
        (p) => expect(p.captions).toEqual({ ...CAPTIONS, y: 0.85 }),
      ],
    ],
    after: (t) => expect(t?.captionsY).toBe(0.85),
  },
};

for (const [name, { steps, after }] of Object.entries(CHANGES)) {
  test(`each change in the picture changes the project file, as one version, and shows on the timeline: ${name}`, async () => {
    const { hand, file, video, engine } = await setup({ first: PICK });
    let versions = (await video()).versions.length;
    for (const [n, [op, said, check]] of steps.entries()) {
      const res = await hand([op]);
      expect([op, res.status, res.json]).toEqual([op, 200, {}]);
      check(load(file).project);
      const v = await video();
      expect(v.versions.length).toBe(++versions);
      const text = v.versions[0]?.changes.map((c) => c.text).join("\n") ?? "";
      expect([op, text]).toEqual([op, expect.stringMatching(said)]);
      expect(engine.asked.length).toBe(n + 1);
    }
    after((await video()).timelines[0]);
  });
}

test("several changes in the picture at once are one version, and the last place given for the captions is theirs", async () => {
  const { hand, file, video } = await setup({ first: PICK });
  const versions = (await video()).versions.length;
  const all = await hand([
    { op: "set", id: "t1", y: 0.1 },
    { op: "set", id: "b1", box: BOX },
    { op: "captions", y: 0.2 },
    { op: "captions", y: 0.3 },
  ]);
  expect(all.status).toBe(200);
  const v = await video();
  expect(v.versions.length).toBe(versions + 1);
  expect(v.versions[0]?.changes.map((c) => c.text)).toEqual([
    'Text "A title" at 0:00.5 moved up 60% of the picture',
    expect.stringMatching(/^Picture pic\.png at 0:04\.\d made smaller( and moved [a-z ]+)?$/),
    "Captions moved up 40% of the picture",
  ]);
  expect(load(file).project.captions).toEqual({ ...CAPTIONS, y: 0.3 });
});

test("a change in the picture that doesn't fit it, or isn't one, changes nothing", async () => {
  const { hand, call, thread, file, video, engine } = await setup({ first: PICK });
  const before = readFileSync(file, "utf8");
  const versions = (await video()).versions.length;
  const box = (over: object) => ({ op: "set", id: "b2", box: { ...BOX, ...over } });
  const refused: [op: unknown, error: string][] = [
    // Not a number, or not a box of exactly four of them.
    [{ op: "set", id: "t1", y: "0.5" }, UNREAD],
    [{ op: "set", id: "t1", y: null }, UNREAD],
    [{ op: "set", id: "t1", y: [0.5] }, UNREAD],
    [{ op: "set", id: "t1", y: { y: 0.5 } }, UNREAD],
    [{ op: "set", id: "b2", box: null }, UNREAD],
    [{ op: "set", id: "b2", box: "0,0,1,1" }, UNREAD],
    [{ op: "set", id: "b2", box: [0, 0, 1, 1] }, UNREAD],
    [{ op: "set", id: "b2", box: {} }, UNREAD],
    [{ op: "set", id: "b2", box: { x: 0.1, y: 0.1, w: 0.3 } }, UNREAD],
    [box({ x: "0.1" }), UNREAD],
    [box({ h: null }), UNREAD],
    [box({ w: true }), UNREAD],
    [box({ z: 1 }), UNREAD],
    [box({ path: PATH }), UNREAD],
    [box({ path: undefined, blend: "screen" }), UNREAD],
    // A field of another kind of thing.
    [{ op: "set", id: "b2", y: 0.5 }, UNREAD],
    [{ op: "set", id: "t1", box: BOX }, UNREAD],
    [{ op: "set", id: "a1", y: 0.5 }, UNREAD],
    [{ op: "set", id: "a1", box: BOX }, UNREAD],
    [{ op: "set", id: "c1", y: 0.5 }, UNREAD],
    [{ op: "set", id: "c1", box: BOX }, UNREAD],
    [{ op: "set", y: 0.5 }, UNREAD],
    [{ op: "trim", id: "c1", from: 1, y: 0.5 }, UNREAD],
    // The captions' place and nothing else of them.
    [{ op: "captions" }, UNREAD],
    [{ op: "captions", y: "0.5" }, UNREAD],
    [{ op: "captions", y: 0.5, perCue: 8 }, UNREAD],
    [{ op: "captions", y: 0.5, style: "creator" }, UNREAD],
    [{ op: "captions", y: 0.5, id: "t1" }, UNREAD],
    [{ op: "captions", captions: { y: 0.5 } }, UNREAD],
    [{ op: "set", captions: { ...CAPTIONS, y: 0.5 } }, UNREAD],
    [{ op: "set", captions: null }, UNREAD],
    // Numbers that aren't in the picture.
    [{ op: "set", id: "t1", y: -0.01 }, OUTSIDE],
    [{ op: "set", id: "t1", y: 1.01 }, OUTSIDE],
    [{ op: "captions", y: -0.5 }, OUTSIDE],
    [{ op: "captions", y: 2 }, OUTSIDE],
    [box({ x: -0.1 }), OUTSIDE],
    [box({ y: -0.1 }), OUTSIDE],
    [box({ x: 1.5 }), OUTSIDE],
    [box({ x: 0.8 }), OUTSIDE],
    [box({ y: 0.71 }), OUTSIDE],
    [box({ x: 0, w: 1.0005 }), OUTSIDE],
    [box({ y: 0, h: 3 }), OUTSIDE],
    [box({ w: 0.009 }), TOO_SMALL],
    [box({ h: 0 }), TOO_SMALL],
    [box({ w: -0.3 }), TOO_SMALL],
    // A box that follows something has more to it than its four sides.
    [{ op: "set", id: "b3", box: BOX }, FOLLOWS],
    [{ op: "set", id: "b3", from: 0.5, box: { ...BOX, x: 0.5 } }, FOLLOWS],
    [
      { op: "set", id: "b9", box: BOX },
      "That part of the timeline isn't there any more. Reload the page.",
    ],
  ];
  for (const [op, error] of refused) {
    const res = await hand([op]);
    expect([op, res.status, res.json.error]).toEqual([op, 400, error]);
    expect(res.json.error).not.toMatch(NOT_PLAIN);
    // A good one beside it changes nothing either.
    expect((await hand([{ op: "captions", y: 0.5 }, op])).status).toBe(400);
  }
  // Numbers JSON can carry that aren't finite, and a field named to reach an object's own.
  for (const op of [
    '{"op":"set","id":"t1","y":1e999}',
    '{"op":"captions","y":-1e999}',
    '{"op":"set","id":"b2","box":{"x":0.1,"y":0.1,"w":1e999,"h":0.3}}',
    '{"op":"set","id":"b2","box":{"x":0.1,"y":0.1,"w":0.3,"h":0.3,"__proto__":{"path":[]}}}',
    '{"op":"set","id":"b2","box":{"x":0.1,"y":0.1,"w":0.3,"__proto__":{"h":0.3}}}',
    '{"op":"captions","y":0.5,"__proto__":{"perCue":8}}',
  ]) {
    const res = await call(`/api/threads/${thread}/edit`, `{"video":"Film","ops":[${op}]}`);
    expect([op, res.status, res.json.error]).toEqual([op, 400, UNREAD]);
  }
  expect(readFileSync(file, "utf8")).toBe(before);
  expect((await video()).versions.length).toBe(versions);
  expect(engine.asked.length).toBe(0);
});

test("a video without captions has none to move", async () => {
  const { hand, file, video, engine } = await setup();
  const before = readFileSync(file, "utf8");
  const [t] = (await video()).timelines;
  expect([t?.captions, "captionsY" in (t ?? {})]).toEqual([false, false]);
  const res = await hand([{ op: "captions", y: 0.5 }]);
  expect([res.status, res.json.error]).toEqual([400, "This video has no captions to move."]);
  expect(res.json.error).not.toMatch(NOT_PLAIN);
  expect(readFileSync(file, "utf8")).toBe(before);
  expect(engine.asked.length).toBe(0);
});

test("captions a page draws are said to have words, and no line to move (#1322)", async () => {
  const { video } = await setup({ first: [...FIRST, { op: "set", captions: { draw: false } }] });
  const [t] = (await video()).timelines;
  expect([t?.captions, t?.captionsByPage, "captionsY" in (t ?? {})]).toEqual([false, true, false]);
});

test("a change in the picture waits for the agent", async () => {
  const long: Script = () =>
    Array.from({ length: 50 }, (_, i) => ({ type: "text" as const, id: "t", delta: `${i} ` }));
  const { call, thread, hand, file, engine } = await setup({
    first: PICK,
    agents: [scripted(long, { delay: 10 })],
  });
  const before = readFileSync(file, "utf8");
  await call(`/api/threads/${thread}/send`, { text: "go" });
  for (const op of [
    { op: "set", id: "t1", y: 0.25 },
    { op: "set", id: "b2", box: { ...BOX, x: 0.5 } },
    { op: "captions", y: 0.5 },
  ]) {
    const res = await hand([op]);
    expect([op, res.status, res.json.error]).toEqual([
      op,
      409,
      "Wait for the agent to finish before changing the video by hand.",
    ]);
  }
  expect(readFileSync(file, "utf8")).toBe(before);
  expect(engine.asked.length).toBe(0);
  await call(`/api/threads/${thread}/stop`, {});
});
