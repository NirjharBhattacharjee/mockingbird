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
