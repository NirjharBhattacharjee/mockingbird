import { expect, test } from "bun:test";
import { beatStart } from "../src/inspect/audio-stats.ts";

/** Stretches of sound at 10 samples a second, so an hour is small: seconds, and whether it's heard. */
const sound = (...stretches: [number, boolean][]) => ({
  sampleRate: 10,
  samples: new Int16Array(
    stretches.flatMap(([s, loud]) => new Array(s * 10).fill(loud ? 8000 : 0)),
  ),
});
/** Speech over the first `s` seconds, in samples. */
const talk = (s: number): [number, number][] => [[0, s * 10]];

test("the tempo is read from the five minutes with the most sound that isn't speech (#938)", () => {
  expect(beatStart(sound([200, true]), talk(200))).toBe(0);
  expect(beatStart(sound([3600, true]), [])).toBe(0);
  // Talk for twenty minutes, then music.
  expect(beatStart(sound([3600, true]), talk(1200))).toBe(1200);
  // The only stretch with none is the end, which no whole minute starts.
  expect(beatStart(sound([630, true]), talk(330))).toBe(330);
  // Silence has no speech and no beat either: before the music, and between it and the talk.
  expect(beatStart(sound([360, false], [600, true]), [])).toBe(360);
  expect(beatStart(sound([600, true], [400, false], [600, true]), talk(600))).toBe(1020);
});
