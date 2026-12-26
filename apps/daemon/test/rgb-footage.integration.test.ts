import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { render } from "../src/render/cut.ts";
import { proxied } from "../src/render/proxy.ts";

const BARS = [
  [255, 0, 0],
  [0, 255, 0],
  [0, 0, 255],
  [200, 120, 40],
  [128, 128, 128],
  [255, 255, 255],
];
/** What screen recorders and graphics programs write: the encoder, pixels and file. */
const KINDS = {
  png: ["png", "rgb24", "mov"],
  animation: ["qtrle", "rgb24", "mov"],
  h264: ["libx264rgb", "rgb24", "mp4"],
  ffv1: ["ffv1", "gbrp10le", "mkv"],
} as const;
const MODES = { final: {}, draft: { draft: true, kind: "draft" }, cached: { cache: true } };
const TAGS = { "709": "bt709", "601": "smpte170m", none: "unknown" };

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("RGB footage (#1248)", () => {
  let dir = "";
  let count = 0;
  const at = (name: string) => join(dir, name);
  const run = (...cmd: string[]) => {
    const p = Bun.spawnSync(cmd);
    if (p.exitCode !== 0) throw new Error(p.stderr.toString());
    return p.stdout;
  };
  const ffmpeg = (...args: string[]) => run("ffmpeg", "-nostdin", "-v", "error", "-y", ...args);
  const file = (kind: keyof typeof KINDS) => at(`${kind}.${KINDS[kind][2]}`);
  const tagOf = (path: string) => {
    const show = ["-select_streams", "v:0", "-show_entries", "stream=color_space"];
    return run("ffprobe", "-v", "error", ...show, "-of", "csv=p=0", path)
      .toString()
      .trim();
  };
  /** How far the middle of each bar of frame `n` is from its colour at most, by the file's own tag. */
  const off = (path: string, n: number) => {
    const m = tagOf(path) === "smpte170m" ? "smpte170m" : "bt709";
    const vf = `select='eq(n,${n})',scale=192:108:flags=area:in_color_matrix=${m},format=rgb24`;
    const rgb = ffmpeg("-i", path, "-vf", vf, "-frames:v", "1", "-f", "rawvideo", "-");
    const far = BARS.map((want, i) => {
      const px = (54 * 192 + i * 32 + 16) * 3;
      return Math.max(...want.map((v, k) => Math.abs(v - (rgb[px + k] as number))));
    });
    return Math.max(...far);
  };

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mb-rgb-"));
    const make = (size: string, vf: string, ...args: string[]) => {
      const [w = 0, h = 0] = size.split("x").map(Number);
      const bars = BARS.map(([r, g, b], i) => {
        const hex = [r, g, b].map((v) => (v as number).toString(16).padStart(2, "0")).join("");
        return `drawbox=x=${(i * w) / 6}:w=${w / 6}:h=${h}:t=fill:c=0x${hex}`;
      });
      const src = `color=black:s=${size}:r=30:d=1,format=gbrp,${bars.join(",")}${vf}`;
      ffmpeg("-f", "lavfi", "-i", src, ...args);
    };
    for (const [kind, [codec, pix]] of Object.entries(KINDS)) {
      make("960x540", "", "-c:v", codec, "-pix_fmt", pix, file(kind as keyof typeof KINDS));
    }
    make("2160x1216", "", "-c:v", "png", "-pix_fmt", "rgb24", at("big.mov"));
    for (const [name, tag] of Object.entries(TAGS)) {
      const m = tag === "smpte170m" ? tag : "bt709";
      const vf = `,scale=out_color_matrix=${m}:out_range=tv,format=yuv420p,setparams=colorspace=${tag}`;
      make("960x540", vf, "-c:v", "libx264", "-crf", "10", "-g", "6", at(`${name}.mp4`));
    }
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  test.each(Object.keys(KINDS) as (keyof typeof KINDS)[])(
    "%s alone keeps its colours, tagged BT.709",
    async (kind) => {
      for (const [mode, how] of Object.entries(MODES)) {
        for (const effects of [[], [{ name: "blur", radius: 1 }]]) {
          const out = at(`alone-${count++}.mp4`);
          await render(file(kind), [{ from: 0, to: 0.5, effects }], { ...how, out });
          const far = off(out, 7);
          expect([mode, effects.length, far <= 3 || far]).toEqual([mode, effects.length, true]);
          expect(tagOf(out)).toBe("bt709");
        }
      }
    },
    60_000,
  );

  test("a draft from a proxy keeps them too", async () => {
    const clips = await proxied([{ path: at("big.mov"), from: 0, to: 0.5 }]);
    const path = clips[0]?.path as string;
    expect(path).not.toBe(at("big.mov"));
    const out = at("proxy.mp4");
    await render(path, clips, { ...MODES.draft, out });
    expect(off(out, 7)).toBeLessThanOrEqual(3);
    expect(tagOf(out)).toBe("bt709");
  }, 60_000);

  test("beside ordinary footage, before or after it, both keep theirs", async () => {
    const wrong: string[] = [];
    for (const name of Object.keys(TAGS)) {
      for (const [mode, how] of Object.entries(MODES)) {
        for (const files of [
          [file("png"), at(`${name}.mp4`)],
          [at(`${name}.mp4`), file("animation")],
        ]) {
          const out = at(`beside-${count++}.mp4`);
          // An effect, so the cached render is made of segments.
          const effects = mode === "cached" ? [{ name: "blur", radius: 1 }] : [];
          const clips = files.map((path) => ({ path, from: 0, to: 0.5, effects }));
          await render(files[0] as string, clips, { ...how, out });
          const far = [off(out, 7), off(out, 22)];
          if (Math.max(...far) > 3)
            wrong.push(`${mode} ${files.map((f) => f.slice(dir.length + 1))} ${far} ${tagOf(out)}`);
        }
      }
    }
    expect(wrong).toEqual([]);
  }, 120_000);

  test("a BT.709 clip from keyframe to keyframe is still copied before one, which keeps its colours", async () => {
    const moving = at("moving.mp4");
    const vf =
      "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=colorspace=bt709";
    const src = ["-f", "lavfi", "-i", "testsrc2=s=960x540:r=30:d=3", "-vf", vf];
    ffmpeg(...src, "-c:v", "libx264", "-g", "30", "-sc_threshold", "0", "-bf", "0", moving);
    const out = at("copied.mp4");
    const clips = [
      { path: moving, from: 0, to: 2 },
      { path: file("png"), from: 0, to: 0.5 },
    ];
    await render(moving, clips, { out });
    const pixels = (path: string) =>
      ffmpeg("-i", path, "-vf", "select='eq(n,40)'", "-frames:v", "1", "-f", "rawvideo", "-");
    expect(pixels(out).equals(pixels(moving))).toBe(true);
    expect(off(out, 67)).toBeLessThanOrEqual(3);
    expect(tagOf(out)).toBe("bt709");
  }, 60_000);
});
