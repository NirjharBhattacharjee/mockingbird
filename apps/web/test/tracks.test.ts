import { expect, test } from "bun:test";
import type { Bar } from "@mockingbird/wire";
import { NO_SPLIT, splitAt } from "../src/lib/keys.ts";
import { lanes, mostZoom, shareOf, zoomAt } from "../src/lib/tracks.ts";

/** The timeline's tracks: which lane a sound goes in, the zoom slider, and where Split cuts. */

const bar = (id: string, start: number, length: number): Bar => ({ id, start, length, label: id });
const named = (bars: Bar[]) => lanes(bars).map((l) => l.map((b) => b.id).join(""));

test("sounds share a lane until two are heard at once", () => {
  expect(named([])).toEqual([""]);
  expect(named([bar("a", 0, 5), bar("b", 5, 5), bar("c", 20, 1)])).toEqual(["abc"]);
  // One that ends as the next starts, but for a rounding.
  expect(named([bar("a", 0, 5.0004), bar("b", 5, 5)])).toEqual(["ab"]);
  expect(named([bar("a", 0, 30), bar("b", 5, 5), bar("c", 12, 5)])).toEqual(["a", "bc"]);
  // In the order they're heard, whatever order they're kept in.
  expect(named([bar("b", 5, 5), bar("a", 0, 30)])).toEqual(["a", "b"]);
});

test("a fourth sound at once shares the last of three lanes, and none is left out", () => {
  const five = ["a", "b", "c", "d", "e"].map((id, i) => bar(id, i, 30));
  expect(named(five)).toEqual(["a", "b", "cde"]);
  expect(named([...five, bar("f", 31, 1)])).toEqual(["af", "b", "cde"]);
});

test("the zoom slider goes by powers, from all of the video to 32 times", () => {
  expect([0, 0.4, 1].map((s) => zoomAt(s, 32))).toEqual([1, 4, 32]);
  for (const most of [32, 720])
    for (const zoom of [1, 2.5, 32]) expect(zoomAt(shareOf(zoom, most), most)).toBeCloseTo(zoom, 9);
});

test("a long video zooms in as close as a short one: to five seconds", () => {
  expect([1, 60, 160, 3600, 14_400].map(mostZoom)).toEqual([32, 32, 32, 720, 2880]);
});

test("Split cuts the clip playing, and nothing too near its ends", () => {
  const clips = [
    { ...bar("a", 0, 10), from: 5, to: 15 },
    { ...bar("b", 10, 10), from: 0, to: 20, speed: 2 },
  ];
  const tl = {
    ...{ name: "v", length: 20, clips, texts: [], inserts: [], sound: [] },
    captions: false,
  };
  expect(splitAt(tl, 4)).toEqual([{ op: "split", id: "a", at: 9 }]);
  expect(splitAt(tl, 12)).toEqual([{ op: "split", id: "b", at: 4 }]);
  for (const near of [0, 0.1, 9.9, 10, 20]) expect(splitAt(tl, near)).toEqual([]);
  expect(splitAt({ ...tl, clips: [] }, 4)).toEqual([]);
  expect(NO_SPLIT).toContain("inside a clip");
});
