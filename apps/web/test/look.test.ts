import { expect, test } from "bun:test";
import { changes, type Picture } from "../look/compare.ts";
import { rejected } from "../look/review.ts";
import { shots } from "../look/shoot.ts";

const plain = (width = 200, height = 100): Picture => ({
  width,
  height,
  rgb: new Uint8Array(width * height * 3).fill(100),
});
const dot = (p: Picture, x: number, y: number, level: number) => {
  p.rgb[(y * p.width + x) * 3] = level;
  return p;
};

test("one pixel a level off is a change, and two far apart are two", () => {
  expect(changes(plain(), plain())).toEqual([]);
  expect(changes(plain(), dot(plain(), 40, 5, 101))).toEqual([{ x: 32, y: 0, w: 32, h: 32 }]);
  const two = dot(dot(plain(), 0, 0, 0), 199, 99, 0);
  expect(changes(plain(), two)).toEqual([
    { x: 0, y: 0, w: 32, h: 32 },
    { x: 192, y: 96, w: 8, h: 4 },
  ]);
  // Squares that touch by a corner are one.
  expect(changes(plain(), dot(dot(plain(), 0, 0, 0), 33, 33, 0))).toEqual([
    { x: 0, y: 0, w: 64, h: 64 },
  ]);
});

test("a video's own small differences don't count, a real one there does", () => {
  const video = [{ x: 32, y: 0, w: 32, h: 32 }];
  expect(changes(plain(), dot(plain(), 40, 5, 106), video)).toEqual([]);
  expect(changes(plain(), dot(plain(), 40, 5, 140), video)).toHaveLength(1);
  expect(changes(plain(), dot(plain(), 70, 5, 106), video)).toHaveLength(1);
});

test("a screen of another size is a change all over", () => {
  expect(changes(plain(), plain(200, 120))).toEqual([{ x: 0, y: 0, w: 200, h: 120 }]);
});

test("each picture has a name of its own", () => {
  const ids = shots().map((s) => s.id);
  expect(new Set(ids).size).toBe(ids.length);
  expect(ids).toContain("colour-390-dark");
});

test("what's posted names the rejected screens only, each note on one line", () => {
  const screen = { fresh: false, width: 1, height: 1, boxes: [] };
  const said = rejected(
    [
      { ...screen, id: "a", name: "Colour, phone, dark" },
      { ...screen, id: "b", name: "Video" },
    ],
    [
      { id: "a", ok: false, note: "Too dark.\n# Not a heading " },
      { id: "b", ok: true, note: "" },
    ],
    "0123456789",
  );
  expect(said).toBe(
    "**Look: changes wanted** on 0123456\n\n- **Colour, phone, dark:** Too dark. # Not a heading",
  );
});
