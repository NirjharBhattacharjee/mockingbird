import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
    // A tan box with nothing round it.
    const box = "between(X,120,279)*between(Y,40,139)";
    const clear = `color=c=0xC89664:s=${W}x${H}:r=30:d=0.4,format=rgba,geq=r=200:g=150:b=100:a='255*${box}'`;
    const vpx = [
      "-pix_fmt",
      "yuva420p",
      "-b:v",
      "2M",
      "-auto-alt-ref",
      "0",
      "-colorspace",
      "bt709",
    ];
    const as709 = ["-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuva420p"];
    made(clear, ...as709, "-c:v", "libvpx-vp9", ...vpx, at("vp9.webm"));
    made(clear, ...as709, "-c:v", "libvpx", ...vpx, at("vp8.webm"));
    ffmpeg("-i", at("vp9.webm"), "-c", "copy", at("vp9.mkv"));
    const red = clear.replace("r=200:g=150:b=100", "r=220:g=60:b=40");
    made(red, ...as709, "-c:v", "libvpx", ...vpx, at("red8.webm"));
    made(
      `${flat("black")},${bars}`,
      ...["-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p"],
      ...["-c:v", "libvpx-vp9", "-b:v", "2M", "-colorspace", "bt709", at("solid.webm")],
    );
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
    const vf = `select='eq(n,${n})',scale=${W}:${H}:in_color_matrix=${m},format=rgb24`;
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
  const near = (got: Shot, want: Shot, most = 6) => {
    const off = bars(got).map((c, i) => far(c, bars(want)[i] ?? []));
    expect(bars(got).map((c, i) => [c, (off[i] as number) <= most])).toEqual(
      bars(want).map((c, i) => [(off[i] as number) <= most ? (bars(got)[i] as number[]) : c, true]),
    );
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

  const bare = { from: 0, to: 0.4 };
  test.each([
    [1280, 720],
    [640, 480],
  ])(
    "a picture over an untagged %dx%d clip keeps its colours, and so does the clip (#1138)",
    async (w, h) => {
      const main = (tag: string) => at(`main-${w}-${tag}.mp4`);
      for (const [tag, m] of [
        ["none", "bt709"],
        ["bt709", "bt709"],
        ["smpte170m", "smpte170m"],
      ] as const) {
        const set = `colorspace=${tag === "none" ? "unknown" : tag}:range=tv`;
        const vf = `scale=out_color_matrix=${m}:out_range=tv,format=yuv420p,setparams=${set}`;
        made(`testsrc2=s=${w}x${h}:r=30:d=0.4`, "-vf", vf, "-crf", "10", main(tag));
      }
      /** The lower half of frame `n`, as the file has it: nothing is over it. */
      const own = (file: string, n: number, small: boolean) => {
        const half = `select='eq(n,${n})',${small ? "scale=iw/2:ih/2," : ""}crop=iw:ih/2:0:ih/2`;
        const yuv = ["-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "yuv420p", "-"];
        return ffmpeg("-i", file, "-vf", half, ...yuv);
      };
      const moved = (a: Uint8Array, b: Uint8Array) =>
        a.reduce((sum, v, i) => sum + Math.abs(v - (b[i] as number)), 0) / a.length;
      const top = { x: 0, y: 0, w: 1, h: 0.25 };
      for (const tags of [["none"], ["none", "bt709"], ["bt709", "none"], ["smpte170m", "none"]]) {
        for (const insert of ["bars.png", "bars-none.mp4"]) {
          for (const mode of [{}, { draft: true, kind: "draft" }, { cache: true }]) {
            const out = at(`over-${count++}.mp4`);
            const clips = tags.map((tag) => ({ path: main(tag), ...bare }));
            // One over each clip, so in the cache each clip is a segment of its own.
            const inserts = tags.map((_, i) => ({
              ...{ path: at(insert), box: top },
              ...{ from: i * 0.4, to: (i + 1) * 0.4 },
            }));
            await render(main(tags[0] as string), clips, { ...mode, inserts, out });
            const small = "draft" in mode;
            const [W, H] = small ? [w / 2, h / 2] : [w, h];
            const tag = tags[0] === "smpte170m" ? "smpte170m" : "bt709";
            for (const [i, from] of tags.entries()) {
              const n = i * 12 + 5;
              const vf = `select='eq(n,${n})',scale=in_color_matrix=${tag},format=rgb24`;
              const raw = ["-frames:v", "1", "-f", "rawvideo", "-"];
              const rgb = ffmpeg("-i", out, "-vf", vf, ...raw);
              const what = `${insert} over ${from} in ${tags} ${JSON.stringify(mode)}`;
              for (const [k, want] of [
                [0, [255, 0, 0]],
                [1, [0, 255, 0]],
                [2, [0, 0, 255]],
                [4, [128, 128, 128]],
              ] as const) {
                const px = (Math.round(H / 8) * W + Math.round((W * (k * 80 + 40)) / 400)) * 3;
                const got = [...rgb.subarray(px, px + 3)];
                expect([what, k, far(got, [...want]) <= 3 || got]).toEqual([what, k, true]);
              }
              const shift = moved(own(out, n, false), own(main(from), 5, small));
              expect([what, shift < 2 || shift]).toEqual([what, true]);
            }
          }
        }
      }
    },
    240_000,
  );

  test("an untagged video insert shows the same colours over any footage (#1225)", async () => {
    const plain = shot(at("bars-709.mp4"));
    const { shot: gradedWant } = await on("grey-709.mp4", "bars-709.mp4", [grade]);
    for (const [effects, want] of [
      [[], plain],
      [[grade], gradedWant],
    ] as const) {
      for (const main of ["grey-none.mp4", "grey-709.mp4", "grey-601.mp4", "hlg.mkv"]) {
        for (const mode of [{}, { draft: true, kind: "draft" as const }, { cache: true }]) {
          const out = at(`out-${count++}.mp4`);
          const inserts = [{ path: at("bars-none.mp4"), from: 0, to: 0.4, effects: [...effects] }];
          await render(at(main), [{ from: 0, to: 0.4 }], { ...mode, inserts, out });
          near(shot(out), want);
        }
      }
    }
  }, 180_000);

  const flatGrade: Effect = { ...grade, exposure: 0.001 };
  const half = { from: 0, to: 0.2 };
  const late = { from: 0.2, to: 0.4 };
  /** The render of `clips` and what's `over` them, at frame 2. */
  const cutOf = async (clips: Parameters<typeof render>[1], over: object = {}) => {
    const out = at(`out-${count++}.mp4`);
    await render(at("grey-none.mp4"), clips, { ...over, out });
    return shot(out, 2);
  };
  const plain = { path: "", ...half };
  test.each([
    ["a second insert", [bare], { effects: [flatGrade] }, {}],
    ["a layer", [bare], undefined, { adjust: [{ ...late, effects: [flatGrade] }] }],
    ["a layer over it", [bare], undefined, { adjust: [{ ...bare, effects: [flatGrade] }] }],
    ["the main clip", [{ ...bare, effects: [flatGrade] }], undefined, {}],
    ["another clip", [half, { ...late, effects: [flatGrade] }], undefined, {}],
    [
      "thirty clips",
      Array.from({ length: 30 }, () => ({ ...half, effects: [flatGrade] })),
      undefined,
      {},
    ],
  ] as const)(
    "an untagged insert keeps its colours with a grade on %s (#1080)",
    async (_, clips, second, more) => {
      const want = shot(at("bars-709.mp4"));
      const inserts = [
        { ...plain, path: at("bars-none.mp4") },
        ...(second ? [{ path: at("bars-none.mp4"), ...late, effects: [...second.effects] }] : []),
      ];
      // In one pass, and from cached segments, which are drawn by code of their own.
      for (const cache of [false, true]) {
        const cut = clips.map((c) => ({ ...c })) as Parameters<typeof render>[1];
        near(await cutOf(cut, { ...more, inserts, cache }), want);
      }
    },
    120_000,
  );

  test("log footage tagged BT.601 is read by its curve, whatever grades it after (#1080)", async () => {
    const log: Effect = { name: "grade", input: "slog3" };
    const path = at("bars-601.mp4");
    const clip = (...effects: Effect[]) => ({ path, ...bare, effects });
    const layer = (...effects: Effect[]) => ({ ...bare, effects });
    const want = await cutOf([clip(log)]);
    near(await cutOf([clip(log, flatGrade)]), want);
    near(await cutOf([clip(log)], { adjust: [layer(flatGrade)] }), want);
    const under = await cutOf([clip()], { adjust: [layer(log)] });
    near(under, want);
    // Converted again under each layer, and no darker for it.
    near(await cutOf([clip()], { adjust: [layer(log), layer(flatGrade)] }), under, 3);
    // The Rec.709 layer is over another clip.
    const two = [
      { path, ...half },
      { path, ...late },
    ];
    const adjust = [
      { ...late, effects: [flatGrade] },
      { ...half, effects: [log] },
    ];
    near(await cutOf(two, { adjust }), want);
    // Beside HDR, and as an insert.
    const hdr = { path: at("hlg.mkv"), ...half };
    near(
      await cutOf([clip(log), hdr], { adjust: [layer(flatGrade)] }),
      await cutOf([clip(log), hdr]),
    );
    const laid = (...effects: Effect[]) => cutOf([bare], { inserts: [{ path, ...bare, effects }] });
    near(await laid(log, flatGrade), await laid(log));
  }, 120_000);

  test("a graded still of a BT.601 clip is the render's picture (#1080)", async () => {
    const { shot: want } = await on("bars-709.mp4", undefined, [grade]);
    const filter = graded({ ...GRADE_DEFAULTS, exposure: 0.3 }, undefined, { width: 600 });
    for (const name of ["bars-601.mp4", "bars-709.mp4"]) {
      const jpg = await still(at("home"), at(name), 0.1, W, filter);
      near(shot(jpg as string, 0), want);
    }
  });

  const TAN = [200, 150, 100];
  const left = { shape: "rect", x: 0, y: 0, w: 0.5, h: 1 };
  for (const file of ["vp9.webm", "vp8.webm", "vp9.mkv"]) {
    test(`a see-through ${file} shows the picture behind it (#1083)`, async () => {
      for (const effects of [
        [],
        [grade],
        [{ ...grade, mask: left }],
        [{ name: "blur", radius: 1, mask: left }],
      ] as Effect[][]) {
        const { shot: got, said } = await on("grey-709.mp4", file, effects);
        const what = `${file} ${JSON.stringify(effects)}`;
        for (const x of [20, 380])
          expect([what, far(got(x), [48, 48, 48]) < 4]).toEqual([what, true]);
        // The subject's own colour, on its side the grade isn't on.
        const plain = effects[0]?.name === "grade" && !effects[0].mask;
        if (!plain) expect([what, far(got(260), TAN) < 8]).toEqual([what, true]);
        else expect(got(260)[0]).toBeGreaterThan(210);
        expect(said).not.toContain("see-through");
      }
    }, 60_000);
  }

  test("a see-through VP8 insert's colours are read by its tag, in one pass and from segments (#983)", async () => {
    const red = { path: at("red8.webm"), from: 0, to: 0.4 };
    for (const main of ["grey-709.mp4", "bars-601.mp4"]) {
      for (const [effects, cache] of [
        [[], false],
        [[], true],
        [[{ name: "grade", exposure: 0.001 }], false],
      ] as [Effect[], boolean][]) {
        const out = at(`out-${count++}.mp4`);
        await render(at(main), [{ ...bare }], { inserts: [{ ...red, effects }], cache, out });
        const got = shot(out)(200);
        const what = `${main} ${effects.length} ${cache} ${got}`;
        expect([what, far(got, [220, 60, 40]) < 7]).toEqual([what, true]);
      }
    }
  }, 60_000);

  test("a VP9 insert that isn't see-through is drawn as it was (#1083)", async () => {
    near((await on("grey-709.mp4", "solid.webm", [])).shot, shot(at("bars-709.mp4")));
  });

  // A shell script stands in for ffmpeg: Windows has none.
  test.skipIf(process.platform === "win32")(
    "an ffmpeg without libvpx still renders, and says the transparency was left out (#1083)",
    async () => {
      const bin = at("bin");
      mkdirSync(bin);
      const real = Bun.which("ffmpeg") as string;
      const script = `#!/bin/sh\ncase "$*" in *-decoders*) "${real}" "$@" | grep -v libvpx ;; *) exec "${real}" "$@" ;; esac\n`;
      writeFileSync(join(bin, "ffmpeg"), script);
      chmodSync(join(bin, "ffmpeg"), 0o755);
      const cut = join(import.meta.dir, "../src/render/cut.ts");
      const code = `const { render } = await import(${JSON.stringify(cut)});
        console.log(await render(${JSON.stringify(at("grey-709.mp4"))}, [{ from: 0, to: 0.4 }], {
          inserts: [{ path: ${JSON.stringify(at("vp9.webm"))}, from: 0, to: 0.4 }],
          out: ${JSON.stringify(at("without.mp4"))},
        }));`;
      const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
      const said = run([process.execPath, "-e", code], env).toString();
      expect(said).toContain('"vp9.webm" is see-through in places, which this ffmpeg can\'t read');
      const got = shot(at("without.mp4"));
      expect(far(got(200), TAN)).toBeLessThan(8);
      expect(got(20)).not.toEqual([48, 48, 48]);
    },
    60_000,
  );
});
