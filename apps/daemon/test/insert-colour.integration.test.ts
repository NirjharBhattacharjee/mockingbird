import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GRADE_DEFAULTS } from "@mockingbird/grade";
import { graded } from "@mockingbird/grade/bake";
import type { Effect } from "../src/effects/catalog.ts";
import { render } from "../src/render/cut.ts";
import { still } from "../src/workspace/stills.ts";

const [W, H] = [400, 180];
/** Five bars, 80 wide: what a wrong YUV matrix shifts most, a skin tone and a grey. */
const BARS = ["0xFF0000", "0x00FF00", "0x0000FF", "0xF0C0A0", "0x808080"];
const grade: Effect = { name: "grade", exposure: 0.3 };
const all = { shape: "rect", x: 0, y: 0, w: 1, h: 1 };

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("how a file's own colours are read", () => {
  let dir = "";
  const at = (name: string) => join(dir, name);
  const run = (cmd: string[], env?: Record<string, string | undefined>) => {
    const p = Bun.spawnSync(cmd, env && { env });
    if (p.exitCode !== 0) throw new Error(p.stderr.toString());
    return p.stdout;
  };
  const ffmpeg = (...args: string[]) => run(["ffmpeg", "-nostdin", "-v", "error", "-y", ...args]);
  const made = (source: string, ...rest: string[]) => ffmpeg("-f", "lavfi", "-i", source, ...rest);

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mb-colour-"));
    const flat = (c: string) => `color=c=${c}:s=${W}x${H}:r=30:d=0.4,format=rgb24`;
    const bars = BARS.map((c, i) => `drawbox=x=${i * 80}:y=0:w=80:h=${H}:color=${c}:t=fill`);
    /** A file in the YUV matrix `m`, tagged `tag`. */
    const yuv = (source: string, name: string, m: string, tag: string) => {
      const tags = `colorspace=${tag}:color_primaries=${tag}:color_trc=${tag}:range=tv`;
      const vf = `scale=out_color_matrix=${m}:out_range=tv,format=yuv444p,setparams=${tags}`;
      made(source, "-vf", vf, "-c:v", "libx264", "-qp", "0", at(name));
    };
    for (const [name, m, tag] of [
      ["709", "bt709", "bt709"],
      ["601", "smpte170m", "smpte170m"],
      ["none", "bt709", "unknown"],
    ] as const) {
      yuv(flat("0x303030"), `grey-${name}.mp4`, m, tag);
      yuv(`${flat("black")},${bars}`, `bars-${name}.mp4`, m, tag);
    }
    const screen = `${flat("0x20B030")},drawbox=x=160:y=0:w=80:h=${H}:color=0xF0C0A0:t=fill`;
    yuv(screen, "screen.mp4", "smpte170m", "smpte170m");
    made(`${flat("black")},${bars}`, "-frames:v", "1", at("bars.png"));
    ffmpeg("-i", at("bars.png"), "-pix_fmt", "yuvj444p", "-q:v", "1", at("bars.jpg"));
    const hlg = "color_trc=arib-std-b67:color_primaries=bt2020:colorspace=bt2020nc:range=tv";
    const vf = `scale=out_color_matrix=bt2020,format=yuv420p10le,setparams=${hlg}`;
    made(flat("0x808080"), "-vf", vf, "-c:v", "ffv1", at("hlg.mkv"));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  type Shot = (x: number, y?: number) => number[];
  /** Frame `n` of the video or picture `file`, read by its own tags. */
  const shot = (file: string, n = 5): Shot => {
    const tag = ["-show_entries", "stream=color_space", "-of", "csv=p=0", file];
    const matrix = run(["ffprobe", "-v", "error", ...tag])
      .toString()
      .trim();
    const m = /smpte170m|bt470bg/.test(matrix) ? "smpte170m" : "bt709";
    const vf = `select='eq(n,${n})',scale=in_color_matrix=${m},format=rgb24`;
    const raw = ffmpeg(
      ...["-i", file, "-vf", vf, "-frames:v", "1"],
      ...["-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
    );
    return (x, y = 90) => [...raw.subarray((y * W + x) * 3, (y * W + x) * 3 + 3)];
  };
  let count = 0;
  const on = async (main: string, insert: string | undefined, effects: Effect[]) => {
    const out = at(`out-${count++}.mp4`);
    const said = await render(at(main), [{ from: 0, to: 0.4, ...(!insert && { effects }) }], {
      ...(insert && { inserts: [{ path: at(insert), from: 0, to: 0.4, effects }] }),
      out,
    });
    return { said, shot: shot(out) };
  };
  const bars = (s: Shot) => BARS.map((_, i) => s(i * 80 + 40));
  const far = (a: number[], b: number[]) => Math.max(...a.map((v, i) => Math.abs(v - (b[i] ?? 0))));
  const near = (got: Shot, want: Shot) => {
    const off = bars(got).map((c, i) => far(c, bars(want)[i] ?? []));
    expect([Math.max(...off) <= 6, off, bars(got)]).toEqual([true, off, bars(got)]);
  };

  const ways: Record<string, Effect[]> = {
    "a grade": [grade],
    "a masked grade": [{ ...grade, mask: all }],
    "sharpen, then a grade": [{ name: "sharpen", amount: 0 }, grade],
    "a grade, and one more in a mask": [grade, { name: "grade", mask: all }],
    "a masked blur, then a grade": [{ name: "blur", radius: 1, mask: all }, grade],
  };
  for (const [way, effects] of Object.entries(ways)) {
    test(`${way} gives an insert the colours a plain grade does, whatever the clip under it says (#1080)`, async () => {
      const { shot: want } = await on("grey-709.mp4", "bars.png", [grade]);
      expect(far(want(40), [255, 0, 0])).toBeLessThan(4); // a graded red is red
      for (const main of ["grey-709.mp4", "grey-none.mp4", "grey-601.mp4"]) {
        for (const insert of ["bars.png", "bars.jpg", "bars-709.mp4", "bars-601.mp4"]) {
          near((await on(main, insert, effects)).shot, want);
        }
      }
    }, 120_000);

    test(`${way} on a clip reads its colours by its tag (#1080)`, async () => {
      const { shot: want } = await on("bars-709.mp4", undefined, [grade]);
      for (const main of ["bars-601.mp4", "bars-none.mp4"]) {
        near((await on(main, undefined, effects)).shot, want);
      }
    }, 60_000);
  }

  test("a keyed BT.601 green screen is still keyed, and graded from its real colours (#1080)", async () => {
    const key = { name: "chromakey", color: "#20B030", similarity: 0.03, blend: 0, spill: 0 };
    const { shot: want } = await on("grey-709.mp4", "bars.png", [grade]);
    for (const mask of [undefined, all]) {
      const { shot: got } = await on("grey-709.mp4", "screen.mp4", [key, { ...grade, mask }]);
      expect(far(got(40), [48, 48, 48])).toBeLessThan(4);
      expect(far(got(200), want(280))).toBeLessThan(7);
    }
  }, 60_000);

  test("clips beside a graded one, and BT.601 beside HDR, keep their colours (#1080)", async () => {
    const want = shot(at("bars-709.mp4"));
    for (const [first, second, effects] of [
      ["bars-none.mp4", "bars-709.mp4", [{ ...grade, exposure: 0.001 }]],
      ["bars-601.mp4", "bars-709.mp4", [{ ...grade, exposure: 0.001 }]],
      ["bars-601.mp4", "hlg.mkv", undefined],
    ] as const) {
      const out = at(`out-${count++}.mp4`);
      const cut = { path: at(second), from: 0, to: 0.4, ...(effects && { effects: [...effects] }) };
      await render(at(first), [{ from: 0, to: 0.4 }, cut], { out });
      near(shot(out), want);
    }
  }, 60_000);

  test("a graded still of a BT.601 clip is the render's picture (#1080)", async () => {
    const { shot: want } = await on("bars-709.mp4", undefined, [grade]);
    const filter = graded({ ...GRADE_DEFAULTS, exposure: 0.3 }, undefined, { width: 600 });
    for (const name of ["bars-601.mp4", "bars-709.mp4"]) {
      const jpg = await still(at("home"), at(name), 0.1, W, filter);
      near(shot(jpg as string, 0), want);
    }
  });
});
