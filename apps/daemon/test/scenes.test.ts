import { expect, test } from "bun:test";
import { fineClock } from "../src/clock.ts";
import { parseScenes } from "../src/inspect/scenes.ts";

test("a fine clock shows hundredths of a second", () => {
  expect(fineClock(83_487)).toBe("01:23.48");
  expect(fineClock(3_725_050)).toBe("1:02:05.05");
});

test("scdet's log reads as cuts, timed from the seek", () => {
  const log = [
    "[Parsed_scdet_1 @ 0x9590] lavfi.scd.score: 29.301, lavfi.scd.time: 2",
    "frame=  180 fps=0.0 q=-0.0 size=N/A",
    "[Parsed_scdet_1 @ 0x9590] lavfi.scd.score: 20.581, lavfi.scd.time: 4.0333",
  ].join("\n");
  expect(parseScenes(log, 60)).toEqual([
    { at: 62, score: 29.301 },
    { at: 64.033, score: 20.581 },
  ]);
  expect(parseScenes("nothing here")).toEqual([]);
  expect(parseScenes("lavfi.scd.score: 0.000, lavfi.scd.time: 1")).toEqual([]);
});
