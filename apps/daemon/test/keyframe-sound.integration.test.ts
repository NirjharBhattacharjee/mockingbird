import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onClock } from "@mockingbird/audio";
import { render } from "../src/render/cut.ts";

const RATE = 48_000;
const drawn = { effects: [{ name: "color", saturation: 0.9 }] };
/** Each kind of render: what its clips have, and how it's asked for. */
const WAYS = {
  copied: [{}, {}],
  encoded: [drawn, {}],
  draft: [{}, { draft: true, kind: "draft" }],
  cached: [drawn, { cache: true }],
} as const;

/** A seek to a keyframe reads none of the sound before it, and the clip opened on silence (#1215). */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("a clip that starts on a keyframe", () => {
  let dir = "";
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mb-keyframe-"));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const ffmpeg = (...args: string[]) => {
    const p = Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", "-y", ...args]);
    if (p.exitCode !== 0) throw new Error(p.stderr.toString());
    return p.stdout;
  };
  const sound = (file: string, filter = "anull") => {
    const raw = ffmpeg(
      "-i",
      file,
      "-af",
      filter,
      "-ac",
      "1",
      "-ar",
      String(RATE),
      "-f",
      "f32le",
      "-",
    );
    return new Float32Array(new Uint8Array(raw).buffer);
  };
  const loud = (s: Float32Array, at: number, n: number) => {
    let sum = 0;
    for (let i = at; i < at + n; i++) sum += (s[i] ?? 0) ** 2;
    return 10 * Math.log10(sum / n + 1e-12);
  };
  /** The longest run of milliseconds, in the 60 from `at` seconds, 9 dB or more under `level`. */
  const hole = (s: Float32Array, at: number, level: number) => {
    let [run, most] = [0, 0];
    for (let w = 0; w < 60; w++) {
      run = loud(s, Math.round(at * RATE) + w * 48, 48) < level - 9 ? run + 1 : 0;
      most = Math.max(most, run);
    }
    return most;
  };
  /** How many milliseconds later than it should the sound of `from` in `source` is at `at` in `s`. */
  const late = (s: Float32Array, at: number, source: Float32Array, from: number) => {
    const [a, b] = [Math.round((at + 0.1) * RATE), Math.round((from + 0.1) * RATE)];
    let [best, shift] = [Number.NEGATIVE_INFINITY, 0];
    for (let k = -960; k <= 960; k += 4) {
      let sum = 0;
      for (let i = 0; i < 4800; i += 3) sum += (s[a + k + i] ?? 0) * (source[b + i] ?? 0);
      if (sum > best) [best, shift] = [sum, k];
    }
    return (shift / RATE) * 1000;
  };

  for (const [ext, codec] of [
    ["mp4", "aac"],
    ["mkv", "aac"],
    ["mkv", "libopus"],
  ] as const) {
    test(`has its sound from the start, in step, from ${codec} in an .${ext}`, async () => {
      for (const every of [12, 30, 250]) {
        const file = join(dir, `${codec}-${every}.${ext}`);
        ffmpeg(
          ...["-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=26"],
          // Room tone.
          ...["-f", "lavfi", "-i", "anoisesrc=r=48000:c=pink:a=0.02:seed=5:d=26"],
          ...["-c:v", "libx264", "-preset", "ultrafast", "-g", String(every)],
          ...["-keyint_min", String(every), "-sc_threshold", "0"],
          ...["-c:a", codec, "-b:a", "128k", file],
        );
        // By the file's own clock, which starts before Opus's sound does in ffmpeg 8.0 (#1305).
        const source = sound(file, onClock());
        const starts = [1, 2, 3].map((n) => (n * (every === 250 ? 250 : every * 5)) / 30);
        for (const [way, [clip, how]] of Object.entries(WAYS)) {
          const out = join(dir, `out-${ext}-${codec}-${every}-${way}.mov`);
          const clips = starts.map((from) => ({ from, to: from + 0.5, ...clip }));
          await render(file, clips as Parameters<typeof render>[1], { ...how, out });
          const got = sound(out);
          // Levelled by the render, so against itself.
          const level = loud(got, 0, got.length);
          const holes = starts.map((_, i) => hole(got, i * 0.5, level));
          expect([every, way, holes.every((h) => h <= 5) || holes]).toEqual([every, way, true]);
          const off = starts.map((from, i) => late(got, i * 0.5, source, from));
          expect([every, way, off.every((ms) => Math.abs(ms) < 2) || off]).toEqual([
            ...[every, way],
            true,
          ]);
        }
      }
    }, 240_000);
  }
});
