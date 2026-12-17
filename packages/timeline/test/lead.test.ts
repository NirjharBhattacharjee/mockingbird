import { expect, test } from "bun:test";
import { check } from "../src/index.ts";

const two = (lead: number) =>
  check({
    version: 1,
    clips: [
      { id: "c1", path: "a", from: 0, to: 2 },
      { id: "c2", path: "a", from: 5, to: 7, lead },
    ],
  });

test("a lead too long says the range, whose sound runs out and the unit (#361)", () => {
  expect(() => two(2.5)).toThrow(
    "clips[1].lead is 2.5 s, but here it has to be more than -2 and less than 2: c1's sound would run out. " +
      "lead is in seconds of the finished video, after speed; make it smaller or c1 longer",
  );
  expect(() => two(-2.5)).toThrow(
    "more than -2 and less than 2: c2's sound would run out. " +
      "lead is in seconds of the finished video, after speed; make it larger or c2 longer",
  );
});

// c2 is 4 s long at `speed` and c1 is 4 s, so only c2's source start limits its J cut.
const at = (from: number, lead: number, speed = 1, next?: number) =>
  check({
    version: 1,
    clips: [
      { id: "c1", path: "a", from: 10, to: 14 },
      { id: "c2", path: "a", from, to: from + 4 * speed, speed, lead },
      ...(next === undefined ? [] : [{ id: "c3", path: "a", from: 20, to: 24, lead: next }]),
    ],
  });

test("a J cut can't start a clip's sound before 0 s of its source (#657)", () => {
  expect(() => at(0, 1)).toThrow(
    "clips[1].lead is 1 s, but c2's sound can start at most 0 s early: its source starts at 0 s. " +
      "Make lead smaller or start c2 later",
  );
  expect(() => at(0.5, 1)).toThrow("c2's sound can start at most 0.5 s early");
  // At 2x a finished second is two of source: from 1 allows half a second.
  expect(() => at(1, 0.6, 2)).toThrow("c2's sound can start at most 0.5 s early");
  expect(at(1, 0.5, 2).clips[1]?.lead).toBe(0.5);
  expect(at(1, 1).clips[1]?.lead).toBe(1);
});

test("only a clip's own lead is held to its source start, not the next clip's (#657)", () => {
  const three = (lead: number) =>
    check({
      version: 1,
      clips: [
        { id: "c1", path: "a", from: 10, to: 14 },
        // From 0 with an L cut: its sound starts on its picture, so it's fine.
        { id: "c2", path: "a", from: 0, to: 4, lead: -1 },
        { id: "c3", path: "a", from: 0.5, to: 4.5, lead },
      ],
    });
  expect(three(0.5).clips[1]?.lead).toBe(-1);
  // c3's J cut moves c3's sound start, so c3's source start is the limit.
  expect(() => three(1)).toThrow(
    "clips[2].lead is 1 s, but c3's sound can start at most 0.5 s early",
  );
});
