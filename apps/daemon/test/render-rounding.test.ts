import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { graphFile } from "../src/render/run.ts";

// Laying a BT.709 picture over a BT.601 one, ffmpeg converts it with no filter that says so. With
// its usual rounding a grey's colours came out a level off, and on 8.0 it was darker too (#1305).
test.skipIf(!Bun.which("ffmpeg"))("a grey laid over BT.601 footage stays that grey", () => {
  const dir = mkdtempSync(join(tmpdir(), "mb-rounding-"));
  try {
    const grey = (of: string, tag: string) =>
      `color=black:s=64x64:r=5:d=0.2,format=yuv420p,lutyuv=y=${of}:u=128:v=128,setparams=colorspace=${tag}:range=tv`;
    const graph = `${grey("16", "smpte170m")}[a];${grey("141", "bt709")}[b];[a][b]overlay[v]`;
    const made = Bun.spawnSync([
      ...["ffmpeg", "-nostdin", "-v", "error", ...graphFile(graph, dir), "-map", "[v]"],
      ...["-pix_fmt", "yuv420p", "-f", "rawvideo", "-"],
    ]);
    expect(made.stderr.toString()).toBe("");
    const all = [...made.stdout];
    const mean = (from: number, n: number) =>
      all.slice(from, from + n).reduce((sum, v) => sum + v, 0) / n;
    const got = [mean(0, 4096), mean(4096, 1024), mean(5120, 1024)];
    expect(got.map((v, i) => Math.abs(v - (i ? 128 : 141)) < 0.75 || v)).toEqual([
      true,
      true,
      true,
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
