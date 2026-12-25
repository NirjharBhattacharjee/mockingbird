import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { GRADE_DEFAULTS } from "@mockingbird/grade";
import { graded } from "@mockingbird/grade/bake";
import { overGrey } from "../src/inspect/clear.ts";
import { frames } from "../src/inspect/frames.ts";
import { still } from "../src/workspace/stills.ts";

/** Stills of a see-through file show mid grey where it's clear, not the colours hidden there (#997). */

const [W, H] = [320, 180];
const run = (...args: string[]) => {
  const p = Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", "-y", ...args]);
  if (p.exitCode !== 0) throw new Error(p.stderr.toString());
  return p.stdout;
};
const vpx = (name: string) =>
  !!Bun.which("ffmpeg") &&
  new RegExp(` ${name} `).test(Bun.spawnSync(["ffmpeg", "-encoders"]).stdout.toString());

test.skipIf(!vpx("libvpx"))("VP8 gets the colour tag back that libvpx leaves out (#983)", () => {
  const grey = (codec: string, matrix: string) =>
    overGrey({ pix: "yuv420p", codec, alpha: true, matrix })?.grey;
  expect(grey("vp8", "bt709")).toStartWith("setparams=colorspace=bt709,split");
  for (const [codec, matrix] of [
    ["vp8", ""],
    ["vp8", "unknown"],
    ["vp9", "bt709"],
  ] as const)
    expect(grey(codec, matrix)).toStartWith("split");
});

describe.skipIf(!Bun.which("ffmpeg") || !Bun.which("ffprobe"))("a see-through file", () => {
  let dir = "";
  const at = (name: string) => join(dir, name);
  const files = ["png.mov", "prores.mov", "a.png", "a.gif"];
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mockingbird-clear-"));
    // Red on the left; clear on the right, with white hidden under it.
    const src = `color=black:s=${W}x${H}:r=10:d=8,format=rgba,geq=r='if(lt(X,160),200,255)':g='if(lt(X,160),50,255)':b='if(lt(X,160),50,255)':a='255*lt(X,160)'`;
    const yuv = (pix: string) => ["-vf", `scale=out_color_matrix=bt709:out_range=tv,format=${pix}`];
    run("-f", "lavfi", "-i", src, "-c:v", "png", at("png.mov"));
    run(
      ...["-i", at("png.mov"), ...yuv("yuva444p10le")],
      ...["-c:v", "prores_ks", "-profile:v", "4444", at("prores.mov")],
    );
    run("-i", at("png.mov"), "-frames:v", "1", at("a.png"));
    run(
      ...["-i", at("a.png"), "-vf", "split[p][v];[p]palettegen[q];[v][q]paletteuse"],
      ...["-frames:v", "1", at("a.gif")],
    );
    for (const [codec, name] of [
      ["libvpx-vp9", "vp9.webm"],
      ["libvpx", "vp8.webm"],
    ] as const) {
      if (!vpx(codec)) continue;
      const fast = ["-b:v", "1M", "-auto-alt-ref", "0", "-deadline", "realtime", "-cpu-used", "8"];
      run("-i", at("png.mov"), ...yuv("yuva420p"), "-c:v", codec, ...fast, at(name));
      files.push(name);
      if (name !== "vp9.webm") continue;
      // A recording with a gap, whose stills are of the frame on screen (#1169).
      const gap = `select='not(between(t,1.5,4.5))',${yuv("yuva420p")[1]}`;
      run(
        ...["-i", at("png.mov"), "-vf", gap, "-fps_mode", "vfr"],
        ...["-c:v", codec, ...fast, at("gap.webm")],
      );
      files.push("gap.webm");
    }
    run("-f", "lavfi", "-i", `testsrc2=s=${W}x${H}:r=10:d=1`, "-c:v", "prores_ks", at("solid.mov"));
    run("-i", at("solid.mov"), "-frames:v", "1", "-pix_fmt", "rgb24", at("solid.png"));
  }, 60_000);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  /** Whether the still is red on its left, and its right side's middle pixel. */
  const seen = (jpg: string) => {
    const rgb = run("-i", jpg, "-vf", `scale=${W}:${H},format=rgb24`, "-f", "rawvideo", "-");
    const px = (x: number) => [...rgb.subarray((90 * W + x) * 3, (90 * W + x) * 3 + 3)];
    const [r = 0, g = 0] = px(80);
    return { red: r > g + 90, clear: px(240) };
  };
  const grey = (c: number[]) => c.every((v) => Math.abs(v - 128) < 4);

  test("is grey where it's clear in the workspace's stills, a graded one too", async () => {
    const grade = graded(GRADE_DEFAULTS, undefined, { width: W, tag: "s" });
    for (const file of files)
      for (const by of [undefined, grade]) {
        const got = seen((await still(at("home"), at(file), 0, W, by)) as string);
        expect([file, !!by, got, got.red && grey(got.clear)]).toEqual([file, !!by, got, true]);
      }
  }, 60_000);

  test("is grey where it's clear in `frames`, which says so, near and far apart", async () => {
    // Not the picture files: they have no length, so `frames` takes none.
    for (const file of files.filter((f) => /mov|webm/.test(f))) {
      const moves = /mov|webm/.test(file);
      for (const [every, count] of moves
        ? [[1, 8] as const, [6, 2] as const]
        : [[60, 1] as const]) {
        const lines = (await frames(at(file), every)).split("\n");
        expect([file, lines.pop()]).toEqual([
          file,
          "This file can be see-through: any clear part is drawn mid grey here.",
        ]);
        expect([file, lines.length]).toEqual([file, count]);
        for (const line of lines) {
          const got = seen(line.replace(/^\[.+?\] /, ""));
          expect([file, every, got, got.red && grey(got.clear)]).toEqual([file, every, got, true]);
        }
      }
    }
  }, 60_000);

  test("a solid picture's still has the name and bytes it had", async () => {
    const jpg = (await still(at("home"), at("solid.png"), 0, W)) as string;
    const vf = `scale='trunc(iw*sar/2)*2':ih,setsar=1,scale=${W}:-2`;
    run("-i", at("solid.png"), "-frames:v", "1", "-vf", vf, "-q:v", "4", at("w.jpg"));
    expect(readFileSync(jpg).equals(readFileSync(at("w.jpg")))).toBe(true);
    const { size, mtimeMs } = await Bun.file(at("solid.png")).stat();
    const key = [at("solid.png"), size, mtimeMs, 0, W, undefined, "square-pixels,hdr-to-sdr"];
    // `undefined` twice, as the plain still's key has always had it.
    const name = new Bun.CryptoHasher("sha256").update(JSON.stringify([...key, undefined]));
    expect(basename(jpg)).toBe(`${name.digest("hex")}.jpg`);
    expect(await frames(at("solid.mov"), 1)).not.toContain("see-through");
  });
});
