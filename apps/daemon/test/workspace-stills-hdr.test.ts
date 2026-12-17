import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GRADE_DEFAULTS } from "@mockingbird/grade";
import { graded } from "@mockingbird/grade/bake";
import { toSdr } from "../src/inspect/hdr.ts";
import { still } from "../src/workspace/stills.ts";

const ffmpeg = !!Bun.which("ffmpeg") && !!Bun.which("ffprobe");

/** The middle pixel's brightness, 0-255, of a JPEG. */
async function middle(jpg: string): Promise<number> {
  const proc = Bun.spawn(
    [
      "ffmpeg",
      "-v",
      "error",
      "-i",
      jpg,
      "-vf",
      "crop=2:2",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "gray",
      "-",
    ],
    { stderr: "ignore" },
  );
  const bytes = new Uint8Array(await new Response(proc.stdout).arrayBuffer());
  return bytes.reduce((a, b) => a + b, 0) / bytes.length;
}

describe.skipIf(!ffmpeg)("an HDR clip's still is tone-mapped as render does it (#558)", () => {
  let dir = "";
  let hlg = "";
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "mockingbird-stills-hdr-"));
    hlg = join(dir, "hlg.mkv");
    // A flat grey at half the HLG signal, tagged HLG BT.2020 as a phone tags it.
    const proc = Bun.spawn(
      [
        ...["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=c=0x808080:s=64x64:d=1"],
        ...["-vf", "format=yuv420p10le,setparams=color_trc=arib-std-b67:color_primaries=bt2020"],
        ...["-c:v", "ffv1", hlg],
      ],
      { stderr: "ignore" },
    );
    expect(await proc.exited).toBe(0);
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  // What the render's LUT makes of that grey: about 112, where the untouched signal reads 128.
  const want = () => (toSdr([0.5, 0.5, 0.5], "hlg")[0] ?? 0) * 255;

  test("the plain still", async () => {
    const jpg = await still(join(dir, "home"), hlg, 0, 64);
    expect(Math.abs((await middle(jpg as string)) - want())).toBeLessThan(5);
  });

  test("the graded still", async () => {
    const grade = graded(GRADE_DEFAULTS, undefined, { width: 96, tag: "s" });
    const jpg = await still(join(dir, "home"), hlg, 0, 64, grade);
    expect(Math.abs((await middle(jpg as string)) - want())).toBeLessThan(5);
  });
});
