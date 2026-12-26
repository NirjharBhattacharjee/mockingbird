import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Effect } from "../src/effects/catalog.ts";
import { render } from "../src/render/cut.ts";
import type { Clip } from "../src/render/types.ts";

// Clips and inserts that differ from the first clip, in one video (#948).
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("a source unlike the first", () => {
  let dir = "";
  const at = (name: string) => join(dir, name);
  const ffmpeg = (...args: string[]) => {
    const p = Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", "-y", ...args]);
    if (p.exitCode !== 0) throw new Error(p.stderr.toString());
    return p.stdout;
  };
  const x264 = ["-c:v", "libx264", "-crf", "10", "-g", "10", "-pix_fmt", "yuv420p"];

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mb-unlike-"));
    const picture = ["-f", "lavfi", "-i", "testsrc2=s=160x90:r=30:d=2"];
    const sound = (source: string, file: string) =>
      ffmpeg(...picture, "-f", "lavfi", "-i", source, ...x264, "-c:a", "aac", at(file));
    sound("sine=300:d=2", "mono.mp4");
    // A tone on the left and nothing on the right.
    sound("aevalsrc='0.3*sin(2*PI*500*t)|0':d=2:s=48000", "stereo.mp4");
    // A square shown at 4:3 pixels: 75 stored pixels wide and 100 high.
    ffmpeg(
      ...["-f", "lavfi", "-i", "color=blue:s=240x180:r=30:d=0.4"],
      ...["-vf", "drawbox=x=82:y=40:w=75:h=100:color=white:t=fill,setsar=4/3", ...x264],
      at("wide.mp4"),
    );
    ffmpeg("-f", "lavfi", "-i", "color=black:s=320x180:r=30:d=0.4", ...x264, at("black.mp4"));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  /** How loud a video's sound is on the left and on the right from `from` for 0.3 s, in dB. */
  const sides = (file: string, from: number) => {
    const raw = ffmpeg(
      ...["-ss", String(from), "-t", "0.3", "-i", file],
      ...["-f", "f32le", "-ac", "2", "-"],
    );
    const heard = new Float32Array(new Uint8Array(raw).buffer);
    return [0, 1].map((side) => {
      const own = heard.filter((_, i) => i % 2 === side);
      return 10 * Math.log10(own.reduce((sum, v) => sum + v * v, 0) / own.length + 1e-9);
    }) as [number, number];
  };
  const fx: Effect[] = [{ name: "color", exposure: 0.1 }];
  const span = { from: 0.5, to: 1.5 };
  for (const [name, more, second, cache] of [
    ["copied", {}, {}, false],
    ["in one pass", { effects: fx }, { effects: fx }, false],
    ["from the cache", { effects: fx }, { effects: fx }, true],
    ["with a J cut", {}, { sound: { from: 0.4, to: 1.5 } }, false],
    ["with a fade", {}, { transition: { type: "fade", duration: 0.1 } }, false],
  ] as [string, Partial<Clip>, Partial<Clip>, boolean][]) {
    test(`stereo after mono keeps its sides, ${name} (#948)`, async () => {
      const out = at(`${name.replaceAll(" ", "-")}.mp4`);
      await render(
        at("mono.mp4"),
        [
          { ...span, ...more },
          { ...span, ...second, path: at("stereo.mp4") },
        ],
        { out, cache },
      );
      const [left, right] = sides(out, 1.4);
      expect(left - right).toBeGreaterThan(30);
      // The mono one is in the middle.
      const [a, b] = sides(out, 0.3);
      expect(Math.abs(a - b)).toBeLessThan(0.5);
    }, 60_000);
  }

  test("stereo after more than a hundred mono clips keeps its sides, over a J cut (#948)", async () => {
    // The second ffmpeg's clips are all stereo, and the first of them has sound from before it.
    const few = Array.from({ length: 100 }, (_, i) => ({ from: 0.5, to: 0.6 + (i % 2) / 30 }));
    const j = { from: 0.5, to: 1.5, path: at("stereo.mp4"), sound: { from: 0.4, to: 1.5 } };
    const out = at("many.mp4");
    await render(at("mono.mp4"), [...few, j], { out });
    const length = few.reduce((sum, c) => sum + c.to - c.from, 0);
    const [left, right] = sides(out, length + 0.4);
    expect(left - right).toBeGreaterThan(30);
  }, 120_000);

  test("an insert with pixels that aren't square has its true shape (#948)", async () => {
    for (const [name, how, side] of [
      ["whole", { effects: [] }, 100],
      ["box", { box: { x: 0, y: 0, w: 0.5, h: 0.5 }, effects: [] }, 50],
      ["effect", { effects: fx }, 100],
    ] as const) {
      const out = at(`wide-${name}.mp4`);
      await render(at("black.mp4"), [{ from: 0, to: 0.4 }], {
        inserts: [{ path: at("wide.mp4"), from: 0, to: 0.4, ...how, effects: [...how.effects] }],
        out,
      });
      const px = ffmpeg(
        ...["-ss", "0.2", "-i", out, "-frames:v", "1"],
        ...["-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
      );
      const lit = [...Array(320 * 180).keys()].filter((i) => (px[i * 3] ?? 0) > 128);
      const [xs, ys] = [lit.map((i) => i % 320), lit.map((i) => Math.floor(i / 320))];
      const wide = Math.max(...xs) - Math.min(...xs) + 1;
      const high = Math.max(...ys) - Math.min(...ys) + 1;
      expect([name, Math.abs(wide - side) < 4, Math.abs(high - side) < 4]).toEqual([
        ...[name, true, true],
      ]);
    }
  }, 60_000);
});
