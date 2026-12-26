import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { render } from "../src/render/cut.ts";

let dir = "";
const saved = process.env.MOCKINGBIRD_HOME;
const ffmpeg = (...args: string[]) => {
  const made = Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", ...args]);
  if (made.exitCode !== 0) throw new Error(made.stderr.toString());
  return made.stdout;
};
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "mb-speed-"));
  process.env.MOCKINGBIRD_HOME = join(dir, "home");
});
afterAll(() => {
  if (saved === undefined) delete process.env.MOCKINGBIRD_HOME;
  else process.env.MOCKINGBIRD_HOME = saved;
  rmSync(dir, { recursive: true, force: true });
});

test.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)(
  "a tone in a clip at another speed is on its place (#1251)",
  async () => {
    const file = join(dir, "tones.mkv");
    ffmpeg(
      ...["-f", "lavfi", "-i", "color=gray:s=160x120:r=30:d=32", "-f", "lavfi", "-i"],
      "aevalsrc='0.4*gt(t,0.7)*lt(mod(t,0.737),0.2)*sin(2*PI*1000*t)':d=32:s=48000",
      ...["-pix_fmt", "yuv420p", "-c:a", "pcm_s16le", file],
    );
    const out = join(dir, "out.mp4");
    // It moves whole windows, which last longer when slowed down.
    for (const [speed, most] of [
      [0.5, 12],
      [0.75, 6],
      [1.5, 5],
      [2, 5],
      [4, 5],
    ] as const) {
      for (const way of [{ draft: true }, {}, { cache: true }]) {
        rmSync(out, { force: true });
        await render(file, [{ from: 1, to: 31, speed }], { ...way, fps: 30, out });
        const mono = ["-ac", "1", "-ar", "48000", "-f", "f32le", "-"];
        const pcm = new Float32Array(new Uint8Array(ffmpeg("-i", out, ...mono)).buffer);
        const top = pcm.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
        /** Where each tone starts and ends, in samples. */
        const tones: [number, number][] = [];
        pcm.forEach((v, i) => {
          if (Math.abs(v) < top / 4) return;
          const tone = tones.at(-1);
          // 40 ms with no sound is between two of them.
          if (tone && i - tone[1] < 1920) tone[1] = i;
          else tones.push([i, i]);
        });
        // atempo draws a tone out, at both ends alike: its middle is what has a place.
        const off = tones.slice(1, -1).map(([a, b]) => {
          const at = ((a + b) / 2 / 48_000) * speed + 1 - 0.1;
          return ((at - Math.round(at / 0.737) * 0.737) / speed) * 1000;
        });
        const far = Math.max(...off.map(Math.abs));
        const mean = off.reduce((a, b) => a + b, 0) / off.length;
        expect([speed, way, off.length > 35, Math.abs(mean) < 3, far < most, mean, far]).toEqual([
          ...[speed, way, true, true, true, mean, far],
        ]);
      }
    }
  },
  120_000,
);
