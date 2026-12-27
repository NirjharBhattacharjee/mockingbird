import { expect, test } from "bun:test";
import type { Timeline } from "@mockingbird/wire";
import { fake } from "../src/dev/fake.ts";
import {
  BAND,
  CAPTIONS,
  dragged,
  fit,
  inside,
  type Mark,
  place,
  SMALLEST,
  showing,
  stillThere,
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

test("what's in the picture at a time", () => {
  const at = (time: number) => showing(tl, time).map((m) => `${m.kind} ${m.id}`);
  expect(at(0)).toEqual([`captions ${CAPTIONS}`]);
  // The biggest lowest, so a short text over an overlay or the captions can still be taken.
  expect(at(3)).toEqual(["overlay map", `captions ${CAPTIONS}`, "text title"]);
  // It shows from its start and is gone at its end.
  expect(at(1)).toContain("text title");
  expect(at(5)).not.toContain("text title");
  // An overlay that follows something isn't where its box says, so it isn't marked.
  expect(at(12)).toEqual([`captions ${CAPTIONS}`, "text third"]);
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
  // In a tall picture the letters are bigger against its width, so the same words wrap into lines
  // nine tenths of it wide.
  expect(inTall?.area.w).toBeCloseTo(0.96);
  expect(inTall?.area.x).toBeCloseTo(0.02);
  // An overlay is exactly its part of the picture.
  expect(mark("map", 3)).toEqual({
    kind: "overlay",
    id: "map",
    label: "map",
    area: { x: 0.5, y: 0.1, w: 0.4, h: 0.3 },
  });
  // A band whose middle is at the very edge keeps its middle, and is drawn inside the picture.
  const [edge] = showing({ ...tl, captionsY: 1 }, 0);
  if (!edge) throw new Error("no captions");
  expect(edge.area.y).toBeCloseTo(1 - BAND / 2);
  expect(inside(edge.area).y).toBeCloseTo(1 - BAND);
  // One press of the up arrow from there is one step, not a jump to where it was drawn.
  expect(place(edge, dragged(edge, "move", 0, -0.01))).toEqual([{ op: "captions", y: 0.99 }]);
});

test("a text goes anywhere in the picture, and stays in it (#462)", () => {
  const title = mark("title", 3);
  // Dragged 0.2 down and 0.3 across: one set of both.
  const to = dragged(title, "move", 0.3, 0.2004);
  expect(to).toEqual({ x: 0.7, y: 0.4, w: 0.2, h: BAND });
  expect(place(title, to)).toEqual([{ op: "set", id: "title", x: 0.8, y: 0.45 }]);
  // From the middle to the top left: both near 0.1.
  const corner = place(title, dragged(title, "move", -0.4, -0.15));
  expect(corner).toEqual([{ op: "set", id: "title", x: 0.1, y: 0.1 }]);
  // Rounded to three places, and only what moved is sent.
  expect(place(title, dragged(title, "move", 0, 0.12345))).toEqual([
    { op: "set", id: "title", y: 0.373 },
  ]);
  expect(place(title, dragged(title, "move", 0.01, 0))).toEqual([
    { op: "set", id: "title", x: 0.51 },
  ]);
  // Past an edge, it stops inside the picture: its middle at the top or bottom, its words across.
  expect(place(title, dragged(title, "move", -3, -3))).toEqual([
    { op: "set", id: "title", x: 0.1, y: 0 },
  ]);
  expect(place(title, dragged(title, "move", 3, 3))).toEqual([
    { op: "set", id: "title", x: 0.9, y: 1 },
  ]);
  // The corner is an overlay's; on a text it moves it all the same.
  expect(dragged(title, "size", 0, 0.1).h).toBe(BAND);

  const captions = mark(CAPTIONS, 0);
  // The captions go up and down only.
  expect(place(captions, dragged(captions, "move", 0.5, -0.37))).toEqual([
    { op: "captions", y: 0.5 },
  ]);
  expect(place(captions, dragged(captions, "move", 0, 1))).toEqual([{ op: "captions", y: 1 }]);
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

test("no change for no movement, and a move that isn't a resize", () => {
  for (const m of showing(tl, 3)) {
    expect(place(m, m.area)).toEqual([]);
    expect(place(m, dragged(m, "move", 0, 0))).toEqual([]);
    expect(place(m, dragged(m, "move", Number.NaN, 0.2))).toEqual([]);
  }
  // Less than a thousandth is no movement either.
  const map = mark("map", 3);
  expect(place(map, dragged(map, "move", 0.0004, -0.0004))).toEqual([]);
  // Already at the top: pushed further up, it has nowhere to go.
  const top = { ...mark("title", 3), area: { x: 0, y: -BAND / 2, w: 1, h: BAND } };
  expect(place(top, dragged(top, "move", 0, -0.5))).toEqual([]);

  // A box with more places than a drag keeps: moved, its size is the same to the last one.
  const fine = { ...map, area: { x: 0.1, y: 0.1, w: 0.3333, h: 0.1875 } };
  expect(place(fine, dragged(fine, "move", 0.2, 0))).toEqual([
    { op: "set", id: "map", box: { x: 0.3, y: 0.1, w: 0.3333, h: 0.1875 } },
  ]);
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

test("a selection is still there while its bar is, and not once the bar is gone (#416)", () => {
  expect(stillThere(tl, "clip", "c1")).toBe(true);
  expect(stillThere(tl, "text", "third")).toBe(true);
  expect(stillThere(tl, "overlay", "broll")).toBe(true);
  expect(stillThere(tl, "sound", "s1")).toBe(true);
  expect(stillThere(tl, CAPTIONS, CAPTIONS)).toBe(true);
  // An id on another row isn't it.
  expect(stillThere(tl, "clip", "title")).toBe(false);
  expect(stillThere({ ...tl, clips: [] }, "clip", "c1")).toBe(false);
  expect(stillThere({ ...tl, captions: false }, CAPTIONS, CAPTIONS)).toBe(false);
  expect(stillThere({ ...tl, captionsY: undefined }, CAPTIONS, CAPTIONS)).toBe(false);
});

test("captions a page draws can be selected for their words, and have nothing to drag (#1322)", () => {
  const paged = { ...tl, captions: false, captionsY: undefined, captionsByPage: true as const };
  expect(stillThere(paged, CAPTIONS, CAPTIONS)).toBe(true);
  expect(showing(paged, 22)).toEqual([]);
});

test("a placed, enlarged text is picked on its letters, not in the empty middle (#455)", () => {
  const placed = (more: object, shape = 16 / 9) => {
    const text = { ...bar("t", 0, 9), text: "Hi!", y: 0.5, ...more };
    const [found] = showing({ ...tl, texts: [text], inserts: [], captions: false }, 1, shape);
    if (!found) throw new Error("the text isn't showing");
    return found.area;
  };
  const has = (a: { x: number; y: number; w: number; h: number }, x: number, y: number) =>
    x >= a.x && x <= a.x + a.w && y >= a.y && y <= a.y + a.h;

  // Near the left, three times the size: the render keeps its block inside the picture.
  const big = placed({ x: 0.1, size: 3 });
  expect(has(big, 0.02, 0.5)).toBe(true);
  expect(has(big, 0.12, 0.43)).toBe(true); // near the top of letters 0.15 of the picture tall
  expect(has(big, 0.5, 0.5)).toBe(false);
  expect(big.x).toBe(0);
  // At the right it stops at that edge, as far in as its own width.
  const right = placed({ x: 1, size: 3 });
  expect(right.x + right.w).toBeCloseTo(1);
  // With room both sides, its middle is at its x.
  const mid = placed({ x: 0.3 });
  expect(mid.x + mid.w / 2).toBeCloseTo(0.3);
  // Too long for a line, it wraps where the render does, and is taller for it.
  const long = placed({ text: "A walk along the beach at dawn", size: 2 });
  expect(long.w).toBeCloseTo(0.66);
  expect(long.h).toBeCloseTo(2.8 * 0.1); // two lines of 1.2 and the outline
  // Whole words to a line: ten letters of it hold "A walk", "along the", "beach at" and "dawn".
  const tall = placed({ text: "A walk along the beach at dawn", size: 2 }, 9 / 16);
  expect(tall.h).toBeCloseTo(5.2 * 0.15 * (9 / 16));
  // A line break is a line.
  expect(placed({ text: "One\nTwo", size: 2 }).h).toBeCloseTo(2.8 * 0.1);
});

// A browser throws on far fewer spread arguments than Bun does, so a million to fail here too.
test("a text of a million lines still has a place to pick, and doesn't stop the page", () => {
  const text = { ...bar("t", 0, 9), text: Array(1_000_000).fill("x").join("\n"), y: 0.5 };
  const [found] = showing({ ...tl, texts: [text], inserts: [], captions: false }, 1);
  expect(found?.area.w).toBeGreaterThan(0);
  expect(found?.area.h).toBe(1); // held to the picture
});
