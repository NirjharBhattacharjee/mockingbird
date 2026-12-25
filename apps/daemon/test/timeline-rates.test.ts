import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { check } from "@mockingbird/timeline";
import type { Timeline } from "@mockingbird/wire";
import { rates, timeline, withRate } from "../src/workspace/timeline-view.ts";

const dir = mkdtempSync(join(tmpdir(), "mb-rates-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("a footage file changed again keeps one frame rate entry, not one per version (#612)", async () => {
  const footage = join(dir, "take.mp4");
  const p = check({ version: 1, clips: [{ id: "c1", path: footage, from: 0, to: 1 }] });
  // Not a video: the probe finds no rate, and the page steps 1/30 s.
  for (const body of ["a", "bb", "ccc"]) {
    writeFileSync(footage, body);
    await withRate({} as Timeline, join(dir, "project.json"), p);
  }
  expect([...rates.keys()].filter((k) => k === footage)).toHaveLength(1);
});

test("a sound's bar is as long as its file plays, a looped or unread one to the end (#721)", async () => {
  const sfx = join(dir, "whoosh.wav");
  writeFileSync(sfx, "x");
  const at = statSync(sfx);
  // A probe found a 1.5 s file, as ffprobe would (no ffmpeg on the unit test runners).
  const found = { video: false, fps: 30, size: "0x0", seconds: 1.5 };
  rates.set(sfx, { stamp: `${at.size}\0${at.mtimeMs}`, rate: Promise.resolve(found) });
  const p = check({
    version: 1,
    clips: [],
    audio: [
      { id: "a1", path: sfx, at: 2 },
      { id: "a2", path: sfx, at: 2, skip: 1 },
      { id: "a3", path: sfx, at: 2, loop: true },
      { id: "a4", path: join(dir, "gone.wav"), at: 2 },
      { id: "a5", path: sfx, at: 9.5 },
    ],
  });
  const bar = (id: string) => ({ id, start: 2, length: 8, label: id, from: 2, origin: 0 });
  const tl = { sound: ["a1", "a2", "a3", "a4"].map(bar) } as Timeline;
  tl.sound.push({ ...bar("a5"), start: 9.5, length: 0.5 });
  const out = await withRate(tl, join(dir, "project.json"), p);
  expect(out.sound.map((s) => s.length)).toEqual([1.5, 0.5, 8, 8, 0.5]);
});

test("a sound whose path can't be read keeps its full bar and the list still loads (#770)", async () => {
  // A NUL byte makes statSync throw on every platform, as EACCES or ENAMETOOLONG would.
  const p = check({ version: 1, clips: [], audio: [{ id: "a1", path: "bad\0.wav", at: 2 }] });
  const tl = {
    sound: [{ id: "a1", start: 2, length: 8, label: "a1", from: 2, origin: 0 }],
  } as Timeline;
  const out = await withRate(tl, join(dir, "project.json"), p);
  expect(out.sound.map((s) => s.length)).toEqual([8]);
});

test("a clip, a text and an overlay say which times show them, on the render's frames (#1145)", async () => {
  const file = join(dir, "project.json");
  const lengths = [1.013, 0.771, 0.529, 1.137];
  const clips = lengths.map((l, i) => ({ id: `c${i}`, path: "a.mp4", from: 0, to: l }));
  for (const fps of [24, 30000 / 1001, 30, 60]) {
    const over = { clip: "c2", from: 0, to: 0.4 };
    const p = check({
      ...{ version: 1, fps, clips },
      texts: [{ id: "t1", text: "Hi", ...over }],
      inserts: [{ id: "i1", path: "b.png", ...over }],
    });
    const tl = await withRate(timeline({ id: "t", dir } as never, "Film", file, p), file, p);
    // Neither file is there: the project's own rate is enough, and each bar still says its file is gone.
    expect([tl.clips[0]?.missing, tl.inserts[0]?.missing]).toEqual(["a.mp4", "b.png"]);
    const frame = (t: number) => Math.floor(t * fps);
    let next = 0;
    for (const c of tl.clips) {
      const [first, last] = c.seen as [number, number];
      // One clip's frames start where the last one's ended, a frame at most from its time.
      expect(frame(first)).toBe(next);
      expect(c.shownFrom).toBeCloseTo(next / fps, 9);
      expect(Math.abs(next / fps - c.start) * fps).toBeLessThanOrEqual(1);
      next = frame(last) + 1;
    }
    expect(frame(tl.texts[0]?.seen?.[0] ?? 0)).toBe(frame(tl.clips[2]?.seen?.[0] ?? -1));
    expect(tl.inserts[0]?.seen).toEqual(tl.texts[0]?.seen);
  }
  // With no rate of its own there's none to read either: the bars come without.
  const p = check({ version: 1, clips });
  const tl = await withRate(timeline({ id: "t", dir } as never, "Film", file, p), file, p);
  expect(tl.clips.map((c) => [c.missing, c.seen])).toEqual(clips.map(() => ["a.mp4", undefined]));
});
