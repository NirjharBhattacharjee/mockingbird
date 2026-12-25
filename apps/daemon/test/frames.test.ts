import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fineClock } from "../src/clock.ts";
import { DENSE, denseLimit, frames, oncePass } from "../src/inspect/frames.ts";
import { to709, toJpeg } from "../src/inspect/matrix.ts";

test("close stills come from one pass that numbers each still (#326)", () => {
  const at = (t: string) => `(round((${t}+3)*10)/10+${-4 + (0.5 - 1e-6) / 10})`;
  expect(oncePass(2, "/t/stills.txt", { rate: 10, start: 0 }, 4, 3)).toBe(
    `select='gte(${at("t")},ld(0)*2)*st(0,floor(${at("t")}/2)+1)',` +
      `setpts='floor(${at("T")}/2)/TB',settb=1,metadata=add:still:1,metadata=print:file=/t/stills.txt`,
  );
});

test("the one-pass cutoff shrinks with the picture's pixel count (#326)", () => {
  expect(denseLimit("1920x1080")).toBe(DENSE);
  expect(denseLimit("1280x720")).toBe(DENSE);
  expect(denseLimit("3840x2160")).toBeCloseTo(1.25, 6);
  expect(denseLimit("0x0")).toBe(DENSE);
});

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("frames (integration)", () => {
  let dir = "";
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mockingbird-frames-test-"));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const run = (args: string[]) =>
    expect(Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", ...args]).exitCode).toBe(0);
  const clip = (name: string, keep: string) => {
    const file = join(dir, name);
    run([
      ...["-f", "lavfi", "-i", "testsrc2=size=320x180:rate=10", "-t", "8"],
      ...["-vf", keep, "-fps_mode", "vfr", "-c:v", "libx264", file],
    ]);
    return file;
  };
  /** `frames`' stills from 0.35 s on, each against the one a seek to `at` of its time gives. */
  const same = async (file: string, every: number, at: (t: number) => number) => {
    const stills = (await frames(file, every, { from: 0.35 })).split("\n");
    expect(stills).toHaveLength(Math.ceil((8 - 0.35) / every));
    for (const [i, line] of stills.entries()) {
      const t = 0.35 + i * every;
      const [, label, got] = line.match(/^\[(.+)\] (.+)$/) ?? [];
      expect(label).toBe(fineClock(Math.round(t * 1000)));
      const want = join(dir, "seek.jpg");
      const vf = `${to709("", false)},${toJpeg(320)}`;
      run([
        ...["-y", "-ss", String(at(t)), "-i", file, "-frames:v", "1"],
        ...["-vf", vf, "-q:v", "5", want],
      ]);
      expect([t, readFileSync(got as string).equals(readFileSync(want))]).toEqual([t, true]);
    }
  };

  test("one pass gives the stills a seek to the frame nearest each time gives (#326, #1152)", async () => {
    expect(0.7).toBeLessThanOrEqual(DENSE);
    await same(clip("steady.mp4", "null"), 0.7, (t) => Math.round(t * 10 + 1e-6) / 10 - 0.001);
  });

  test("in a recording with gaps each is the frame on screen, in one pass or by seeks (#1169)", async () => {
    // No frames after 1.9 s until 4.6.
    const file = clip("gap.mp4", "select='not(between(t,2,4.5))'");
    const shown = (t: number) => {
      const last = Math.floor(t * 10 + 1e-6) / 10;
      return (last >= 2 && last <= 4.5 ? 1.9 : last) - 0.001;
    };
    await same(file, 0.7, shown);
  });
});
