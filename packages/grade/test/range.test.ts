import { describe, expect, test } from "bun:test";
import { inputDecode } from "../src/bake.ts";
import { DECODE } from "../src/inputs.ts";

/**
 * A grey frame with 10-bit code value `y` (chroma neutral) tagged `range`,
 * read to RGB as the grade reads it, then through S-Log3's decode.
 */
async function decoded(y: number, range: "pc" | "tv", decode = inputDecode("slog3")) {
  const px = 16 * 16;
  const raw = new Uint16Array(px * 3);
  raw.fill(y, 0, px);
  raw.fill(512, px);
  const proc = Bun.spawn(
    [
      ...["ffmpeg", "-nostdin", "-loglevel", "error"],
      ...["-f", "rawvideo", "-pix_fmt", "yuv444p10le", "-s", "16x16", "-i", "-"],
      ...["-vf", `setparams=range=${range},scale=${decode},format=gbrp16le`],
      ...["-f", "rawvideo", "-"],
    ],
    { stdin: new Uint8Array(raw.buffer), stdout: "pipe" },
  );
  const out = new Uint16Array(await new Response(proc.stdout).arrayBuffer());
  expect(await proc.exited).toBe(0);
  return DECODE.slog3((out[0] as number) / 65535);
}

describe.skipIf(!Bun.which("ffmpeg"))("a log file's range (#620)", () => {
  test("a file tagged full range decodes as one tagged video range", async () => {
    // S-Log3's grey is code value 420; a camera writes it as 420 whatever the tag.
    const tv = await decoded(420, "tv");
    const pc = await decoded(420, "pc");
    // swscale rounds to about half a code value.
    expect(tv).toBeCloseTo(0.18, 2);
    expect(pc).toBeCloseTo(tv, 4);
  });

  test("read by the tag, as before, full range came out off", async () => {
    const pc = await decoded(420, "pc", "in_color_matrix=bt709");
    expect(Math.abs(pc - 0.18)).toBeGreaterThan(0.005);
  });
});
