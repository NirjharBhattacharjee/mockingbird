import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fineClock } from "../src/clock.ts";
import { DENSE, denseLimit, frames, oncePass } from "../src/inspect/frames.ts";

test("close stills come from one pass that numbers each still (#326)", () => {
  expect(oncePass(2, "/t/stills.txt")).toBe(
    "select='gte(t,ld(0)*2-1e-6)*st(0,floor((t+1e-6)/2)+1)'," +
      "setpts='floor((T+1e-6)/2)/TB',settb=1,metadata=add:still:1,metadata=print:file=/t/stills.txt",
  );
});

test("the one-pass cutoff shrinks with the picture's pixel count (#326)", () => {
  expect(denseLimit("1920x1080")).toBe(DENSE);
  expect(denseLimit("1280x720")).toBe(DENSE);
  expect(denseLimit("3840x2160")).toBeCloseTo(1.25, 6);
  expect(denseLimit("0x0")).toBe(DENSE);
});

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("frames (integration)", () => {
  test("one pass gives the stills a seek to each time gives, gaps included (#326)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mockingbird-frames-test-"));
    const run = (args: string[]) =>
      expect(Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", ...args]).exitCode).toBe(0);
    try {
      // A variable-rate recording: no frames from 2 to 4.5 s.
      const file = join(dir, "vfr.mp4");
      run([
        ...["-f", "lavfi", "-i", "testsrc2=size=320x180:rate=10", "-t", "8"],
        ...["-vf", "select='not(between(t,2,4.5))'", "-fps_mode", "vfr", "-c:v", "libx264", file],
      ]);
      const every = 0.7;
      expect(every).toBeLessThanOrEqual(DENSE);
      const stills = (await frames(file, every, { from: 0.35 })).split("\n");
      expect(stills).toHaveLength(11);
      for (const [i, line] of stills.entries()) {
        const t = 0.35 + i * every;
        const [, label, got] = line.match(/^\[(.+)\] (.+)$/) ?? [];
        expect(label).toBe(fineClock(Math.round(t * 1000)));
        const want = join(dir, `seek-${i}.jpg`);
        run(["-ss", String(t), "-i", file, "-frames:v", "1", "-q:v", "5", want]);
        expect(readFileSync(got as string).equals(readFileSync(want))).toBe(true);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
