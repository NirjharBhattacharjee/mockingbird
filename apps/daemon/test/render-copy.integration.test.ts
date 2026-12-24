import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { render } from "../src/render/cut.ts";

/**
 * A plain cut's copied stretches (#166) are the right frames, the right way
 * up. Every frame of a source carries its number, since a frame count can't
 * tell a stretch copied from the wrong place (#862).
 */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("a plain cut's picture (integration)", () => {
  let dir = "";
  const home = process.env.MOCKINGBIRD_HOME;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mb-copy-"));
    process.env.MOCKINGBIRD_HOME = join(dir, "home");
  });
  afterAll(() => {
    if (home === undefined) delete process.env.MOCKINGBIRD_HOME;
    else process.env.MOCKINGBIRD_HOME = home;
    rmSync(dir, { recursive: true, force: true });
  });

  const run = (tool: string, args: string[]) => {
    const made = Bun.spawnSync([tool, "-v", "error", ...args]);
    if (made.exitCode !== 0) throw new Error(made.stderr.toString());
    return made.stdout;
  };
  const ffmpeg = (...args: string[]) => run("ffmpeg", ["-nostdin", ...args]);

  /** `seconds` of a test picture at `rate` with B-frames and a keyframe every `group` frames; its top strip is the frame's number, a bit in each 20 pixels. */
  const numbered = (name: string, rate: string, seconds: number, group: number, vf = "null") => {
    const file = join(dir, name);
    const of = `r=${rate}:d=${seconds}`;
    ffmpeg(
      ...["-f", "lavfi", "-i", `testsrc2=s=320x180:${of}`],
      ...["-f", "lavfi", "-i", `color=black:s=16x2:${of}`],
      "-filter_complex",
      `[1]format=gray,geq=lum='255*gt(bitand(N,pow(2,X)),0)',scale=320:40:flags=neighbor[n];[0][n]overlay,${vf}`,
      ...["-c:v", "libx264", "-preset", "veryfast", "-bf", "3", "-g", String(group)],
      ...["-sc_threshold", "0", "-pix_fmt", "yuv420p", file],
    );
    return file;
  };
  const numbers = (file: string) => {
    const strip = "crop=320:20:0:10,scale=16:1:flags=area,format=gray";
    const bits = ffmpeg(
      ...["-i", file, "-vf", strip, "-fps_mode", "passthrough", "-f", "rawvideo", "-"],
    );
    return Array.from({ length: bits.length / 16 }, (_, i) =>
      [...bits.subarray(i * 16, i * 16 + 16)].reduce((n, v, b) => n + (v > 127 ? 2 ** b : 0), 0),
    );
  };
  const cut = async (source: string, from: number, to: number) => {
    const out = `${source}-out.mp4`;
    rmSync(out, { force: true });
    await render(source, [{ from, to }], { out });
    return out;
  };
  /** `n` frames in a row from `first`. */
  const row = (first: number, n: number) => Array.from({ length: n }, (_, i) => first + i);
  const hashes = (file: string) =>
    ffmpeg("-i", file, "-an", "-fps_mode", "passthrough", "-f", "framemd5", "-")
      .toString()
      .split("\n")
      .filter((l) => l && !l.startsWith("#"))
      .map((l) => l.split(",").at(-1)?.trim());
  /** How many frames of `out` are the source's own, bit for bit: the copied ones. */
  const copied = (source: string, out: string) => {
    const own = new Set(hashes(source));
    return hashes(out).filter((h) => own.has(h)).length;
  };

  test("an MP4 trimmed without encoding keeps its frames in order (#862)", async () => {
    const whole = numbered("whole.mp4", "30", 20, 60);
    const trimmed = join(dir, "trimmed.mp4");
    ffmpeg("-ss", "3.1", "-i", whole, "-c", "copy", trimmed);
    const first = numbers(trimmed)[0] as number;
    const out = await cut(trimmed, 2.4, 14.4);
    expect(numbers(out)).toEqual(row(first + 72, 360));
    expect(copied(trimmed, out)).toBeGreaterThanOrEqual(240);
  }, 60_000);

  for (const [rate, group] of [
    [24, 48],
    [25, 50],
  ] as const) {
    test(`a ${rate} fps MKV keeps its frames in order (#862)`, async () => {
      const source = numbered(`${rate}.mkv`, String(rate), 16, group);
      const out = await cut(source, 2.4, 14.4);
      expect(numbers(out)).toEqual(row(Math.round(2.4 * rate), 12 * rate));
      expect(copied(source, out)).toBeGreaterThanOrEqual(4 * group);
    }, 60_000);
  }

  /** Each of the first `n` frames as shown, a 16x9 thumbnail. */
  const thumbs = (file: string, n: number, from = 0) => {
    const all = ffmpeg(
      ...["-ss", String(from), "-i", file, "-vf", "scale=16:9:flags=area,format=gray"],
      ...["-frames:v", String(n), "-fps_mode", "passthrough", "-f", "rawvideo", "-"],
    );
    return Array.from({ length: all.length / 144 }, (_, i) => all.subarray(i * 144, i * 144 + 144));
  };
  const sizes = (file: string) =>
    new Set(
      run("ffprobe", [
        ...["-select_streams", "v:0", "-show_entries", "frame=width,height,sample_aspect_ratio"],
        ...["-of", "csv=p=0", file],
      ])
        .toString()
        .trim()
        .split(/\r?\n/) // ffprobe ends its lines with \r\n on Windows
        .map((l) => l.replace(/,+$/, "")),
    );

  for (const [what, size, make] of [
    ["turned 90 degrees", "180,320", ["-display_rotation", "90"]],
    ["turned 180 degrees", "320,180", ["-display_rotation", "180"]],
    ["mirrored", "320,180", ["-display_hflip"]],
    ["with 4:3 pixels", "426,180", []],
  ] as const) {
    test(`a picture ${what} is upright and whole in every frame (#863)`, async () => {
      const name = what.replace(/\W/g, "-");
      let source = numbered(`${name}.mp4`, "30", 8, 60, make.length ? "null" : "setsar=4/3");
      if (make.length) {
        const turned = join(dir, `${name}-turned.mp4`);
        ffmpeg(...make, "-i", source, "-c", "copy", turned);
        source = turned;
      }
      const out = await cut(source, 1, 7);
      expect([...sizes(out)]).toEqual([`${size},1:1`]);
      const [got, want] = [thumbs(out, 180), thumbs(source, 180, 1)];
      expect(got.length).toBe(180);
      const off = got.map((g, i) => {
        const w = want[i] as Uint8Array;
        return g.reduce((sum, v, k) => sum + Math.abs(v - (w[k] as number)), 0) / 144;
      });
      expect(Math.max(...off)).toBeLessThan(6);
    }, 60_000);
  }

  for (const [rate, fps] of [
    ["30000/1001", 29.97],
    ["24000/1001", 23.976],
    ["60000/1001", 59.94],
  ] as const) {
    test(`${fps} fps is still copied, frame for frame, seven minutes in (#905)`, async () => {
      const group = Math.round(fps);
      const source = numbered(`${group}-long.mp4`, rate, 430, group);
      const [n, d] = rate.split("/").map(Number) as [number, number];
      const first = Math.round((420.3 * n) / d);
      const out = await cut(source, 420.3, 420.3 + (8 * group * d) / n);
      // The edges are encoded: a frame skipped or doubled where they meet the copy shows here.
      expect(numbers(out)).toEqual(row(first, 8 * group));
      expect(copied(source, out)).toBeGreaterThanOrEqual(6 * group);
      rmSync(source);
    }, 180_000);
  }
});
