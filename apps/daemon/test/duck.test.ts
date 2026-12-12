import { expect, test } from "bun:test";
import { DUCK, duckFilter, duckNote } from "../src/render/duck.ts";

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
