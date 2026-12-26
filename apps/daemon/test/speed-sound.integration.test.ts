import { afterAll, beforeAll, describe, expect, test } from "bun:test";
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

/** `file`'s sound, through `filter`. */
const heard = (file: string, filter = "anull") => {
  const mono = ["-af", filter, "-ac", "1", "-ar", "48000", "-f", "f32le", "-"];
  return new Float32Array(new Uint8Array(ffmpeg("-i", file, ...mono)).buffer);
};
/** How loud `pcm` is around each millisecond, about its mean. */
const levels = (pcm: Float32Array) => {
  const each = Array.from({ length: Math.floor(pcm.length / 48) - 5 }, (_, i) =>
    Math.sqrt(pcm.subarray(i * 48, i * 48 + 240).reduce((sum, v) => sum + v * v, 0) / 240),
  );
  const mean = each.reduce((a, b) => a + b, 0) / each.length;
  return each.map((v) => v - mean);
};
/** How many milliseconds later `a` is than `b`, by where they're most alike. */
const later = (a: number[], b: number[]) => {
  let [best, by] = [Number.NEGATIVE_INFINITY, 0];
  for (let k = -40; k <= 40; k++) {
    let sum = 0;
    for (let i = 40; i < Math.min(a.length, b.length) - 40; i++)
      sum += (a[i + k] as number) * (b[i] as number);
    if (sum > best) [best, by] = [sum, k];
  }
  return by;
};
const source = (name: string, sound: string, seconds: number) => {
  const file = join(dir, name);
  ffmpeg(
    ...["-f", "lavfi", "-i", `color=gray:s=160x120:r=30:d=${seconds}`, "-f", "lavfi", "-i"],
    `aevalsrc='${sound}':d=${seconds}:s=48000`,
    ...["-pix_fmt", "yuv420p", "-c:a", "pcm_s16le", file],
  );
  return file;
};
const WAYS = [{ draft: true }, {}, { cache: true }];

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("a clip at another speed (#1251)", () => {
  test("has its speech on its place", async () => {
    // A voice at 110 to 170 Hz: syllables that start fast and fade, each as loud as it likes, and breath.
    const said = "mod(t,0.31)";
    const loud = `min(${said}/0.01,1)*exp(-9*${said})*(0.4+0.6*abs(sin(2.3*floor(t/0.31))))`;
    const voice = [1, 2].map((k) => `sin(2*PI*${k}*(140*t-5*cos(2*PI*t)))/${k}`).join("+");
    const file = source("voice.mkv", `0.4*${loud}*(${voice}+0.3*(random(0)*2-1))`, 14);
    const out = join(dir, "voice.mp4");
    // At 0.5 and 0.8 it was 13 and 8 ms early.
    for (const [speed, most] of [
      [0.5, 8],
      [0.8, 7],
      [1.5, 4],
      [2, 4],
    ] as const) {
      // Resampled: lower or higher, and exactly on its place.
      const cut = `atrim=start=1:end=13,asetpts=N/SR/TB,asetrate=${48_000 * speed},aresample=48000`;
      const right = levels(heard(file, cut));
      for (const way of WAYS) {
        rmSync(out, { force: true });
        await render(file, [{ from: 1, to: 13, speed }], { ...way, fps: 30, out });
        const off = later(levels(heard(out)), right);
        expect([speed, way, Math.abs(off) <= most, off]).toEqual([speed, way, true, off]);
      }
    }
  }, 120_000);

  test("has no loud echo before a click right after a cut", async () => {
    // 3 ms long, 5 ms after the cut, over a hum, or levelling the render makes all of it as loud.
    const click = "0.4*between(t,1.005,1.008)*sin(2*PI*3000*t)";
    const file = source("click.mkv", `0.2*sin(2*PI*200*t)+${click}`, 3);
    const out = join(dir, "click.mp4");
    for (const speed of [0.5, 0.8]) {
      rmSync(out, { force: true });
      await render(file, [{ from: 1, to: 2.5, speed }], { fps: 30, out });
      const pcm = heard(out, "highpass=f=1500,highpass=f=1500,highpass=f=1500");
      const loudest = (part: Float32Array) => part.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
      // The clip's start, backwards, is over by 10 ms in. At half speed atempo repeats any click
      // after it, wherever it is.
      const echo = 20 * Math.log10(loudest(pcm.subarray(0, 480)) / loudest(pcm));
      expect([speed, echo < -6, echo]).toEqual([speed, true, echo]);
    }
  }, 60_000);
});
