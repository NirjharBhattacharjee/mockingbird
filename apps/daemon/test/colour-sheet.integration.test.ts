import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { GRADE_DEFAULTS } from "@mockingbird/grade";
import { see } from "../src/colour/see.ts";
import { sheets } from "../src/colour/sheet.ts";
import { probe } from "../src/inspect/probe.ts";

/** The sheets `color_grade` returns, drawn from made-up clips with a red square in the middle of each. */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("a sheet's pictures (integration)", () => {
  let dir = "";
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mb-sheet-"));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const ffmpeg = (...args: string[]) => {
    const made = Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", "-y", ...args]);
    if (made.exitCode !== 0) throw new Error(made.stderr.toString());
    return made.stdout;
  };
  /** A second of grey, stored `w`x`h`, with a red box `bw`x`bh` in the middle of it. */
  const film = (name: string, [w, h]: number[], [bw, bh]: number[], sar = "1") => {
    const file = join(dir, `${name}.mp4`);
    const box = `drawbox=x=(iw-${bw})/2:y=(ih-${bh})/2:w=${bw}:h=${bh}:color=red:t=fill`;
    ffmpeg(
      ...["-f", "lavfi", "-i", `color=c=0x606060:s=${w}x${h}:r=10:d=1`],
      ...["-vf", `${box},setsar=${sar},format=yuv420p`, "-crf", "10", file],
    );
    return file;
  };
  const row = async (path: string, crop?: { filter: string; size: string }) => {
    const shot = await see({ id: "c1", path, crop, base: GRADE_DEFAULTS });
    if (!shot) throw new Error(`${path} has no picture`);
    return { shot, looks: [[], []] };
  };
  /** How wide and high each red square on a sheet is drawn, in reading order: a row's two looks, then the next's. */
  const squares = async (file: string) => {
    const [w = 0, h = 0] = (await probe(file)).size.split("x").map(Number);
    const rgb = ffmpeg("-i", file, "-f", "rawvideo", "-pix_fmt", "rgb24", "-");
    const red = (x: number, y: number) => {
      const i = (y * w + x) * 3;
      return (rgb[i] as number) > 150 && (rgb[i + 1] as number) < 90;
    };
    const seen = new Uint8Array(w * h);
    const out: { w: number; h: number }[] = [];
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        if (seen[y * w + x] || !red(x, y)) continue;
        let [x1, y1] = [x + 6, y + 6];
        // A few pixels in, since a JPEG's edges are ragged.
        while (x1 < w && red(x1, y + 6)) x1++;
        while (y1 < h && red(x + 6, y1)) y1++;
        for (let j = y - 6; j < y1 + 6; j++) seen.fill(1, j * w + x - 6, j * w + x1 + 6);
        out.push({ w: x1 - x, h: y1 - y });
      }
    return out;
  };

  test("each picture keeps its own shape, whatever the first one's is", async () => {
    const wide = await row(film("wide", [1280, 720], [300, 300]));
    const tall = await row(film("tall", [720, 1280], [300, 300]));
    // Half as wide stored as shown.
    const thin = await row(film("thin", [640, 720], [150, 300], "2"));
    const part = await row(wide.shot.path, { filter: "crop=400:600", size: "400x600" });
    for (const rows of [
      [wide, tall],
      [tall, wide],
      [wide, part],
      [tall, thin],
      [thin, part, tall],
    ]) {
      const [file = ""] = await sheets(rows);
      const found = await squares(file);
      rmSync(dirname(file), { recursive: true, force: true });
      expect(found).toHaveLength(rows.length * 2);
      for (const { w, h } of found) {
        expect(w).toBeGreaterThan(30);
        expect(Math.abs(w / h - 1)).toBeLessThan(0.06);
      }
    }
  }, 60_000);

  test("a photo has its own colours, whichever way its file keeps them", async () => {
    const orange = [0xc0, 0x40, 0x30];
    for (const name of ["photo.jpg", "photo.png"]) {
      const photo = join(dir, name);
      ffmpeg(
        "-f",
        "lavfi",
        "-i",
        "color=c=0xC04030:s=640x360",
        "-frames:v",
        "1",
        "-q:v",
        "1",
        photo,
      );
      const [file = ""] = await sheets([await row(photo)]);
      const [w = 0, h = 0] = (await probe(file)).size.split("x").map(Number);
      // The middle of the first of its two pictures.
      const at = ["-vf", `crop=8:8:${w >> 2}:${h >> 1},scale=1:1:flags=area`];
      const drawn = ffmpeg("-i", file, ...at, "-f", "rawvideo", "-pix_fmt", "rgb24", "-");
      rmSync(dirname(file), { recursive: true, force: true });
      for (const [k, v] of orange.entries())
        expect(Math.abs((drawn[k] as number) - v)).toBeLessThanOrEqual(4);
    }
  }, 60_000);
});
