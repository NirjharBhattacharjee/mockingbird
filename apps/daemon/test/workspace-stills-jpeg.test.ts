import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GRADE_DEFAULTS } from "@mockingbird/grade";
import { graded } from "@mockingbird/grade/bake";
import { still } from "../src/workspace/stills.ts";

/** A JPEG's still (#925): the library's picture, an overlay's on the timeline, a Colour tab reference. */

const run = (...args: string[]) =>
  Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", "-y", ...args], { stdin: "ignore" });

/** A JPEG's width and height, and which of red, green and blue its top left corner is. */
function seen(jpg: string) {
  const rgb = run("-i", jpg, "-pix_fmt", "rgb24", "-f", "rawvideo", "-").stdout;
  const size = Bun.spawnSync([
    ...["ffprobe", "-v", "error", "-show_entries", "stream=width,height", "-of", "csv=p=0", jpg],
  ]);
  const [r = 0, g = 0, b = 0] = rgb;
  const corner = r > g + 60 && r > b + 60 ? "red" : b > r + 60 && b > g + 60 ? "blue" : "other";
  return [size.stdout.toString().trim(), corner];
}

/** `jpg` marked as a phone marks one it took on its side: EXIF orientation 6, turned right to be upright. */
function onItsSide(jpg: Buffer): Buffer {
  const exif = Buffer.from(
    "457869660000" + "4d4d002a00000008" + "0001" + "011200030000000100060000" + "00000000",
    "hex",
  );
  const head = Buffer.from([0xff, 0xe1, 0, exif.length + 2]);
  return Buffer.concat([jpg.subarray(0, 2), head, exif, jpg.subarray(2)]);
}

describe.skipIf(!Bun.which("ffmpeg") || !Bun.which("ffprobe"))("a JPEG's still (#925)", () => {
  let dir = "";
  const home = () => join(dir, "home");
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mockingbird-stills-jpeg-"));
    // Red over blue, so turned right its left is blue and its right is red.
    // Grainy, as a photo is: ffmpeg finds a flat one of a KB or two even with a seek.
    const flag = "color=red:s=400x300,drawbox=y=150:w=400:h=150:c=blue:t=fill,noise=alls=20";
    const flat = join(dir, "flat.jpg");
    expect(run("-f", "lavfi", "-i", flag, "-frames:v", "1", "-q:v", "2", flat).exitCode).toBe(0);
    writeFileSync(join(dir, "phone.jpg"), onItsSide(readFileSync(flat)));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const grade = graded(GRADE_DEFAULTS, undefined, { width: 240, tag: "s" });
  test.each([
    ["plain", undefined],
    ["graded", grade],
  ])("%s: it has one, and a photo taken on its side stands upright", async (_, by) => {
    const flat = await still(home(), join(dir, "flat.jpg"), 0, 160, by);
    expect(seen(flat as string)).toEqual(["160,120", "red"]);
    const phone = await still(home(), join(dir, "phone.jpg"), 0, 160, by);
    expect(seen(phone as string)).toEqual(["160,214", "blue"]);
  });
});
