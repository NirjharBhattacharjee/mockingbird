import { expect, test } from "bun:test";
import { decodeFix } from "../src/lib/decode";

const apply = (d: ReturnType<typeof decodeFix>, rgb: number[]) =>
  [0, 1, 2].map((r) =>
    [0, 1, 2].reduce((a, c) => a + (d.fix[c * 3 + r] ?? 0) * (rgb[c] ?? 0), d.shift[r] ?? 0),
  );

test("a full-range log file's grey reads as video range, as the engine reads it", () => {
  // 8-bit code 105 (S-Log3 grey): the browser decodes it as 105/255, the engine as (105-16)/219.
  const out = apply(decodeFix("slog3", "bt709", true), [105 / 255, 105 / 255, 105 / 255]);
  for (const v of out) expect(v).toBeCloseTo(89 / 219, 5);
});

test("a colour keeps its chroma scaled the same way", () => {
  // Full-range code values Y 120, Cb 100, Cr 170 through BT.709.
  const yuv = (y: number, cb: number, cr: number, s: [number, number, number]) => {
    const [Y, B, R] = [(y - s[0]) / s[1], (cb - 128) / s[2], (cr - 128) / s[2]];
    const [r, b] = [Y + 2 * (1 - 0.2126) * R, Y + 2 * (1 - 0.0722) * B];
    return [r, (Y - 0.2126 * r - 0.0722 * b) / 0.7152, b];
  };
  const out = apply(decodeFix("clog3", "bt709", true), yuv(120, 100, 170, [0, 255, 255]));
  const want = yuv(120, 100, 170, [16, 219, 224]);
  out.forEach((v, i) => {
    expect(v).toBeCloseTo(want[i] ?? 0, 5);
  });
});

test("nothing changes when the browser already reads it as the engine does", () => {
  for (const d of [decodeFix("rec709", "bt709", true), decodeFix("slog3", "bt709", false)]) {
    expect(d.fix.map((v) => +v.toFixed(9) + 0)).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
    expect(d.shift.map((v) => +v.toFixed(9) + 0)).toEqual([0, 0, 0]);
  }
});
