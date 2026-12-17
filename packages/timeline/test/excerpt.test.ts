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
  const cut = excerpt(p, 5, "/p/videos/Film") as NonNullable<ReturnType<typeof excerpt>>;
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
  const cut = excerpt(p, 1, "/p/videos/Film");
  expect(cut?.clips[0]).toMatchObject({ path: resolve("/p/footage/a.mp4"), from: 1, to: 1.2 });
  expect(cut?.texts.map((t) => t.id)).toEqual([]);
  expect(excerpt(p, 60, "/p")).toBeUndefined();
});

test("the clip's last moment ends with it", () => {
  const cut = excerpt(p, 6.95, "/p");
  expect(cut?.clips[0]).toMatchObject({ from: 13.8, to: 14 });
});
