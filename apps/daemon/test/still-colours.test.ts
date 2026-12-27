import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GRADE_DEFAULTS } from "@mockingbird/grade";
import { graded } from "@mockingbird/grade/bake";
import { frames } from "../src/inspect/frames.ts";
import { toSdr } from "../src/inspect/hdr.ts";
import { still } from "../src/workspace/stills.ts";

/** A still has its footage's colours, whichever YUV matrix that's in (#1213). */

const [W, H] = [320, 180];
const run = (...args: string[]) => {
  const p = Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", "-y", ...args]);
  if (p.exitCode !== 0) throw new Error(p.stderr.toString());
  return p.stdout;
};

const vpx = (name: string) =>
  !!Bun.which("ffmpeg") &&
  new RegExp(` ${name} `).test(Bun.spawnSync(["ffmpeg", "-encoders"]).stdout.toString());

describe.skipIf(!Bun.which("ffmpeg") || !Bun.which("ffprobe"))("a still's colours", () => {
  let dir = "";
  const at = (name: string) => join(dir, name);
  // Three times a still's size and 8-bit, as most footage is: ffmpeg's rounding shows then.
  // Red, green, blue and grey, and as HLG at half its signal, which stays inside BT.709.
  const BARS = [
    [255, 0, 0],
    [0, 255, 0],
    [0, 0, 255],
    [128, 128, 128],
  ];
  const HLG = [
    [128, 90, 90],
    [90, 128, 90],
    [90, 90, 128],
    [128, 128, 128],
  ];
  const kinds: [string, string, string, number[][]][] = [
    ["bt709.mp4", "bt709", "colorspace=bt709", BARS],
    ["bt601.mp4", "smpte170m", "colorspace=smpte170m", BARS],
    ["untagged.mp4", "bt709", "colorspace=unknown", BARS],
    // `scale` before ffmpeg 9 knows only the short name.
    ["hlg.mkv", "bt2020", "colorspace=bt2020nc:color_trc=arib-std-b67", HLG],
  ];
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mockingbird-colours-"));
    for (const [name, matrix, tags, bars] of kinds) {
      const hex = bars.map((c) => Buffer.from(c).toString("hex"));
      const src = hex.map((c, i) => `color=0x${c}:s=240x540:r=10:d=8,format=gbrp[${i}]`).join(";");
      const yuv = `scale=out_color_matrix=${matrix}:out_range=tv:flags=accurate_rnd`;
      run(
        ...["-filter_complex"],
        `${src};[0][1][2][3]hstack=4,${yuv},format=${name.endsWith("mkv") ? "yuv420p10le" : "yuv420p"},setparams=${tags}`,
        ...(name.endsWith("mkv") ? ["-c:v", "ffv1"] : ["-c:v", "libx264", "-qp", "1"]),
        at(name),
      );
    }
    // See-through at the bottom: libvpx leaves out VP8's tag (#983).
    for (const [codec, name] of [
      ["libvpx", "vp8.webm"],
      ["libvpx-vp9", "vp9.webm"],
    ] as const) {
      if (!vpx(codec)) continue;
      const clear =
        "format=yuva420p,geq=lum='lum(X,Y)':cb='cb(X,Y)':cr='cr(X,Y)':a='255*lt(Y,400)'";
      run(
        ...["-i", at("bt709.mp4"), "-vf", clear, "-c:v", codec, "-b:v", "4M", "-auto-alt-ref", "0"],
        ...["-deadline", "realtime", "-cpu-used", "8", at(name)],
      );
      kinds.push([name, "bt709", "", BARS]);
    }
  }, 60_000);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  /** The middle of each bar in a picture. */
  const seen = (jpg = "") => {
    const rgb = run("-i", jpg, "-vf", `scale=${W}:${H},format=rgb24`, "-f", "rawvideo", "-");
    return [40, 120, 200, 280].map((x) => [...rgb.subarray((90 * W + x) * 3).subarray(0, 3)]);
  };
  const off = (a: number[][], b: number[][]) =>
    Math.max(...a.flatMap((c, i) => c.map((v, k) => Math.abs(v - (b[i]?.[k] ?? 999)))));

  test("are the footage's, plain, from `frames`, and with a grade that does nothing", async () => {
    const grade = graded(GRADE_DEFAULTS, undefined, { width: W, tag: "s" });
    for (const [name, , , bars] of kinds) {
      const want = name.startsWith("hlg")
        ? bars.map((c) => toSdr([...c.map((v) => v / 255)], "hlg").map((v) => v * 255))
        : bars;
      const plain = seen(await still(at("home"), at(name), 0, W));
      expect([name, plain, off(plain, want) <= 3]).toEqual([name, plain, true]);
      const same = seen(await still(at("home"), at(name), 0, W, grade));
      expect([name, plain, same, off(plain, same) <= 3]).toEqual([name, plain, same, true]);
      // Close together `frames` reads them in one pass, far apart it seeks to each.
      for (const every of [1, 6])
        for (const line of (await frames(at(name), every))
          .split("\n")
          .filter((l) => l[0] === "[")) {
          const got = seen(line.replace(/^\[.+?\] /, ""));
          expect([name, every, got, off(got, want) <= 3]).toEqual([name, every, got, true]);
        }
    }
  }, 60_000);

  test("are a picture's own, plain and with a grade that does nothing", async () => {
    const grade = graded(GRADE_DEFAULTS, undefined, { width: W, tag: "s" });
    const red = [224, 40, 24];
    for (const name of ["a.png", "a.gif", "a.bmp", "a.jpg"]) {
      // A palette of its own, or ffmpeg dots a GIF with the nearest of its 256 usual colours.
      const own = name.endsWith("gif") ? ",split[a][b];[a]palettegen[p];[b][p]paletteuse" : "";
      const src = `color=0xe02818:s=640x360:r=1:d=1,format=gbrp${own}`;
      run("-f", "lavfi", "-i", src, "-frames:v", "1", at(name));
      for (const by of [undefined, grade]) {
        const got = seen(await still(at("home"), at(name), 0, W, by));
        expect([name, got, off(got, [red, red, red, red]) <= 4]).toEqual([name, got, true]);
      }
    }
  });
});
