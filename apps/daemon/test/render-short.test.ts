import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { render } from "../src/render/cut.ts";
import { place } from "../src/render/place.ts";
import type { Clip } from "../src/render/types.ts";

// These render with ffmpeg, which on a busy Mac can take over Bun's 5 s (#1119).
setDefaultTimeout(30_000);

// Clips of a frame or a few at a changed speed (#1063). ffmpeg only, on tiny files.
describe.skipIf(!Bun.which("ffmpeg"))("a very short clip at a changed speed", () => {
  const rates = [
    ["30000/1001", 30000 / 1001],
    ["60", 60],
  ] as const;
  let dir = "";
  const source = (fps: number) => join(dir, `${Math.round(fps)}.mp4`);
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mb-short-"));
    // 3 s: 90 frames at 29.97 (3.003 s), 180 at 60.
    for (const [rate, fps] of rates) {
      const p = Bun.spawnSync([
        ...["ffmpeg", "-nostdin", "-v", "error", "-y", "-f", "lavfi"],
        ...["-i", `testsrc2=size=160x90:rate=${rate}`, "-f", "lavfi", "-i", "sine"],
        ...["-frames:v", String(Math.round(3 * fps)), "-t", String(Math.round(3 * fps) / fps)],
        source(fps),
      ]);
      if (p.exitCode !== 0) throw new Error(p.stderr.toString());
    }
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const ms = (t: number) => Math.round(t * 1000) / 1000;
  const framesIn = (path: string) =>
    Number(
      Bun.spawnSync([
        ...["ffprobe", "-v", "error", "-select_streams", "v:0", "-count_packets"],
        ...["-show_entries", "stream=nb_read_packets", "-of", "csv=p=0", path],
      ]).stdout,
    );
  const made = async (fps: number, clips: Clip[]) => {
    const out = join(dir, `${crypto.randomUUID()}.mp4`);
    await render(source(fps), clips, { out });
    return framesIn(out);
  };
  const placed = (clips: Clip[], fps: number) => {
    const last = place(clips, fps).at(-1) as { at: number; frames: number };
    return last.at + last.frames;
  };

  for (const [rate, fps] of rates) {
    test(`renders its frames or is refused by number, ${rate} fps`, async () => {
      const next = { from: 2, to: 2.2 };
      for (const speed of [0.25, 0.5, 2, 4]) {
        for (const n of [1, 2, 3]) {
          const clips = [next, { from: 1, to: ms(1 + n / fps), speed }, next];
          if (n / speed < 1) {
            await expect(render(source(fps), clips, {})).rejects.toThrow("Clip 2 (");
          } else expect([speed, n, await made(fps, clips)]).toEqual([speed, n, placed(clips, fps)]);
        }
      }
    }, 120_000);

    test(`sped up, a hair past its source's end, ${rate} fps`, async () => {
      const seconds = Math.round(3 * fps) / fps;
      const next = { from: 1, to: 1.2 };
      // `left` frames of the source are there; the clip asks about 0.04 s more.
      for (const [speed, left] of [
        [2, 1],
        [2, 1.5],
        [4, 1],
        [4, 3],
        [2, 3],
        [4, 6],
      ] as const) {
        const to = ms(seconds + 0.049);
        const clips = [next, { from: ms(seconds - left / fps), to, speed }, next];
        if (left / speed < 1) {
          await expect(render(source(fps), clips, {})).rejects.toThrow(/^Clip 2 /);
        } else expect(await made(fps, clips)).toBe(placed(clips, fps));
      }
    }, 120_000);
  }
});
