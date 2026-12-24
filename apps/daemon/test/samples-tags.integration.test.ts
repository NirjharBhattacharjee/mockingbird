import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { samples } from "../src/inspect/samples.ts";

/** The colour match reads a picture with the matrix its tag names (#1120). */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("sample tags (integration)", () => {
  let dir = "";
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mockingbird-tags-"));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  /** A second of flat `colour`, coded and tagged as `matrix` (an ffmpeg name). */
  const flat = (colour: string, matrix: "bt709" | "smpte170m" | "bt470bg") => {
    const file = join(dir, `${colour}-${matrix}.mp4`);
    const coded = matrix === "bt709" ? "bt709" : "bt601";
    const made = Bun.spawnSync([
      ...["ffmpeg", "-nostdin", "-v", "error", "-y", "-f", "lavfi"],
      ...["-i", `color=${colour}:s=320x180:r=10:d=1`],
      ...["-vf", `scale=out_color_matrix=${coded},format=yuv420p,setparams=colorspace=${matrix}`],
      ...["-c:v", "libx264", "-qp", "0", file],
    ]);
    expect(made.exitCode).toBe(0);
    return file;
  };
  const first = async (file: string, options = {}) =>
    [...(await samples(file, { frames: 1, ...options })).rgb.subarray(0, 3)].map((v) => 255 * v);

  test("flat colours tagged bt601 read as the same ones tagged bt709, graded or not", async () => {
    for (const colour of ["red", "0x00ff00", "blue"]) {
      for (const options of [{}, { filter: "null" }]) {
        const want = await first(flat(colour, "bt709"), options);
        for (const matrix of ["smpte170m", "bt470bg"] as const) {
          const got = await first(flat(colour, matrix), options);
          for (const [k, v] of got.entries())
            expect(Math.abs(v - (want[k] as number))).toBeLessThanOrEqual(6);
        }
      }
    }
  }, 60_000);

  test("a log picture is read as it was coded, whatever its tag says", async () => {
    const file = flat("0x00ff00", "smpte170m");
    expect((await first(file, { asLog: true }))[1]).toBeLessThan(225);
  });

  test("a JPEG and a PNG still of one colour read the same, each by its own tag", async () => {
    const still = (name: string) => {
      const file = join(dir, name);
      const from = ["-f", "lavfi", "-i", "color=0x00ff00:s=320x180"];
      const args = ["-nostdin", "-v", "error", ...from, "-frames:v", "1", "-q:v", "1", file];
      expect(Bun.spawnSync(["ffmpeg", ...args]).exitCode).toBe(0);
      return file;
    };
    const want = await first(still("green.png"));
    const got = await first(still("green.jpg"));
    for (const [k, v] of got.entries())
      expect(Math.abs(v - (want[k] as number))).toBeLessThanOrEqual(6);
  }, 60_000);
});
