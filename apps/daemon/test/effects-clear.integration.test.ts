import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Effect } from "../src/effects/catalog.ts";
import { render } from "../src/render/cut.ts";
import { read } from "../src/render/insert.ts";
import { BLENDS } from "../src/render/types.ts";

const [W, H] = [320, 180];
/** The subject: a tan box with soft edges, 160x100 in the middle. */
const EDGE = `clip((44-max(abs(X-${W / 2})-36,abs(Y-${H / 2})-6))/8,0,1)`;
const TAN = [200, 150, 100];
type Shot = (x: number, y: number) => number[];

// An insert's see-through area through the effects after it, and crop's place, read off real renders.
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("effects on a see-through insert", () => {
  let dir = "";
  const at = (name: string) => join(dir, name);
  const ffmpeg = (...args: string[]) => {
    const p = Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", "-y", ...args]);
    if (p.exitCode !== 0) throw new Error(p.stderr.toString());
    return p.stdout;
  };
  const made = (source: string, ...rest: string[]) => ffmpeg("-f", "lavfi", "-i", source, ...rest);
  const x264 = ["-c:v", "libx264", "-crf", "4", "-pix_fmt", "yuv420p"];
  const prores = ["-c:v", "prores_ks", "-profile:v", "4444", "-pix_fmt", "yuva444p10le"];

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mb-clear-"));
    const flat = (colour: string, s = `${W}x${H}`) => `color=c=${colour}:s=${s}:r=30:d=0.4`;
    for (const s of [`${W}x${H}`, `${H}x${W}`]) made(flat("blue", s), ...x264, at(`blue-${s}.mp4`));
    made(
      `${flat("0x00ff00")},format=rgb24,drawbox=x=80:y=40:w=160:h=100:color=0xC89664:t=fill`,
      ...x264,
      at("green.mp4"),
    );
    // Hidden colours are black, as most programs write them: any that show make a dark line.
    const shown = TAN.map((c, i) => `${"rgb"[i]}='${c}*gt(${EDGE},0)'`).join(":");
    const soft = `${flat("black")},format=rgba,geq=${shown}:a='255*${EDGE}'`;
    made(soft.replace(`255*${EDGE}`, `255*gt(${EDGE},0)`), "-frames:v", "1", at("logo.png"));
    made(`${soft},format=rgb24`, "-frames:v", "1", at("solid.png"));
    made(soft, ...prores, at("clip.mov"));
    // A subject that shakes, with the detail stabilize needs to see it by.
    const shaken = (w: number, h: number) =>
      `testsrc2=s=${w + 24}x${h + 24}:r=30:d=0.4,crop=${w}:${h}:x='12+6*sin(n*1.3)':y='12+5*cos(n*1.7)'`;
    made(shaken(W, H), ...x264, at("shaken.mp4"));
    // Half of it a green screen, with a red strip down the subject's edge. The rest is grey, so
    // the key takes only the screen. It all shakes together.
    const box = (x: number, w: number, c: string) =>
      `drawbox=x=${x}:y=0:w=${w}:h=${H + 24}:color=${c}:t=fill`;
    const [detail, shake] = shaken(W, H).split(",crop=") as [string, string];
    made(
      `${detail},hue=s=0,format=rgb24,${box(0, 160, "0x00ff00")},${box(160, 16, "red")},crop=${shake}`,
      ...x264,
      at("half.mp4"),
    );
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  let count = 0;
  /** The last frame of `insert` over blue, through `effects`, as a function giving a pixel. */
  const over = async (
    insert: string,
    effects: Effect[],
    size = `${W}x${H}`,
    how = {},
  ): Promise<Shot> => {
    const out = at(`out-${count++}.mp4`);
    const [w = W] = size.split("x").map(Number);
    await render(at(`blue-${size}.mp4`), [{ from: 0, to: 0.4 }], {
      inserts: [{ path: at(insert), from: 0, to: 0.4, effects, ...how }],
      out,
    });
    const raw = ffmpeg(
      "-i",
      out,
      "-vf",
      // A grade labels the file BT.709, and without one it has no tag: read the same either way (#1080).
      "select='eq(n,9)',scale=in_color_matrix=bt709",
      "-frames:v",
      "1",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgb24",
      "-",
    );
    return (x, y) => [...raw.subarray((y * w + x) * 3, (y * w + x) * 3 + 3)];
  };
  const far = (a: number[], b: number[]) => Math.max(...a.map((v, i) => Math.abs(v - (b[i] ?? 0))));
  const key: Effect = { name: "chromakey", spill: 0 };
  const left = { shape: "rect", x: 0, y: 0, w: 0.5, h: 1 };
  const all: Record<string, Effect> = {
    grade: { name: "grade", exposure: 0.3 },
    "grade with a glow": { name: "grade", bloom: 0.6, bloomThreshold: 0.4, sharpen: 1 },
    color: { name: "color", exposure: 0.3, contrast: 1.1 },
    vignette: { name: "vignette" },
    sharpen: { name: "sharpen", amount: 1.5 },
    blur: { name: "blur", radius: 3 },
    crop: { name: "crop", left: 0.1 },
    reverse: { name: "reverse" },
    freeze: { name: "freeze" },
    "a key": { name: "chromakey", color: "#ff00ff" },
    "a masked grade": { name: "grade", exposure: 0.3, mask: left },
    "a masked blur": { name: "blur", radius: 3, mask: left },
    "a masked key": { name: "chromakey", color: "#ff00ff", mask: left },
  };

  for (const [name, effect] of Object.entries(all)) {
    test(`${name} keeps what's see-through, with no line round the subject (#887)`, async () => {
      for (const [insert, before] of [
        ["green.mp4", [key]],
        ["logo.png", []],
        ["clip.mov", []],
      ] as const) {
        const shot = await over(insert, [...before, effect]);
        const plain = await over(insert, [...before]);
        const [blue, inside] = [plain(10, 90), shot(130, 90)];
        for (const [x, y] of [
          [10, 90],
          [60, 90],
          [310, 90],
          [160, 10],
          [160, 170],
        ] as const) {
          expect(far(shot(x, y), blue)).toBeLessThan(6);
        }
        expect(far(inside, blue)).toBeGreaterThan(80);
        // Across both edges each colour stays between the cut's and the subject's, but for the noise
        // of the encoding and the key: a line would leave them.
        for (let x = 60; x < 130; x++) {
          for (const px of [shot(x, 90), shot(W - 1 - x, 90)]) {
            px.forEach((v, c) => {
              const ends = [blue[c] ?? 0, inside[c] ?? 0];
              expect(v).toBeGreaterThan(Math.min(...ends) - 26);
              expect(v).toBeLessThan(Math.max(...ends) + 24);
            });
          }
        }
        // A soft edge is still soft: half way up it, neither.
        if (insert === "clip.mov") {
          expect(far(shot(84, 90), blue)).toBeGreaterThan(20);
          expect(far(shot(84, 90), inside)).toBeGreaterThan(20);
        }
      }
    }, 60_000);
  }

  test("a grade gives a see-through insert the colours it gives a solid one (#887)", async () => {
    // Red, green, blue and skin, which a wrong YUV matrix moves by up to 39.
    const bars = ["red", "lime", "blue", "0xF0C0A0"].map(
      (c, i) => `drawbox=x=${i * 80}:y=0:w=80:h=${H}:color=${c}:t=fill`,
    );
    const drawn = `color=black:s=${W}x${H}:r=30:d=0.4,format=rgb24,${bars.join(",")}`;
    const yuv = (matrix: string, format: string, tag = matrix) =>
      `scale=out_color_matrix=${matrix}:out_range=tv,format=${format},setparams=colorspace=${tag}:range=tv`;
    const video = (name: string, how: string) =>
      made(`${drawn},${how}`, "-c:v", "ffv1", at(`${name}.mkv`));
    for (const [name, format] of [
      ["bars", "rgb24"],
      ["bars-clear", "rgba"],
    ] as const) {
      made(`${drawn},format=${format}`, "-frames:v", "1", at(`${name}.png`));
    }
    video("bars", yuv("bt709", "yuv444p"));
    made(`${drawn},format=rgba,${yuv("bt709", "yuva444p10le")}`, ...prores, at("bars-clear.mov"));
    for (const [name, matrix, tag] of [
      ["untagged", "bt709", "unknown"],
      ["sd", "smpte170m", "smpte170m"],
    ] as const) {
      video(name, yuv(matrix, "yuv444p", tag));
      video(`${name}-clear`, yuv(matrix, "yuva444p", tag));
    }
    const none: Effect = { name: "chromakey", color: "#ff00ff", spill: 0, similarity: 0.02 };
    const off: string[] = [];
    for (const [clear, solid, before] of [
      ["bars-clear.png", "bars.png", []],
      ["bars-clear.mov", "bars.mkv", []],
      ["untagged-clear.mkv", "untagged.mkv", []],
      ["sd-clear.mkv", "sd.mkv", []],
      // A key makes what follows it see-through, and here takes nothing.
      ["bars.png", "bars.png", [none]],
      ["bars.mkv", "bars.mkv", [none]],
      ["untagged.mkv", "untagged.mkv", [none]],
      ["sd.mkv", "sd.mkv", [none]],
      ["bars-clear.png", "bars.png", [{ name: "blur", radius: 1 }]],
    ] as [string, string, Effect[]][]) {
      for (const how of [{ exposure: 0.3 }, { exposure: 0.1, bloom: 0.01, bloomThreshold: 1 }]) {
        const grade = { name: "grade", ...how };
        const [a, b] = [await over(clear, [...before, grade]), await over(solid, [grade])];
        for (const x of [40, 120, 200, 280]) {
          const by = far(a(x, 90), b(x, 90));
          if (by > 6) off.push(`${clear} ${before.length} ${JSON.stringify(how)} at ${x}: ${by}`);
        }
      }
    }
    expect(off).toEqual([]);
  }, 60_000);

  test("a grade leaves no row of the subject black (#887)", async () => {
    // Tall enough that ffmpeg converts it on several threads, which is where it lost rows.
    const [w, h] = [640, 360];
    const flat = (colour: string) => `color=c=${colour}:s=${w}x${h}:r=30:d=0.4`;
    made(flat("blue"), ...x264, at(`blue-${w}x${h}.mp4`));
    const box = `${flat("black")},format=rgba,geq=r=200:g=150:b=100:a='255*between(X,80,559)'`;
    made(box, "-frames:v", "1", at("tall.png"));
    // Through rgba64, since ffmpeg makes rgba black on its way to gbrap16.
    made(`${box},format=rgba64le,format=gbrap16le`, "-c:v", "ffv1", at("deep.mkv"));
    const lost: string[] = [];
    for (const insert of ["tall.png", "deep.mkv"]) {
      for (const how of [
        { exposure: 0.3 },
        { bloom: 0.6 },
        { halation: 0.6 },
        { diffusion: 0.6 },
        { sharpen: 1 },
      ]) {
        const shot = await over(insert, [{ name: "grade", ...how }], `${w}x${h}`);
        for (let y = 0; y < h; y++) {
          if ((shot(320, y)[0] ?? 0) < 150) lost.push(`${insert} ${JSON.stringify(how)} row ${y}`);
        }
      }
    }
    expect(lost).toEqual([]);
  }, 60_000);

  test("a blend mode leaves the picture alone where the insert is see-through (#907)", async () => {
    const bare = (await over("logo.png", []))(10, 90);
    for (const blend of BLENDS.filter((b) => b !== "normal")) {
      for (const insert of ["logo.png", "clip.mov"]) {
        const shot = await over(insert, [], undefined, { blend });
        const solid = await over("solid.png", [], undefined, { blend });
        const what = `${blend} ${insert}`;
        // Beside the subject and above it, then its middle, blended as it would be with no clear part.
        expect([what, far(shot(10, 90), bare) < 6, far(shot(160, 8), bare) < 6]).toEqual([
          ...[what, true, true],
        ]);
        expect([what, far(shot(160, 90), solid(160, 90)) < 8]).toEqual([what, true]);
      }
    }
    // Half see-through is half blended.
    made(
      `color=black:s=${W}x${H}:d=0.1,format=rgba,colorchannelmixer=aa=0.5`,
      "-frames:v",
      "1",
      at("half.png"),
    );
    const half = await over("half.png", [], undefined, { blend: "multiply" });
    expect(
      far(
        half(160, 90),
        bare.map((v) => v / 2),
      ),
    ).toBeLessThan(8);
  }, 120_000);

  test("effects on a blended insert put no band round the subject (#887)", async () => {
    for (const effect of [
      { name: "blur", radius: 3 },
      { name: "sharpen", amount: 1.5 },
      { name: "stabilize" },
      { name: "grade", bloom: 0.6, bloomThreshold: 0.4 },
      { name: "blur", radius: 3, mask: left },
    ] as Effect[]) {
      // Its hidden colours are black, which would come out darker than the subject does.
      const shot = await over("logo.png", [effect], undefined, { blend: "multiply" });
      let darkest = 255;
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) darkest = Math.min(darkest, shot(x, y)[2] ?? 0);
      }
      const subject = shot(160, 90)[2] ?? 0;
      expect([effect.name, darkest > subject - 16, darkest]).toEqual([effect.name, true, darkest]);
    }
  }, 60_000);

  test("a blended insert changes neither the video's colour tag nor its length (#907)", async () => {
    const tag = ["-vf", "setparams=colorspace=bt709", "-colorspace", "bt709"];
    made(`color=blue:s=${W}x${H}:r=30:d=0.4`, ...tag, ...x264, at("tagged.mp4"));
    made(`color=gray:s=${W}x${H}:r=30:d=0.4`, ...x264, at("solid.mp4"));
    // Neither has a tag, and both outlast the part of the video they're laid on.
    // clip.mov is see-through and solid.mp4 isn't, so each takes its own path (#1230).
    for (const insert of ["clip.mov", "solid.mp4"]) {
      const out = at(`tagged-${insert}.mp4`);
      await render(at("tagged.mp4"), [{ from: 0, to: 0.4, effects: [{ name: "vignette" }] }], {
        inserts: [{ path: at(insert), from: 0.2, to: 0.4, blend: "multiply" }],
        out,
      });
      const show = "stream=color_space,nb_read_frames";
      const said = Bun.spawnSync([
        ...["ffprobe", "-v", "error", "-select_streams", "v", "-count_frames"],
        ...["-show_entries", show, "-of", "csv=p=0", out],
      ]);
      expect([insert, said.stdout.toString().trim()]).toEqual([insert, "bt709,12"]);
    }
  }, 60_000);

  test("only a blended insert that can be see-through is read as one (#1230)", async () => {
    const clear = async (insert: string, how: object = { blend: "multiply" }) =>
      !!(await read({ path: at(insert), from: 0, to: 1, ...how }, true)).clear;
    expect([await clear("logo.png"), await clear("clip.mov")]).toEqual([true, true]);
    expect([await clear("solid.png"), await clear("blue-320x180.mp4")]).toEqual([false, false]);
    expect(await clear("logo.png", {})).toBe(false);
    // Nothing else is said of a still for its blend alone.
    const still = { path: at("solid.png"), from: 0, to: 1, blend: "screen" as const };
    expect(await read(still, true)).toEqual({ ...still, still: true });
  });

  test("a masked effect on a short clip plays it once, as without the mask (#1071)", async () => {
    // A white bar, 20 pixels further on each frame: where it is says which frame is shown.
    const bar = (hidden: string) =>
      `color=c=black:s=${W}x${H}:r=30:d=0.2,format=rgba,geq=r=255:g=255:b=255:a='255*between(X,20*N,20*N+19)'${hidden}`;
    made(bar(""), ...prores, at("bar.mov"));
    made(bar(",premultiply=inplace=1,format=rgb24"), ...x264, at("bar.mp4"));
    /** Each frame's bar, by its place, or "" where the picture under the insert shows. */
    const shown = async (insert: string, mask?: object) => {
      const out = at(`out-${count++}.mp4`);
      const effects = [{ name: "grade", exposure: 0.1, ...(mask && { mask }) }];
      await render(at(`blue-${W}x${H}.mp4`), [{ from: 0, to: 0.4 }], {
        inserts: [{ path: at(insert), from: 0, to: 0.4, effects }],
        out,
      });
      const raw = ffmpeg("-i", out, "-f", "rawvideo", "-pix_fmt", "rgb24", "-");
      return [...Array(raw.length / (W * H * 3)).keys()].map((n) => {
        const row = raw.subarray((n * H + 150) * W * 3, (n * H + 151) * W * 3);
        const x = [...Array(W).keys()].findIndex((i) => (row[i * 3] ?? 0) > 150);
        return x < 0 ? "" : Math.round(x / 20);
      });
    };
    const top = { shape: "rect", x: 0, y: 0, w: 1, h: 0.5 };
    const path = [
      { at: 0, x: 0, y: 0 },
      { at: 0.4, x: 0, y: 0.2 },
    ];
    for (const insert of ["bar.mov", "bar.mp4"]) {
      const plain = await shown(insert);
      expect(plain).toEqual([0, 1, 2, 3, 4, 5, "", "", "", "", "", ""]);
      for (const mask of [
        top,
        { ...top, end: { ...top, y: 0.2 } },
        { shape: "rect", w: 1, h: 0.5, path },
      ]) {
        expect(await shown(insert, mask)).toEqual(plain);
      }
    }
  }, 60_000);

  test("stabilize moves what's see-through with the picture (#887)", async () => {
    const steady = await over("half.mp4", [key, { name: "stabilize" }]);
    const blue = (await over("logo.png", []))(10, 90);
    for (let y = 20; y < 160; y += 10) {
      const row = [...Array(W).keys()].map((x) => steady(x, y));
      const red = row.flatMap(([r = 0, g = 0, b = 0], x) =>
        r > 150 && g < 90 && b < 90 ? [x] : [],
      );
      const [first = 0, last = 0] = [red[0], red.at(-1)];
      // The strip is whole, 16 pixels zoomed in 5%, and the hole comes right up to it.
      expect(last - first).toBeGreaterThan(11);
      expect(last - first).toBeLessThan(20);
      for (const px of row.slice(0, first - 4)) expect(far(px, blue)).toBeLessThan(24);
    }
  }, 60_000);

  test("an effect before or after the key leaves the same area see-through (#887)", async () => {
    const [a, b] = [
      await over("green.mp4", [key, all.grade as Effect]),
      await over("green.mp4", [all.grade as Effect, key]),
    ];
    for (const [x, y] of [
      [10, 90],
      [160, 90],
      [160, 10],
      [100, 60],
    ] as const) {
      expect(far(a(x, y), b(x, y))).toBeLessThan(12);
    }
  }, 60_000);

  for (const size of [`${W}x${H}`, `${H}x${W}`]) {
    test(`crop leaves the picture where it was at ${size} (#889)`, async () => {
      const [w, h] = size.split("x").map(Number) as [number, number];
      const whole = await over("shaken.mp4", [], size);
      const blue = (await over("logo.png", [{ name: "crop", left: 0.5, right: 0.5 }], size))(2, 2);
      for (const cut of [
        { top: 0.125 },
        { bottom: 0.1 },
        { left: 0.125 },
        { right: 0.1 },
        { top: 0.125, left: 0.025, right: 0.375, bottom: 0.1 },
      ] as Record<string, number>[]) {
        const shot = await over("shaken.mp4", [{ name: "crop", ...cut }], size);
        const [l, r, t, b] = ["left", "right", "top", "bottom"].map((k) => cut[k] ?? 0) as [
          number,
          number,
          number,
          number,
        ];
        let wrong = 0;
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const inset = Math.min(
              x + 0.5 - w * l,
              w * (1 - r) - x - 0.5,
              y + 0.5 - h * t,
              h * (1 - b) - y - 0.5,
            );
            // The cut lands on even pixels, and yuv420p shares a colour between two.
            if (Math.abs(inset) < 4 && ![0, w - 1].includes(x) && ![0, h - 1].includes(y)) continue;
            if (Math.abs(inset) < 4 && (inset < 0 || l + r + t + b > 0.5)) continue;
            if (far(shot(x, y), inset > 0 ? whole(x, y) : blue) > 60) wrong++;
          }
        }
        expect(wrong / (w * h)).toBeLessThan(0.002);
      }
    }, 60_000);
  }
});
