import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { copyKeys, intervals } from "../src/inspect/keys.ts";

test("render reads only the clips' spans, merged, a second past each (#327)", () => {
  expect(intervals([{ from: 30, to: 31 }])).toBe("30%32");
  // Sorted, and overlapping spans read once.
  expect(
    intervals([
      { from: 10, to: 12 },
      { from: 2, to: 4 },
      { from: 4.5, to: 6 },
    ]),
  ).toBe("2%7,10%13");
  // Spans count from the file's start, wherever its timestamps begin.
  expect(intervals([{ from: 1, to: 2 }], 10)).toBe("11%13");
});

test("a bound that float error leaves tiny prints as a plain number, not 1e-17 (#327)", () => {
  // ffprobe refuses exponent form, and the copy then silently falls back to a full encode.
  const read = intervals([{ from: -6.9e-18, to: 1e-17 }]);
  expect(read).toBe("0%1");
  expect(intervals([{ from: 0.1 + 0.2 - 0.3, to: 2.5 }], 1e-20)).toBe("0%3.5");
});

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("copyKeys (integration)", () => {
  test("the keyframes in the spans are the ones a whole-file read finds (#327)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mockingbird-keys-"));
    try {
      // Open groups (none can start a copy) with closed ones at scene cuts, starting at 3s.
      const file = join(dir, "open.mp4");
      const make = Bun.spawnSync([
        ...["ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi"],
        ...["-i", "testsrc2=size=320x180:rate=30", "-t", "40", "-c:v", "libx264"],
        ...["-x264-params", "open-gop=1:keyint=45:bframes=3", "-output_ts_offset", "3", file],
      ]);
      expect(make.exitCode).toBe(0);
      const whole = await copyKeys(file, 30, [{ from: 0, to: 40 }]);
      expect(whole.length).toBeGreaterThan(0);
      const spans = [
        { from: 5, to: 9 },
        { from: 20.2, to: 27 },
      ];
      const inside = (k: number) => spans.some((s) => k >= s.from * 30 && k <= s.to * 30);
      const got = (await copyKeys(file, 30, spans)).filter(inside);
      expect(got).toEqual(whole.filter(inside));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
