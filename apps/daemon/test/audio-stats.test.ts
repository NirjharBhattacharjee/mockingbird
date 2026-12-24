import { expect, test } from "bun:test";
import { beatStart } from "../src/inspect/audio-stats.ts";

test("the tempo is read from the five minutes with the least speech (#938)", () => {
  expect(beatStart(200, [[0, 200]])).toBe(0);
  expect(beatStart(3600, [])).toBe(0);
  // Talk for twenty minutes, then music.
  expect(beatStart(3600, [[0, 1200]])).toBe(1200);
  // The only quiet stretch is the end, which no whole minute starts.
  expect(beatStart(630, [[0, 330]])).toBe(330);
});
