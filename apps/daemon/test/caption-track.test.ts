import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { png, rgbaSize, rowsOf } from "../src/png.ts";
import { captionTracks, tracks } from "../src/render/caption-track.ts";

const cue = (start: number, end: number, image: string) => ({ start, end, image });

test("captions one after another are one track, by frames (#864)", () => {
  expect(tracks([cue(0, 1, "a"), cue(1, 1.5, "b"), cue(2, 3, "c")], 10)).toEqual([
    [
      [0, 10, "a"],
      [10, 15, "b"],
      [20, 30, "c"],
    ],
  ]);
  // One that covers no frame isn't shown, nor one from before the start.
  expect(tracks([cue(-1, 0, "a"), cue(1.01, 1.04, "b")], 10)).toEqual([]);
});

test("captions that overlap show together, the later one on top (#864)", () => {
  // b starts over a, then c over b once a has gone: b moves down a track, under c.
  expect(tracks([cue(0, 2, "a"), cue(1, 4, "b"), cue(3, 5, "c")], 1)).toEqual([
    [
      [0, 2, "a"],
      [2, 4, "b"],
      [4, 5, "c"],
    ],
    [
      [1, 2, "b"],
      [3, 4, "c"],
    ],
  ]);
  // Captions that each overlap the next, as rolling ones do, need two tracks, not one each.
  const rolling = Array.from({ length: 600 }, (_, i) => cue(i, i + 1.5, `${i}`));
  expect(tracks(rolling, 10)).toHaveLength(2);
});

test("the pictures are padded to one height where each would land, with clear ones between (#864)", () => {
  const dir = mkdtempSync(join(tmpdir(), "mb-track-"));
  try {
    // Two pixels wide, each row a filter byte and then solid white.
    const solid = (name: string, height: number) => {
      const row = Uint8Array.from([0, ...Array(8).fill(255)]);
      const rows = Buffer.concat(Array(height).fill(row));
      writeFileSync(join(dir, name), png({ width: 2, height, alpha: true }, rows));
      return join(dir, name);
    };
    const [short, tall] = [solid("it's.png", 5), solid("tall.png", 12)];
    const cues = [cue(0.5, 1, short), cue(1, 2, tall)];
    const [track, ...rest] = captionTracks(cues, { dir, fps: 10, height: 100, y: 0.5 });
    expect(rest).toEqual([]);
    expect(track).toMatchObject({ start: 0.5, end: 2, top: 44 });
    const list = readFileSync(track?.file ?? "", "utf8");
    // Edges half a frame early: 0.45, 0.95 and 1.95 s.
    expect([...list.matchAll(/duration (\S+)/g)].map((m) => m[1])).toEqual([
      ...["0.450", "0.500", "1.000", "0.100"],
    ]);
    expect(list.match(/option framerate 1000/g)).toHaveLength(4);
    const files = [...list.matchAll(/file '(.*)'/g)].map((m) => readFileSync(m[1] as string));
    for (const f of files) expect(rgbaSize(f, "")).toEqual({ width: 2, height: 12 });
    const inked = (f: Buffer) => {
      const rows = rowsOf(f);
      const on = Array.from({ length: 12 }, (_, y) => (rows[y * 9 + 1] ? y : -1));
      return on.filter((y) => y >= 0);
    };
    // The short one's middle is at 50, so its top is at 47, on the even row 46.
    expect(files.map(inked)).toEqual([[], [2, 3, 4, 5, 6], [...Array(12).keys()], []]);
    expect(captionTracks([], { dir, fps: 10, height: 100, y: 0.5 })).toEqual([]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
