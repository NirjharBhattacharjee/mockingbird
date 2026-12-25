import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { excerpt } from "../src/excerpt.ts";
import { check } from "../src/index.ts";

/** A project cut down to one moment, for a picture of a layout change (#608). */

const p = check({
  version: 1,
  look: { file: "look.ts", skipped: true },
  clips: [
    { id: "c1", path: "../../footage/a.mp4", from: 0, to: 4 },
    {
      id: "c2",
      path: "b.mp4",
      from: 10,
      to: 14,
      zoom: 1.2,
      transition: { type: "fade", duration: 1 },
    },
  ],
  texts: [
    { id: "t1", text: "On two", clip: "c2", from: 0.5, to: 3, y: 0.2 },
    { id: "t2", text: "Over all", from: 2, to: 6 },
    { id: "t3", text: "Gone by then", from: 0, to: 1 },
  ],
  inserts: [{ id: "b1", path: "card.png", from: 4.5, to: 5 }],
  audio: [{ id: "a1", path: "music.m4a", at: 0, volume: 0.2 }],
});

test("keeps the clip on screen then, trimmed to the moment, and what's over it", () => {
  // c2 starts at 3 (4 s of c1, less its 1 s fade); 5 s in is 2 s into c2.
  const got = excerpt(p, 5, "/p/videos/Film") as NonNullable<ReturnType<typeof excerpt>>;
  const cut = got.project;
  expect(got.from).toBe(5);
  expect(cut.clips).toEqual([
    { id: "c2", path: resolve("/p/videos/Film/b.mp4"), from: 12, to: 12.2, zoom: 1.2 },
  ]);
  expect(cut.texts.map((t) => [t.id, t.from, t.to])).toEqual([
    // Tied to the clip, it keeps its end: the render stops at the clip's.
    ["t1", 0, 1],
    ["t2", 0, 0.2],
  ]);
  expect(cut.inserts).toEqual([]);
  expect(cut.audio).toEqual([]);
  expect(cut.look?.file).toBe(resolve("/p/videos/Film/look.ts"));
});

test("a moment in the first clip, and one past the end", () => {
  const cut = excerpt(p, 1, "/p/videos/Film")?.project;
  expect(cut?.clips[0]).toMatchObject({ path: resolve("/p/footage/a.mp4"), from: 1, to: 1.2 });
  expect(cut?.texts.map((t) => t.id)).toEqual([]);
  expect(excerpt(p, 60, "/p")).toBeUndefined();
});

test("the clip's last moment ends with it", () => {
  const got = excerpt(p, 6.95, "/p");
  expect(got?.project.clips[0]).toMatchObject({ from: 13.8, to: 14 });
  // It starts that much before the moment: the frame asked for is its last.
  expect(got?.from).toBeCloseTo(6.8);
});

test("a text tied to the clip before, running on into this one, stays (#635)", () => {
  const q = check({
    version: 1,
    clips: [
      { id: "c1", path: "a.mp4", from: 0, to: 4 },
      { id: "c2", path: "b.mp4", from: 10, to: 14 },
    ],
    texts: [
      { id: "t1", text: "Runs on", clip: "c1", from: 3, to: 5.5 },
      { id: "t2", text: "Ends first", clip: "c1", from: 1, to: 3 },
    ],
    inserts: [{ id: "b1", path: "card.png", clip: "c1", from: 3.5, to: 4.5 }],
    audio: [],
  });
  // 4.2 s in is 0.2 s into c2.
  const cut = excerpt(q, 4.2, "/p")?.project;
  expect(cut?.clips.map((c) => c.id)).toEqual(["c2"]);
  expect(cut?.texts).toEqual([{ id: "t1", text: "Runs on", from: 0, to: 0.2 }]);
  // It started 0.7 s before the moment: it plays on from there (#645).
  expect(cut?.inserts).toEqual([
    { id: "b1", path: resolve("/p/card.png"), from: 0, to: 0.2, trimmed: 0.7 },
  ]);
});

test("what's kept from the clip before stays under what's over it, in its list's order (#635)", () => {
  const q = check({
    version: 1,
    clips: [
      { id: "c1", path: "a.mp4", from: 0, to: 4 },
      { id: "c2", path: "b.mp4", from: 10, to: 14 },
    ],
    texts: [
      { id: "t1", text: "Under", clip: "c1", from: 3, to: 5 },
      { id: "t2", text: "Over", clip: "c2", from: 0, to: 1 },
    ],
    inserts: [
      { id: "b1", path: "under.png", clip: "c1", from: 3, to: 5 },
      { id: "b2", path: "over.png", clip: "c2", from: 0, to: 1 },
    ],
    audio: [],
  });
  const cut = excerpt(q, 4.2, "/p")?.project;
  expect(cut?.texts.map((t) => t.id)).toEqual(["t1", "t2"]);
  expect(cut?.inserts.map((t) => t.id)).toEqual(["b1", "b2"]);
});

test("one that only grazes the moment, nothing once rounded, is left out (#635)", () => {
  const q = check({
    version: 1,
    clips: [
      { id: "c1", path: "a.mp4", from: 0, to: 4 },
      { id: "c2", path: "b.mp4", from: 10, to: 14 },
    ],
    texts: [{ id: "t1", text: "Just gone", clip: "c1", from: 3, to: 4.2001 }],
    inserts: [],
    audio: [],
  });
  expect(excerpt(q, 4.2, "/p")?.project.texts).toEqual([]);
});

/** A 4 s clip, 10 s into its file, with `effects`; the moment is 1 s in. */
const effected = (effects: Record<string, unknown>[], more = {}) => {
  const q = check({
    version: 1,
    clips: [
      { id: "c1", path: "a.mp4", from: 0, to: 4 },
      { id: "c2", path: "b.mp4", from: 10, to: 14, effects, ...more },
    ],
    texts: [
      { id: "t1", text: "On two", clip: "c2", from: 0.5, to: 1.1 },
      { id: "t2", text: "Later on two", clip: "c2", from: 3, to: 4 },
      { id: "t3", text: "Over all", from: 5.1, to: 6 },
    ],
    inserts: [],
    audio: [],
  });
  const got = excerpt(q, 5, "/p");
  // Whatever the picture does, what's laid over it stays on the video's clock.
  expect(got?.from).toBe(5);
  expect(got?.project.texts.map((t) => [t.id, t.from, t.to])).toEqual([
    ["t1", 0, 0.1],
    ["t3", 0.1, 0.2],
  ]);
  return got?.project.clips[0];
};

test("a frozen clip shows its first frame, a reversed one the mirrored moment (#949)", () => {
  const [freeze, reverse] = [{ name: "freeze" }, { name: "reverse" }];
  expect(effected([freeze])).toMatchObject({ from: 10, to: 10.2 });
  expect(effected([reverse])).toMatchObject({ from: 12.8, to: 13 });
  expect(effected([reverse], { lead: 0.5 })).toMatchObject({ from: 12.8, to: 13 });
  // In the order they run: a reversed clip frozen holds its file's last frame.
  expect(effected([reverse, freeze])).toMatchObject({ from: 13.8, to: 14 });
  expect(effected([freeze, reverse])).toMatchObject({ from: 10, to: 10.2 });
});

test("a reversed clip's speed, moves and masks go with its picture (#949)", () => {
  const q = check({
    version: 1,
    clips: [
      { id: "c1", path: "a.mp4", from: 10, to: 18, speed: 2, effects: [{ name: "reverse" }] },
    ],
    texts: [],
    inserts: [],
    audio: [],
  });
  const c = excerpt(q, 1, "/p")?.project.clips[0];
  expect([c?.from, c?.to]).toEqual([15.6, 16]);

  // Framed before it's reversed, so its zoom at 2 s is on by the mirrored moment, 2.8 s in.
  const mask = { shape: "rect", x: 0, y: 0, w: 0.2, h: 1, end: { x: 0.8, y: 0, w: 0.2, h: 1 } };
  const blur = { name: "blur", mask };
  const got = effected([blur, { name: "reverse" }, blur], { moves: [{ at: 2, zoom: 1.5 }] });
  expect(got).toMatchObject({ from: 12.8, to: 13, zoom: 1.5 });
  // The blur before `reverse` is on the mirrored stretch, the one after on the moment's own.
  const x = got?.effects?.map((e) => (e as { mask?: { x: number } }).mask?.x);
  expect(x).toEqual([0.56, undefined, 0.2]);
});

test("a reversed clip whose zoom is still moving has the framing of the frame it shows (#949)", () => {
  // A steady zoom from 1 to 3 over the clip's 4 s, so 1.5 at 1 s in and 2.5 at 3 s.
  const zoom = { moves: [{ at: 4, zoom: 3, ease: "linear" }] };
  const [freeze, reverse] = [{ name: "freeze" }, { name: "reverse" }];
  const at = (effects: Record<string, unknown>[]) => {
    const c = effected(effects, zoom);
    expect(c?.moves).toBeUndefined(); // held: the still is one frame
    return c?.zoom;
  };
  // 1 s into the video is the frame that ends 3 s into the file.
  expect(at([reverse])).toBeCloseTo(2.5 - 0.5 / 30, 5);
  expect(at([freeze])).toBe(1);
  expect(at([reverse, freeze])).toBeCloseTo(3 - 0.5 / 30, 5);
  expect(at([freeze, reverse])).toBe(1);
  expect(at([reverse, reverse])).toBeCloseTo(1.5, 5);
});

test("a freeze or reverse in a mask plays the clip from its start (#1183)", () => {
  // Inside the mask is another moment than outside it, so no short stretch has both.
  const mask = { shape: "rect", x: 0, y: 0, w: 0.5, h: 1 };
  const clip = { id: "c1", path: "a.mp4", from: 10, to: 16 };
  const at = (effects: object[], more: object = {}) => {
    const q = check({
      ...{ version: 1, texts: [], inserts: [], audio: [] },
      clips: [{ ...clip, ...more, effects }],
    });
    const got = excerpt(q, 2, "/p");
    expect(got?.from).toBe(0);
    return got?.project.clips[0];
  };
  const [freeze, reverse] = [
    { name: "freeze", mask },
    { name: "reverse", mask },
  ];
  expect(at([freeze])).toMatchObject({ from: 10, to: 12.2 });
  // To the end of a zoom that's still going, which a trim would drop.
  const moves = [{ at: 4, zoom: 2 }];
  expect(at([freeze], { moves })?.moves).toEqual(moves);
  // And a frame more.
  expect(at([freeze], { moves })?.to).toBeCloseTo(14 + 1 / 30, 5);
  expect(at([reverse])).toMatchObject({ from: 10, to: 16 });
  expect(at([{ name: "reverse" }, freeze])).toMatchObject({ from: 10, to: 16 });
});

test("in a transition both clips play, from just before it starts (#1183)", () => {
  // c2 comes in at 3 s, over the last second of c1.
  const got = excerpt(p, 3.5, "/p");
  expect(got?.from).toBeCloseTo(3 - 1 / 30);
  const [a, b] = got?.project.clips ?? [];
  expect(a).toMatchObject({ id: "c1", to: 4 });
  expect(a?.from).toBeCloseTo(3 - 1 / 30);
  expect(b).toMatchObject({ id: "c2", from: 10, transition: { type: "fade" } });
  expect(b?.transition?.duration).toBeCloseTo(1);
  expect(b?.to).toBeCloseTo(11 + 1 / 30);
  // What's laid over them keeps its time in the video, whichever it's tied to.
  expect(got?.project.texts.map((t) => [t.id, t.from, t.to])).toEqual([
    ["t1", 0.5, 3],
    ["t2", 0, 1.067],
  ]);
  // Once it's over, the clip alone.
  expect(excerpt(p, 4.1, "/p")?.project.clips.map((c) => c.id)).toEqual(["c2"]);
});

test("a clip still coming in when the next one does brings the one before it (#1183)", () => {
  const over = { type: "fade", duration: 0.9 };
  const q = check({
    ...{ version: 1, fps: 30, texts: [], inserts: [], audio: [] },
    clips: [
      { id: "a", path: "a.mp4", from: 0, to: 2 },
      { id: "b", path: "b.mp4", from: 0, to: 1, transition: over },
      { id: "c", path: "c.mp4", from: 0, to: 2, transition: over },
    ],
  });
  const got = excerpt(q, 1.5, "/p");
  expect(got?.project.clips.map((c) => [c.id, !!c.transition])).toEqual([
    ["a", false],
    ["b", true],
    ["c", true],
  ]);
  // On a frame of the video.
  expect(((got?.from ?? 0) * 30) % 1).toBeCloseTo(0, 5);
});

test("it's cut on the render's frames, at the render's rate (#1183)", () => {
  // At 24 a second, b starts at 1.02 s, between two frames, and the render puts it on frame 25.
  const q = check({
    ...{ version: 1, texts: [], inserts: [], audio: [] },
    clips: [
      { id: "a", path: "a.mp4", from: 0, to: 1.02 },
      { id: "b", path: "b.mp4", from: 5, to: 7 },
    ],
  });
  const places = [
    { at: 0, frames: 25 },
    { at: 25, frames: 48 },
  ];
  const got = excerpt(q, 1.5, "/p", { fps: 24, places });
  expect(got?.project.fps).toBe(24);
  // Frame 36 of the video is b's twelfth, not what's 0.48 s into it.
  expect(got?.from).toBe(1.5);
  expect(got?.timed).toBeCloseTo(1.02 + 11 / 24);
  expect(got?.shows).toBeCloseTo(0.5 / 24);
  expect(got?.project.clips[0]?.from).toBeCloseTo(5 + 11 / 24);

  // In footage at 30, that's its frame 14 (the last that's nearest to it or before), 5 s in.
  const grids = new Map([["b", { rate: 30, start: 0 }]]);
  const on30 = excerpt(q, 1.5, "/p", { fps: 24, places, grids });
  expect(on30?.project.clips[0]?.from).toBeCloseTo(5 + 14 / 30, 2);
});
