import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onClock } from "@mockingbird/audio";
import { catalog } from "../src/effects/catalog.ts";
import { checkEffects, effectFilters, pictureSteps } from "../src/effects/filters.ts";
import { maskSource, maskSteps } from "../src/effects/masks.ts";
import { measure } from "../src/inspect/scopes.ts";
import { num } from "../src/render/camera.ts";
import { renderGraph } from "../src/render/graph.ts";

test("effects are checked against the catalog", () => {
  expect(checkEffects([{ name: "color", exposure: 1 }], "fx")).toEqual([
    { name: "color", exposure: 1 },
  ]);
  expect(() => checkEffects([{ name: "glow" }], "fx")).toThrow("fx[0].name must be one of");
  expect(() => checkEffects([{ name: "color", exposure: 9 }], "fx")).toThrow("from -3 to 3");
  expect(() => checkEffects([{ name: "color", warmth: 1 }], "fx")).toThrow("has no warmth");
  expect(() => checkEffects([{ name: "lut" }], "fx")).toThrow("needs file");
  // interpolate's frames are made for the whole clip, so a mask would be ignored (#257).
  expect(() =>
    checkEffects([{ name: "interpolate", mask: { shape: "rect", w: 0.5, h: 0.5 } }], "fx"),
  ).toThrow("takes no mask");
  expect(() => checkEffects({ name: "color" }, "fx")).toThrow("must be a list");
});

test("each effect builds its filter, the picture's and the sound's apart, in order", () => {
  expect(
    effectFilters([
      { name: "color", exposure: 0.5, saturation: 1.2 },
      { name: "denoise", amount: 0.5, floor: -45 },
      { name: "vignette" },
      { name: "highpass" },
      { name: "lut", file: "/looks/teal:orange.cube" },
    ]),
  ).toEqual({
    video:
      "exposure=exposure=0.5,eq=contrast=1:saturation=1.2:gamma=1,vignette=angle=0.5027,lut3d=file=/looks/teal\\\\:orange.cube",
    audio: "afftdn=nr=26:nf=-45:tn=1,highpass=f=80",
  });
  // An apostrophe is escaped for the option and again for the graph; quoting broke it.
  expect(effectFilters([{ name: "lut", file: "/looks/O'Brien.cube" }]).video).toBe(
    "lut3d=file=/looks/O\\\\\\'Brien.cube",
  );
  // Defaults that change nothing add nothing.
  expect(effectFilters([{ name: "color" }])).toEqual({ video: "", audio: "" });
  expect(catalog()).toContain("denoise (audio)");
});

test("a clip's effects go after its framing, on its picture and its sound", () => {
  const graph = renderGraph(
    [{ from: 0, to: 2, effects: [{ name: "color", exposure: 1 }, { name: "highpass" }] }],
    { audio: true, size: "640x360", fps: 30 },
  );
  expect(graph).toContain(",trim=end_frame=60,exposure=exposure=1[v0]");
  expect(graph).toContain(
    `[0:a:0]${onClock(0)},asetpts=PTS-STARTPTS,highpass=f=80,apad=whole_dur=2,asetpts=N/SR/TB,atrim=duration=2[a0]`,
  );
});

test("scopes reads luma, clipping, saturation and skin off YUV 4:4:4 frames", () => {
  // One 2x2 frame: black, white, mid grey, and a skin tone (hue on the skin line).
  const w = 2;
  const h = 2;
  const y = [16, 235, 126, 140];
  const angle = (123 * Math.PI) / 180;
  const u = [128, 128, 128, Math.round(128 + 30 * Math.cos(angle))];
  const v = [128, 128, 128, Math.round(128 + 30 * Math.sin(angle))];
  const s = measure(Uint8Array.from([...y, ...u, ...v]), w, h);
  expect(s.frames).toBe(1);
  expect(s.crushed).toBe(0.25);
  expect(s.clipped).toBe(0.25);
  expect(s.luma).toBeCloseTo((0 + 1 + 110 / 219 + 124 / 219) / 4, 3);
  expect(s.skin).toBe(0.25);
  expect(Math.abs(s.skinOffset ?? 99)).toBeLessThan(2);
});

test("phase 2 entries build from the picture's size and length (#198)", () => {
  const ctx = { width: 1000, height: 500, length: 2, fps: 30 };
  expect(effectFilters([{ name: "chromakey", color: "#0000ff" }], ctx).video).toBe(
    "format=yuva420p,chromakey=color=0x0000ff:similarity=0.15:blend=0.05,despill=type=blue:green=0:blue=-1:mix=0.5",
  );
  expect(effectFilters([{ name: "crop", left: 0.1, top: 0.2 }], ctx).video).toBe(
    "format=yuva420p,crop=900:400:100:100,pad=1000:500:100:100:color=black@0",
  );
  expect(effectFilters([{ name: "freeze" }], ctx).video).toBe(
    "trim=end_frame=1,tpad=stop_mode=clone:stop_duration=2,trim=duration=2",
  );
  expect(effectFilters([{ name: "reverse" }], ctx)).toEqual({
    video: "reverse",
    audio: "areverse",
  });
  expect(effectFilters([{ name: "stabilize", strength: 1, zoom: 0.1 }], ctx).video).toBe(
    "deshake=rx=64:ry=64:edge=mirror,crop=900:450,scale=1000:500",
  );
  expect(() => checkEffects([{ name: "chromakey", color: "green" }], "fx")).toThrow(
    "a colour like",
  );
});

const sized = { width: 1000, height: 500, length: 2, fps: 30 };

test("crop's picture always fits where it's put, and only the cropped edges move (#889)", () => {
  for (const [width, height] of [
    [1920, 1080],
    [1080, 1920],
    [854, 480],
    [1366, 768],
  ] as const) {
    const crop = (given: Record<string, number>) => {
      const { video } = effectFilters([{ name: "crop", ...given }], { ...sized, width, height });
      return (video.match(/crop=(\d+):(\d+):(\d+):(\d+)/) ?? []).slice(1).map(Number);
    };
    for (let i = 0; i <= 20; i++) {
      for (let j = i ? 0 : 1; j <= 20; j++) {
        const [left, right] = [i / 40, j / 40];
        const [w = 0, , x = 0] = crop({ left, right });
        const [, h = 0, , y = 0] = crop({ top: left, bottom: right });
        for (const [size, from, kept] of [
          [width, x, w],
          [height, y, h],
        ] as const) {
          expect(from + kept).toBeLessThanOrEqual(size);
          expect(Math.abs(from - size * left)).toBeLessThanOrEqual(2);
          // Cut away whole, two pixels are still kept.
          const slack = left + right < 1 ? 2 : 3;
          expect(Math.abs(from + kept - size * (1 - right))).toBeLessThanOrEqual(slack);
          if (!left) expect(from).toBe(0);
          if (!right) expect(from + kept).toBe(size);
        }
      }
    }
  }
});

test("only an insert's see-through area is kept through its effects, and nothing else changes (#887)", () => {
  const steps = (effects: Parameters<typeof pictureSteps>[0], clear?: boolean) =>
    pictureSteps(effects, "[in]", "[out]", { ...sized, clear }, "i0").join(";");
  const [key, blur] = [{ name: "chromakey" }, { name: "blur" }];
  const masked = { ...blur, mask: { shape: "rect", w: 0.5 } };
  // A clip has nothing under it, and an insert with nothing see-through nothing to keep.
  for (const fx of [[blur], [masked], [blur, { name: "vignette" }]]) {
    expect(steps(fx, false)).toBe(steps(fx));
  }
  expect(steps([key, blur])).not.toContain("premultiply");
  expect(steps([key, blur], false)).toContain("premultiply");
  expect(steps([blur], true)).toContain("premultiply");
  expect(steps([key, masked], false)).toContain("maskedmerge");
});

test("stabilize crops in 5% unless told not to: without it deshake's mirrored edges show (#347)", () => {
  expect(effectFilters([{ name: "stabilize" }], sized).video).toBe(
    "deshake=rx=48:ry=48:edge=mirror,crop=950:476,scale=1000:500",
  );
  expect(effectFilters([{ name: "stabilize", zoom: 0 }], sized).video).toBe(
    "deshake=rx=48:ry=48:edge=mirror",
  );
});

test("compress takes attack and release, 10 and 150 ms as before, and denoise's amount maps to 12-40 dB (#347)", () => {
  expect(effectFilters([{ name: "compress" }]).audio).toBe(
    "acompressor=threshold=0.0631:ratio=3:attack=10:release=150",
  );
  expect(effectFilters([{ name: "compress", attack: 2, release: 400 }]).audio).toBe(
    "acompressor=threshold=0.0631:ratio=3:attack=2:release=400",
  );
  expect(() => checkEffects([{ name: "compress", attack: 500 }], "fx")).toThrow("attack");
  expect(effectFilters([{ name: "denoise", amount: 0 }]).audio).toContain("afftdn=nr=12:");
  expect(effectFilters([{ name: "denoise", amount: 1 }]).audio).toContain("afftdn=nr=40:");
});

test("a masked effect is split off, given the mask as alpha and laid back", () => {
  const ctx = { width: 640, height: 360, length: 4, fps: 25 };
  const steps = pictureSteps(
    [
      { name: "color", exposure: 1 },
      {
        name: "blur",
        radius: 10,
        mask: {
          shape: "rect",
          x: 0.1,
          y: 0.1,
          w: 0.5,
          h: 0.5,
          end: { x: 0.4, y: 0.1, w: 0.5, h: 0.5 },
        },
      },
    ],
    "[in]",
    "[out]",
    ctx,
    "c0",
  );
  expect(steps[0]).toBe("[in]exposure=exposure=1[c0p1]");
  expect(steps[1]).toBe("[c0p1]split=3[c0k1][c0e1][c0t1]");
  // The box moves from x 0.1 to 0.4 over the clip's 4 s.
  expect(steps[2]).toContain(
    "color=c=black:s=640x360:r=25:d=3.98,format=gray,geq=lum='255*between((X/W),(0.1+0.3*clip(T/4,0,1))",
  );
  expect(steps.at(-1)).toBe("[c0o1]null[out]");
  expect(
    maskSource(
      {
        shape: "polygon",
        points: [
          [0, 0],
          [1, 0],
          [0, 1],
        ],
        invert: true,
        feather: 0.01,
      },
      ctx,
    ),
  ).toContain("(1-mod(");
  // A mask that doesn't move is drawn on one frame and added to black, not by geq on every frame (#333).
  const still = maskSteps({ shape: "ellipse", x: 0.2, y: 0.2, w: 0.5, h: 0.5 }, ctx, "[m]", "q");
  expect(still[0]).toBe("color=c=black:s=640x360:r=25:d=3.98,format=gray[qmb]");
  expect(still[1]).toStartWith(
    "color=c=black:s=640x360:r=25:d=3.98,format=gray,trim=end_frame=1,geq=",
  );
  expect(still[2]).toBe("[qmb][qms]blend=all_mode=addition[m]");
  const box = { x: 0, y: 0, w: 0.5, h: 0.5 };
  expect(maskSteps({ shape: "rect", ...box, end: box }, ctx, "[m]", "q")).toHaveLength(3);
  expect(
    maskSteps({ shape: "rect", ...box, end: { ...box, x: 0.5 } }, ctx, "[m]", "q"),
  ).toHaveLength(1);
  expect(() => checkEffects([{ name: "denoise", mask: { shape: "rect" } }], "fx")).toThrow(
    "only a picture effect",
  );
  // One may hang over the picture's edge, but not be nowhere near it.
  const over = { shape: "ellipse", x: -0.4, y: -0.2, w: 1.1, h: 1.6 };
  expect(checkEffects([{ name: "blur", mask: over }], "fx")).toHaveLength(1);
  expect(() => checkEffects([{ name: "blur", mask: { ...over, x: -1.2 } }], "fx")).toThrow(
    "mask.x must be from -1 to 2",
  );
  expect(() =>
    checkEffects([{ name: "blur", mask: { shape: "polygon", points: [[0, 0]] } }], "fx"),
  ).toThrow("at least 3");
});

test("a mask has as many frames as its clip, however the clip's length rounds", () => {
  const path = [
    { at: 0, x: 0, y: 0 },
    { at: 1, x: 0.5, y: 0.5 },
  ];
  for (const fps of [23.976, 24, 25, 29.97, 30, 50, 59.94, 60]) {
    for (let frames = 1; frames < 700; frames++) {
      const at = { width: 640, height: 360, fps, length: frames / fps };
      for (const m of [
        { x: 0.1, w: 0.4 },
        { w: 0.4, path },
      ]) {
        for (const step of maskSteps({ shape: "rect", ...m }, at, "[m]", "q")) {
          const lasts = /:d=([\d.]+)/.exec(step)?.[1];
          // ffmpeg's `color` makes each frame whose time is before its end.
          if (lasts) expect(Math.ceil(Number(lasts) * fps - 1e-9)).toBe(frames);
        }
      }
    }
  }
});

test("inserts take a box, a blend and effects; adjustment layers go under the text", () => {
  const graph = renderGraph([{ from: 0, to: 4 }], {
    audio: false,
    size: "640x360",
    fps: 30,
    inserts: [
      { start: 1, end: 3, box: { x: 0.5, y: 0.1, w: 0.25, h: 0.25 } },
      { start: 1, end: 3, blend: "screen" },
    ],
    adjust: [{ start: 2, end: 3, effects: [{ name: "color", saturation: 0 }] }],
    overlays: [{ start: 0, end: 4 }],
  });
  expect(graph).toContain("crop=160:90,setsar=1[ib0]");
  expect(graph).toContain("[c0][i0]overlay=x=320:y=36:eof_action=pass");
  expect(graph).toContain("blend=all_mode=screen:eof_action=pass");
  expect(graph).toContain(
    "[ad2]overlay=eof_action=pass:enable='gte(t,1.9833333333333334)*lt(t,2.9833333333333334)'",
  );
  // The text is laid last, over the adjusted picture.
  expect(graph.indexOf("[ak2][ad2]overlay")).toBeLessThan(
    graph.indexOf("overlay=x=(main_w-overlay_w)/2"),
  );
});

test("only a blended insert that can be see-through is laid with its transparency (#1230)", () => {
  const laid = (insert: object) =>
    renderGraph([{ from: 0, to: 4 }], {
      audio: false,
      size: "640x360",
      fps: 30,
      inserts: [{ start: 1, end: 3, blend: "screen", ...insert }],
    }).includes("alphamerge,format=gbrap[il0]");
  expect(laid({})).toBe(false);
  expect(laid({ effects: [{ name: "vignette" }] })).toBe(false);
  expect(laid({ clear: true })).toBe(true);
  for (const name of ["chromakey", "crop"]) expect(laid({ effects: [{ name }] })).toBe(true);
  const mask = { shape: "rect", x: 0, y: 0, w: 0.5, h: 1 };
  expect(laid({ effects: [{ name: "blur", mask }] })).toBe(true);
});

test("an adjustment layer off the frame grid starts at its first whole frame (#290)", () => {
  const graph = renderGraph([{ from: 0, to: 4 }], {
    audio: false,
    size: "640x360",
    fps: 29.97,
    adjust: [{ start: 1.1, end: 3, effects: [{ name: "color", saturation: 0 }] }],
  });
  // 1.1 s is frame 32.967, so the layer's first frame is 33, and the blank frames pad up to it.
  expect(graph).toContain(`[ae0]trim=start=${num(32.5 / 29.97)}:`);
  expect(graph).toContain("tpad=start=33:stop=1,");
});

test("interpolate makes new frames before the frame rate is set (#200)", () => {
  const graph = renderGraph([{ from: 0, to: 1, speed: 0.25, effects: [{ name: "interpolate" }] }], {
    audio: false,
    size: "640x360",
    fps: 30,
  });
  expect(graph).toContain("scale=640:360,setsar=1,minterpolate=fps=30:mi_mode=mci");
  expect(graph).toContain("vsbmc=1,fps=30,tpad=stop_mode=clone:stop=120,trim=end_frame=120[v0]");
});

test("an HDR clip with a masked effect, and an insert with a box, are brought to SDR first (#252)", () => {
  const graph = renderGraph(
    [{ from: 0, to: 2, sdr: "setparams=X", effects: [{ name: "blur", mask: { shape: "rect" } }] }],
    {
      audio: false,
      size: "640x360",
      fps: 30,
      inserts: [{ start: 0, end: 1, sdr: "setparams=Y", box: { x: 0, y: 0, w: 0.5, h: 0.5 } }],
    },
  );
  expect(graph).toMatch(/^\[0:v\]setparams=X,select='[^']+',setpts=PTS-STARTPTS/);
  expect(graph).toContain("[1:v]setparams=Y,trim=duration=1");
});

test("gain raises or lowers a clip's sound by dB, and 0 leaves it (#265)", () => {
  expect(effectFilters([{ name: "gain", db: 7.5 }]).audio).toBe("volume=7.5dB");
  expect(effectFilters([{ name: "gain", db: -3 }]).audio).toBe("volume=-3dB");
  expect(effectFilters([{ name: "gain", db: 0 }]).audio).toBe("");
  expect(() => checkEffects([{ name: "gain", db: 40 }], "clip")).toThrow();
});

test("a subject mask is checked, and read from its video through the clip's framing (#260)", () => {
  const blur = {
    name: "blur",
    radius: 20,
    mask: { shape: "subject", invert: true, feather: 0.01 },
  };
  expect(checkEffects([blur], "fx")).toEqual([blur]);
  expect(() => checkEffects([{ name: "blur", mask: { shape: "subject", x: 0.2 } }], "fx")).toThrow(
    "a subject mask finds its own shape; drop x",
  );
  // Not made yet (a layer's or an insert's): it says where it goes.
  expect(() =>
    pictureSteps([blur], "[b]", "[e]", { width: 1080, height: 1920, length: 4, fps: 30 }, "c"),
  ).toThrow("goes on a clip's effects");
  const made = { ...blur, mask: { ...blur.mask, file: "/tmp/m.mkv", size: "1920x1080" } };
  const graph = renderGraph(
    [{ from: 2, to: 6, speed: 2, zoom: 1.2, focus: { x: 0.4, y: 0.5 }, effects: [made] }],
    { audio: false, size: "1080x1920", fps: 30 },
  );
  // Back to the source's shape, the clip's speed and crop, as long as the clip.
  expect(graph).toContain(
    "movie=filename=/tmp/m.mkv,scale=960:540,setpts=PTS-STARTPTS,setpts=PTS/2,setsar=1,crop=",
  );
  expect(graph).toContain("x='clip(0.4*iw-ow/2,0,iw-ow)'");
  expect(graph).toContain(
    "trim=duration=2,format=gray,negate,scale=540:960:flags=area,gblur=sigma=5.4,scale=1080:1920",
  );
  expect(graph).toContain("alphamerge");
});

test("a graded clip's filter has one lut3d, on a file named by the grade's hash", () => {
  const graph = (effects: object[]) =>
    renderGraph([{ from: 0, to: 2, effects: effects as never }], {
      audio: false,
      size: "640x360",
      fps: 30,
    });
  const a = graph([
    { name: "color", saturation: 0.5 },
    { name: "grade", input: "slog3" },
  ]);
  expect(a.match(/lut3d=/g)?.length).toBe(1);
  expect(a).toMatch(/lut3d=file=.*mockingbird-grade-[0-9a-f]{12}\.cube:interp=trilinear/);
  expect(a).toContain("eq=contrast=1:saturation=0.5");
  const file = (g: string) => g.match(/mockingbird-grade-[0-9a-f]{12}/)?.[0];
  expect(file(graph([{ name: "grade", input: "slog3" }]))).toBe(file(a));
  expect(file(graph([{ name: "grade", input: "vlog" }]))).not.toBe(file(a));
  // A hue curve needs the fine LUT: 65 points, read tetrahedrally.
  const hue = graph([{ name: "grade", hueSat: "0/0.5 0.3/0.9 0.4/0.5" }]);
  expect(hue).toMatch(/mockingbird-grade-[0-9a-f]{12}\.cube:interp=tetrahedral/);
  // By name in the temp folder: the graph's path is escaped, and Windows' separators with it.
  const name = hue.match(/mockingbird-grade-[0-9a-f]{12}\.cube/)?.[0] as string;
  expect(readFileSync(join(tmpdir(), name), "utf8")).toContain("LUT_3D_SIZE 65");
});
