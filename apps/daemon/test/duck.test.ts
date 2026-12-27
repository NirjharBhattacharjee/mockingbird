import { expect, test } from "bun:test";
import { DUCK, duckFilter, duckNote } from "../src/render/duck.ts";
import { atLevel, mixGraph } from "../src/render/mix.ts";

test("ducking keeps auto-editor's settings unless render is given its own (#345)", () => {
  expect(duckFilter()).toBe("sidechaincompress=threshold=0.04:ratio=8:attack=100:release=500");
  expect(duckFilter({ threshold: 0.1, ratio: 4, attack: 20, release: 300 })).toBe(
    "sidechaincompress=threshold=0.1:ratio=4:attack=20:release=300",
  );
  expect(duckNote(DUCK)).toBe(
    "; ducked under the speech at threshold 0.04, ratio 8, attack 100 ms, release 500 ms",
  );
  expect(duckNote(undefined)).toBe("");
});

test("with a project's loudness off, only the duck hears the speech raised (#977)", () => {
  const music = { at: 0, volume: 0.2, loop: true, duck: true };
  const as = (target?: number | "off") => {
    const { sounds, gain } = atLevel([music], 12, target);
    return mixGraph(sounds, { speech: true, length: 4, first: 1, gain }).join(";");
  };
  expect(as("off")).not.toContain("[speech]volume=");
  expect(as("off")).toContain(`${duckFilter()}:level_sc=3.9811[m0]`);
  // At any target the mix is as it always was: only the whole is brought to it after.
  expect(as(-23)).toBe(as());
  expect(as()).toContain("[speech]volume=12.00dB");
  expect(as()).not.toContain("level_sc");
});
