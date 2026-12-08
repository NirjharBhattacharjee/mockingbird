import { expect, test } from "bun:test";
import type { Timeline } from "@mockingbird/wire";
import { fake } from "../src/dev/fake.ts";
import {
  BAND,
  CAPTIONS,
  dragged,
  fit,
  type Mark,
  place,
  SMALLEST,
  showing,
  videoOf,
} from "../src/lib/pick.ts";

const bar = (id: string, start: number, length: number) => ({ id, start, length, label: id });

/** A 30 s video: a title early on, a lower third later, three overlays and captions. */
const tl: Timeline = {
  name: "Film",
  length: 30,
  clips: [bar("c1", 0, 30)],
  texts: [
    { ...bar("title", 1, 4), y: 0.25 },
    { ...bar("third", 10, 5), y: 0.8 },
  ],
  inserts: [
    { ...bar("map", 2, 6), box: { x: 0.5, y: 0.1, w: 0.4, h: 0.3 } },
    { ...bar("tag", 10, 5), box: { x: 0.1, y: 0.3, w: 0.3, h: 0.15 }, follows: true },
    bar("broll", 20, 5),
  ],
  sound: [bar("s1", 0, 30)],
  captions: true,
  captionsY: 0.87,
};

const mark = (id: string, time: number): Mark => {
  const found = showing(tl, time).find((m) => m.id === id);
  if (!found) throw new Error(`${id} isn't showing at ${time}`);
  return found;
};

test("the picture inside the player: bars at the sides, or above and below", () => {
  // A wide picture in a tall player has bars above and below.
  expect(fit({ w: 400, h: 600 }, { w: 1920, h: 1080 })).toEqual({ x: 0, y: 187.5, w: 400, h: 225 });
  // A tall picture in a wide player has bars at the sides.
  expect(fit({ w: 800, h: 450 }, { w: 1080, h: 1920 })).toEqual({
    x: 273.4375,
    y: 0,
    w: 253.125,
    h: 450,
  });
  // The same shape fills it.
  expect(fit({ w: 640, h: 360 }, { w: 320, h: 180 })).toEqual({ x: 0, y: 0, w: 640, h: 360 });
  // Nothing until the file has said how big its picture is, or the player has a size.
  expect(fit({ w: 640, h: 360 }, { w: 0, h: 0 })).toBeUndefined();
  expect(fit({ w: 0, h: 0 }, { w: 320, h: 180 })).toBeUndefined();
});

test("a render is of the video whose folder it's in", () => {
  const short = { ...tl, name: "Short" };
  expect(videoOf("videos/Film/project-draft-1.mp4", [short, tl])).toBe(tl);
  expect(videoOf("videos/Short/project.mp4", [short, tl])).toBe(short);
  // A file's own name isn't a folder, and a render elsewhere is of no video in particular.
  expect(videoOf("videos/Other/Film", [short, tl])).toBeUndefined();
  expect(videoOf("preview.webm", [short, tl])).toBeUndefined();
});

test("what's in the picture at a time", () => {
  const at = (time: number) => showing(tl, time).map((m) => `${m.kind} ${m.id}`);
  expect(at(0)).toEqual([`captions ${CAPTIONS}`]);
  // The biggest lowest, so a short text over an overlay or the captions can still be taken.
  expect(at(3)).toEqual(["overlay map", `captions ${CAPTIONS}`, "text title"]);
  // It shows from its start and is gone at its end.
  expect(at(1)).toContain("text title");
  expect(at(5)).not.toContain("text title");
  expect(at(12)).toEqual([`captions ${CAPTIONS}`, "overlay tag", "text third"]);
  // An overlay with no part of the picture of its own fills it, so there's nothing to mark.
  expect(at(22)).toEqual([`captions ${CAPTIONS}`]);
  expect(showing({ ...tl, captions: false }, 22)).toEqual([]);
  expect(showing({ ...tl, captionsY: undefined }, 22)).toEqual([]);

  // A text is a band in the middle, about as wide as its words, with its middle where the text's is.
  expect(mark("title", 3).area).toEqual({ x: 0.4, y: 0.25 - BAND / 2, w: 0.2, h: BAND });
  const long = {
    ...tl,
    texts: [{ ...bar("t", 0, 9), y: 0.5, text: "A walk along the beach at dawn" }],
  };
  const [inWide] = showing(long, 3).filter((m) => m.kind === "text");
  const [inTall] = showing(long, 3, 9 / 16).filter((m) => m.kind === "text");
  expect(inWide?.area.w).toBeCloseTo(0.566, 2);
  expect(inWide?.area.x).toBeCloseTo((1 - 0.566) / 2, 2);
  // In a tall picture the letters are bigger against its width, so the same words take all of it.
  expect(inTall?.area).toEqual({ x: 0, y: 0.45, w: 1, h: BAND });
  // An overlay is exactly its part of the picture.
  expect(mark("map", 3)).toEqual({
    kind: "overlay",
    id: "map",
    label: "map",
    area: { x: 0.5, y: 0.1, w: 0.4, h: 0.3 },
  });
  expect(mark("tag", 12).follows).toBe(true);
  // A band whose middle is at the very edge is still drawn inside the picture.
  const edge = showing({ ...tl, captionsY: 1 }, 0)[0];
  expect(edge?.area.y).toBeCloseTo(1 - BAND);
});

test("a text and the captions go up and down only, and stay in the picture", () => {
  const title = mark("title", 3);
  // Dragged 0.2 down and some way across: only the height changes.
  const to = dragged(title, "move", 0.3, 0.2004);
  expect(to).toEqual({ x: 0.4, y: 0.4, w: 0.2, h: BAND });
  expect(place(title, to)).toEqual([{ op: "set", id: "title", y: 0.45 }]);
  // Rounded to three places.
  expect(place(title, dragged(title, "move", 0, 0.12345))).toEqual([
    { op: "set", id: "title", y: 0.373 },
  ]);
  // Past the top or the bottom, it stops with all of it inside.
  expect(place(title, dragged(title, "move", 0, -3))).toEqual([
    { op: "set", id: "title", y: 0.05 },
  ]);
  expect(place(title, dragged(title, "move", 0, 3))).toEqual([{ op: "set", id: "title", y: 0.95 }]);
  // The corner is an overlay's; on a text it moves it all the same.
  expect(dragged(title, "size", 0, 0.1).h).toBe(BAND);

  const captions = mark(CAPTIONS, 0);
  expect(place(captions, dragged(captions, "move", 0.5, -0.37))).toEqual([
    { op: "captions", y: 0.5 },
  ]);
  expect(place(captions, dragged(captions, "move", 0, 1))).toEqual([{ op: "captions", y: 0.95 }]);
});

test("an overlay moves and resizes inside the picture", () => {
  const map = mark("map", 3);
  expect(place(map, dragged(map, "move", -0.2, 0.25))).toEqual([
    { op: "set", id: "map", box: { x: 0.3, y: 0.35, w: 0.4, h: 0.3 } },
  ]);
  // Pushed past the right and the top: it stops at the edges, the same size.
  expect(place(map, dragged(map, "move", 2, -2))).toEqual([
    { op: "set", id: "map", box: { x: 0.6, y: 0, w: 0.4, h: 0.3 } },
  ]);
  expect(place(map, dragged(map, "move", -2, 2))).toEqual([
    { op: "set", id: "map", box: { x: 0, y: 0.7, w: 0.4, h: 0.3 } },
  ]);
  // Its corner dragged in: smaller, from the same top left.
  expect(place(map, dragged(map, "size", -0.1234, 0.05))).toEqual([
    { op: "set", id: "map", box: { x: 0.5, y: 0.1, w: 0.277, h: 0.35 } },
  ]);
  // Dragged shut, it keeps the smallest size. Dragged out, it stops at the picture's edges.
  expect(dragged(map, "size", -5, -5)).toEqual({ x: 0.5, y: 0.1, w: SMALLEST, h: SMALLEST });
  const most = dragged(map, "size", 5, 5);
  expect(most).toEqual({ x: 0.5, y: 0.1, w: 0.5, h: 0.9 });
  expect(most.x + most.w).toBeLessThanOrEqual(1);
  expect(most.y + most.h).toBeLessThanOrEqual(1);
});

test("no change for no movement, or for one that follows something", () => {
  for (const m of showing(tl, 3)) {
    expect(place(m, m.area)).toEqual([]);
    expect(place(m, dragged(m, "move", 0, 0))).toEqual([]);
    expect(place(m, dragged(m, "move", Number.NaN, 0.2))).toEqual([]);
  }
  // Less than a thousandth is no movement either.
  const map = mark("map", 3);
  expect(place(map, dragged(map, "move", 0.0004, -0.0004))).toEqual([]);
  // Already at the top: pushed further up, it has nowhere to go.
  const top = { ...mark("title", 3), area: { x: 0, y: 0, w: 1, h: BAND } };
  expect(place(top, dragged(top, "move", 0, -0.5))).toEqual([]);

  const tag = mark("tag", 12);
  expect(dragged(tag, "move", 0.2, 0.2)).toEqual(tag.area);
  expect(dragged(tag, "size", 0.2, 0.2)).toEqual(tag.area);
  expect(place(tag, { x: 0.5, y: 0.5, w: 0.3, h: 0.15 })).toEqual([]);
});

test("the fake moves a text, an overlay and the captions, and refuses what the server would", async () => {
  const t = fake({ delay: 1 });
  const edit = (ops: Parameters<typeof t.edit>[1]["ops"]) =>
    t.edit("t2", { video: "Interview", ops });
  const now = async () => {
    const v = await t.video("t2");
    const first = v.timelines[0];
    if (!first) throw new Error("no timeline");
    return { first, versions: v.versions };
  };
  const before = await now();
  // Its sample has one of each thing the picture marks.
  expect(before.first.captionsY).toBe(0.87);
  expect(before.first.texts.every((x) => x.y !== undefined)).toBe(true);
  expect(before.first.inserts.map((i) => [!!i.box, !!i.follows])).toEqual([
    [true, false],
    [true, true],
    [false, false],
  ]);

  const box = { x: 0.1, y: 0.2, w: 0.3, h: 0.4 };
  await edit([{ op: "set", id: "x1", y: 0.6 }]);
  await edit([{ op: "set", id: "i1", box }]);
  await edit([{ op: "captions", y: 0.5 }]);
  const after = await now();
  expect(after.first.texts[0]?.y).toBe(0.6);
  expect(after.first.inserts[0]?.box).toEqual(box);
  expect(after.first.captionsY).toBe(0.5);
  expect(after.versions).toHaveLength(before.versions.length + 3);
  expect(after.versions[0]?.changes).toEqual([{ text: "Moved the captions." }]);

  await expect(edit([{ op: "set", id: "x1", y: 1.2 }])).rejects.toThrow("outside the picture");
  await expect(edit([{ op: "captions", y: -0.1 }])).rejects.toThrow("outside the picture");
  await expect(edit([{ op: "set", id: "i1", box: { ...box, x: 0.8 } }])).rejects.toThrow(
    "outside the picture",
  );
  await expect(edit([{ op: "set", id: "i1", box: { ...box, w: 0.001 } }])).rejects.toThrow(
    "too small to see",
  );
  await expect(edit([{ op: "set", id: "i3", box }])).rejects.toThrow("follows something");
  await expect(
    t.edit("t4", { video: "Episode 12", ops: [{ op: "captions", y: 0.5 }] }),
  ).rejects.toThrow("no captions to move");
  expect(await now()).toEqual(after);
});
