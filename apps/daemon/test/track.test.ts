import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { check, compile } from "@mockingbird/timeline";
import { excerpt } from "@mockingbird/timeline/excerpt";
import { pictureSteps } from "../src/effects/filters.ts";
import { maskSteps } from "../src/effects/masks.ts";
import { along, follow, table } from "../src/inspect/track.ts";
import { overlays } from "../src/mcp.ts";
import { renderGraph } from "../src/render/graph.ts";

test("track follows a textured square across noisy frames (#200)", async () => {
  const [W, H] = [160, 90];
  let seed = 3;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  // Detail in 4 px blocks, as a real picture shrunk to 320 wide has, not per-pixel noise.
  const texture = Array.from({ length: 16 }, () => rnd() * 200);
  // The square moves 2 px right and 1 px down a frame for 30 frames.
  const list = Array.from({ length: 30 }, (_, k) => {
    const img = new Uint8Array(W * H).map(() => 30 + rnd() * 20);
    for (let j = 0; j < 16; j++)
      for (let i = 0; i < 16; i++)
        img[(20 + k + j) * W + 10 + 2 * k + i] = texture[(j >> 2) * 4 + (i >> 2)] as number;
    return img;
  });
  const { points, worst } = await follow(list, W, H, {
    x: 10 / W,
    y: 20 / H,
    w: 16 / W,
    h: 16 / H,
  });
  expect(points.at(-1)).toEqual({ x: 10 + 2 * 29, y: 20 + 29 });
  expect(worst).toBeGreaterThan(0.8);
});

test("along is linear between points and held past the ends", () => {
  const pts = [
    { at: 1, x: 0.1, y: 0 },
    { at: 3, x: 0.5, y: 0 },
  ];
  expect(along(pts, "x", "t", 100)).toBe("if(lt(t,1),10,if(lt(t,3),(10+(50-10)*(t-1)/2),50))");
});

test("a mask with a path moves a drawn box with overlay", () => {
  const steps = maskSteps(
    {
      shape: "rect",
      w: 0.1,
      h: 0.1,
      path: [
        { at: 0, x: 0, y: 0 },
        { at: 2, x: 0.5, y: 0.5 },
      ],
    },
    { width: 640, height: 360, fps: 30, length: 2 },
    "[m]",
    "c0",
  );
  expect(steps).toHaveLength(3);
  expect(steps[2]).toContain("overlay=x='if(lt(t,0),0,if(lt(t,2),(0+(320-0)*(t-0)/2),320))'");
  expect(steps[2]?.endsWith("[m]")).toBe(true);
});

test("a masked path reads source time on a sped-up clip, and labels stay apart (#257)", () => {
  const mask = {
    shape: "rect" as const,
    path: [
      { at: 0, x: 0, y: 0 },
      { at: 2, x: 0.5, y: 0.5 },
    ],
  };
  const fast = maskSteps(
    mask,
    { width: 640, height: 360, fps: 30, length: 1, speed: 2 },
    "[m]",
    "c0",
  );
  expect(fast[2]).toContain("lt((t*2),2)");
  // Clip 1's effect 10 and clip 11's effect 0.
  const blur = { name: "blur", sigma: 4, mask };
  const ctx = { width: 640, height: 360, fps: 30, length: 2 };
  const effects = (n: number) => Array.from({ length: n + 1 }, () => blur);
  const a = pictureSteps(effects(10), "[a]", "[ao]", ctx, "c1").join(";");
  const b = pictureSteps(effects(0), "[b]", "[bo]", ctx, "c11").join(";");
  const labels = (g: string) => new Set(g.match(/\[[a-z0-9]+m[sb]\]/g));
  const shared = [...labels(a)].filter((l) => labels(b).has(l));
  expect(shared).toEqual([]);
});

test("an insert's box follows a path, timed from the insert's start (#200)", () => {
  const graph = renderGraph([{ from: 0, to: 4 }], {
    audio: false,
    size: "640x360",
    fps: 30,
    inserts: [
      {
        start: 1,
        end: 3,
        box: {
          x: 0,
          y: 0,
          w: 0.25,
          h: 0.25,
          path: [
            { at: 0, x: 0, y: 0.5 },
            { at: 2, x: 0.5, y: 0.5 },
          ],
        },
      },
    ],
  });
  expect(graph).toContain(
    "overlay=x='if(lt((t-1),0),0,if(lt((t-1),2),(0+(320-0)*((t-1)-0)/2),320))':y='if(lt((t-1),0),180,if(lt((t-1),2),(180+(180-180)*((t-1)-0)/2),180))':eof_action=pass",
  );
});

test("a box that doesn't move is found where it was, and a corner box stays in the frame", async () => {
  const [W, H] = [320, 180];
  const img = new Uint8Array(W * H);
  img[80 * W + 100] = 255;
  const still = await follow([img, img, img], W, H, { x: 100 / W, y: 80 / H, w: 4 / W, h: 4 / H });
  expect(still.points.at(-1)).toEqual({ x: 100, y: 80 });
  const corner = await follow([img, img], W, H, { x: 0.99, y: 0.99, w: 0.01, h: 0.01 });
  expect(corner.points[0]).toEqual({ x: W - 4, y: H - 4 });
  expect(Number.isNaN(corner.worst)).toBe(false);
});

test("along nests shallowly for a long path, which ffmpeg's parser needs", () => {
  const pts = Array.from({ length: 151 }, (_, i) => ({ at: i / 5, x: (i % 7) / 10, y: 0 }));
  let depth = 0;
  let d = 0;
  for (const c of along(pts, "x", "t", 100)) {
    if (c === "(") depth = Math.max(depth, ++d);
    if (c === ")") d--;
  }
  expect(depth).toBeLessThan(20);
});

test("along holds the first point before it, even one at 0 s", () => {
  const e = along(
    [
      { at: 0, x: 0.1, y: 0 },
      { at: 1, x: 0.5, y: 0 },
    ],
    "x",
    "-1",
    100,
  );
  const value = new Function("lt", "IF", `return ${e.replaceAll("if(", "IF(")}`)(
    (a: number, b: number) => (a < b ? 1 : 0),
    (c: number, a: number, b: number) => (c ? a : b),
  );
  expect(value).toBe(10);
});

test("a summed-area table gives any box's sum and sum of squares (#325)", () => {
  const [W, H] = [7, 5];
  const img = Uint8Array.from({ length: W * H }, (_, k) => (k * 37) % 251);
  const { sum, squares, stride } = table(img, W, H);
  const at = (t: Float64Array, x: number, y: number, w: number, h: number) =>
    (t[(y + h) * stride + x + w] as number) -
    (t[y * stride + x + w] as number) -
    (t[(y + h) * stride + x] as number) +
    (t[y * stride + x] as number);
  for (const [x, y, w, h] of [
    [0, 0, 7, 5],
    [2, 1, 3, 4],
    [6, 4, 1, 1],
  ] as const) {
    let [s, q] = [0, 0];
    for (let j = y; j < y + h; j++)
      for (let i = x; i < x + w; i++) {
        const v = img[j * W + i] as number;
        s += v;
        q += v * v;
      }
    expect([at(sum, x, y, w, h), at(squares, x, y, w, h)]).toEqual([s, q]);
  }
});

test("track picks the same boxes as summing every pixel of each one (#325)", async () => {
  const [W, H] = [320, 180];
  let seed = 11;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  // A big textured box drifting over a textured background, as in a real frame.
  const bg = Uint8Array.from({ length: W * H }, () => 40 + rnd() * 60);
  const texture = Array.from({ length: 64 }, () => rnd() * 255);
  const list = Array.from({ length: 12 }, (_, k) => {
    const img = bg.map((v) => v + rnd() * 10);
    for (let j = 0; j < 60; j++)
      for (let i = 0; i < 90; i++)
        img[(40 + 2 * k + j) * W + 60 + 3 * k + i] = texture[(j >> 3) * 8 + (i >> 4)] as number;
    return img;
  });
  // The search as it was before #325: each box's mean and spread summed pixel by pixel.
  const naive = (box: { x: number; y: number; w: number; h: number }) => {
    const [w, h] = [Math.round(box.w * W), Math.round(box.h * H)];
    let [x, y] = [Math.round(box.x * W), Math.round(box.y * H)];
    const patch = (img: Uint8Array, px: number, py: number) => {
      const out = new Float32Array(w * h);
      for (let j = 0; j < h; j++)
        for (let i = 0; i < w; i++) out[j * w + i] = img[(py + j) * W + px + i] as number;
      const mean = out.reduce((a, b) => a + b, 0) / out.length;
      return out.map((v) => v - mean);
    };
    let template = patch(list[0] as Uint8Array, x, y);
    const points = [{ x, y }];
    for (const img of list.slice(1)) {
      let best = { x, y, s: -2 };
      const look = (cx: number, cy: number) => {
        if (cx < 0 || cy < 0 || cx + w > W || cy + h > H) return;
        let sum = 0;
        for (let j = 0; j < h; j++)
          for (let i = 0; i < w; i++) sum += img[(cy + j) * W + cx + i] as number;
        const mean = sum / (w * h);
        let [ab, aa, bb] = [0, 0, 0];
        for (let j = 0; j < h; j++)
          for (let i = 0; i < w; i++) {
            const a = template[j * w + i] as number;
            const b = (img[(cy + j) * W + cx + i] as number) - mean;
            ab += a * b;
            aa += a * a;
            bb += b * b;
          }
        const s = ab / Math.sqrt(aa * bb || 1);
        if (s > best.s) best = { x: cx, y: cy, s };
      };
      look(x, y);
      const reach = Math.round(W / 6);
      for (let dy = -reach; dy <= reach; dy += 3)
        for (let dx = -reach; dx <= reach; dx += 3) look(x + dx, y + dy);
      const coarse = { ...best };
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) look(coarse.x + dx, coarse.y + dy);
      ({ x, y } = best);
      points.push({ x, y });
      if (best.s > 0.6) {
        const now = patch(img, x, y);
        template = template.map((v, k) => 0.9 * v + 0.1 * (now[k] as number));
      }
    }
    return points;
  };
  const box = { x: 60 / W, y: 40 / H, w: 90 / W, h: 60 / H };
  const { points } = await follow(list, W, H, box);
  expect(points).toEqual(naive(box));
  expect(points.at(-1)).toEqual({ x: 60 + 3 * 11, y: 40 + 2 * 11 });
});

// An insert whose start a trim hid plays on from there in the render (#645).

const graphOf = (p: Parameters<typeof compile>[0]) => {
  const cut = compile(p, "/p");
  return renderGraph(cut.clips, {
    audio: false,
    size: "640x360",
    fps: 30,
    inserts: cut.inserts.map(({ from, to, path: _, ...look }) => ({
      start: from,
      end: to,
      ...look,
    })),
  });
};

test("an insert 1.2 s on screen before the excerpt is drawn where its path is then", () => {
  const p = check({
    version: 1,
    clips: [{ id: "c1", path: "a.mp4", from: 0, to: 10 }],
    inserts: [
      {
        id: "b1",
        path: "b.mp4",
        from: 3,
        to: 6,
        box: {
          x: 0,
          y: 0,
          w: 0.25,
          h: 0.25,
          path: [
            { at: 0, x: 0, y: 0 },
            { at: 2, x: 0.5, y: 0 },
          ],
        },
      },
    ],
  });
  const cut = excerpt(p, 4.2, "/p")?.project;
  expect(cut?.inserts[0]).toMatchObject({ from: 0, to: 0.2, trimmed: 1.2 });
  const graph = graphOf(cut as NonNullable<typeof cut>);
  // Its picture from 1.2 s in, and its box at x = 0.3 of 640 when the excerpt starts.
  expect(graph).toContain("[1:v]trim=start=1.2:duration=0.2,");
  expect(graph).toContain("overlay=x='if(lt((t-0),0),192,");
});

test("a trimmed insert seeks its source and plays its moves on from there", () => {
  const moves = [{ at: 2, zoom: 2 }];
  const graph = renderGraph([{ from: 0, to: 4 }], {
    audio: false,
    size: "640x360",
    fps: 30,
    inserts: [
      { start: 0, end: 2, trimmed: 1.5, moves },
      { start: 2, end: 3, trimmed: 0.5 },
    ],
  });
  expect(graph).toContain("[1:v]trim=start=1.5:duration=2,setpts=PTS-STARTPTS,fps=30,");
  // Its moves' clock starts 1.5 s in, halfway through the zoom.
  expect(graph).toContain("clip((((in-1)/30+1.5)-0)/2,0,1)");
  expect(graph).toContain("[2:v]trim=start=0.5:duration=1,setpts=PTS-STARTPTS+2/TB,");
  // Without one, nothing changes.
  const plain = renderGraph([{ from: 0, to: 4 }], {
    audio: false,
    size: "640x360",
    fps: 30,
    inserts: [{ start: 0, end: 2, moves }],
  });
  expect(plain).toContain("[1:v]trim=duration=2,setpts");
  expect(plain).toContain("clip((((in-1)/30)-0)/2,0,1)");
  // A page drawn from where the trim left it: its file isn't trimmed again, its moves still are (#649).
  const page = renderGraph([{ from: 0, to: 4 }], {
    audio: false,
    size: "640x360",
    fps: 30,
    inserts: [{ start: 0, end: 2, trimmed: 1.5, drawnFrom: 1.5, moves }],
  });
  expect(page).toContain("[1:v]trim=duration=2,setpts=PTS-STARTPTS,fps=30,");
  expect(page).toContain("clip((((in-1)/30+1.5)-0)/2,0,1)");
});

/** A page to lay as an overlay, in a home of its own, with a Chrome that never starts. */
async function withPage(run: (page: string, dir: string) => Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(), "mb-page-trimmed-"));
  const [saved, chrome] = [process.env.MOCKINGBIRD_HOME, process.env.MOCKINGBIRD_CHROME];
  process.env.MOCKINGBIRD_HOME = join(dir, "home");
  // Any program that runs: the draw below never starts it.
  process.env.MOCKINGBIRD_CHROME = process.execPath;
  try {
    const page = join(dir, "card.html");
    writeFileSync(page, "<body></body>");
    await run(page, dir);
  } finally {
    if (saved === undefined) delete process.env.MOCKINGBIRD_HOME;
    else process.env.MOCKINGBIRD_HOME = saved;
    if (chrome === undefined) delete process.env.MOCKINGBIRD_CHROME;
    else process.env.MOCKINGBIRD_CHROME = chrome;
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a page insert a trim hid 1 s of is stepped 1 s longer, captured from there, its sounds moved (#649)", () =>
  withPage(async (page, dir) => {
    const [early, late] = [join(dir, "early.wav"), join(dir, "late.wav")];
    for (const f of [early, late]) writeFileSync(f, "");
    // Stands in for Chrome: says what it was asked to draw, makes the file, lists two sounds.
    const asked: Record<string, unknown>[] = [];
    const draw = async (options: object) => {
      asked.push(options as Record<string, unknown>);
      writeFileSync(String((options as { out: string }).out), "");
      const sounds = [
        { path: early, at: 0.5 },
        { path: late, at: 2 },
      ];
      return `${JSON.stringify({ frames: 90, sounds })}\n`;
    };
    const insert = { path: page, from: 2, to: 4, trimmed: 1 };
    const laid = await overlays([insert], { size: "320x180", fps: 30 }, () => {}, undefined, draw);
    // Stepped from its start, as its state may depend on every frame; captured from 1 s in.
    expect(asked[0]).toMatchObject({ duration: 3, start: 1 });
    expect(laid.inserts).toEqual([{ ...insert, path: expect.any(String), drawnFrom: 1 }]);
    expect(laid.sounds).toMatchObject([
      { path: early, at: 2, skip: 0.5 },
      { path: late, at: 3 },
    ]);
    expect(laid.sounds[1]).not.toHaveProperty("skip");
    // No frame time between 2.01 s and 2.02 s into the page: it isn't drawn or laid.
    const sliver = { path: page, from: 2, to: 2.01, trimmed: 2.01 };
    const none = await overlays([sliver], { size: "320x180", fps: 30 }, () => {}, undefined, draw);
    expect(none).toEqual({ inserts: [], sounds: [] });
    expect(asked).toHaveLength(1);
  }));

test("a trimmed page insert with one frame time on screen draws that frame (#654)", () =>
  withPage(async (page) => {
    for (const [fps, trimmed, shown, none] of [
      [24, 0.043, 0.057, 0.039],
      [30, 0.034, 0.049, 0.03],
      [60, 0.017, 0.023, 0.015],
    ] as const) {
      const frames: number[] = [];
      // Counts its frames as renderHtml does, which throws when there are none to capture.
      const draw = async (options: object) => {
        const o = options as { out: string; duration: number; start: number; fps: number };
        frames.push(Math.round(o.duration * o.fps) - Math.ceil(o.start * o.fps - 1e-6));
        writeFileSync(o.out, "");
        return "{}\n";
      };
      const look = { size: "320x180", fps };
      const insert = { path: page, from: 2, to: 2 + shown, trimmed };
      const laid = await overlays([insert], look, () => {}, undefined, draw);
      expect(laid.inserts).toHaveLength(1);
      expect(frames).toEqual([1]);
      // Ending before the next frame time, it has nothing to draw.
      const between = { ...insert, to: 2 + none };
      const left = await overlays([between], look, () => {}, undefined, draw);
      expect(left.inserts).toEqual([]);
      expect(frames).toEqual([1]);
    }
    // Rounded to the millisecond its end would reach 1/60 s; unrounded it stops short of it.
    const short = { path: page, from: 0, to: 0.0155, trimmed: 0.001 };
    const kept = await overlays(
      [short],
      { size: "320x180", fps: 60 },
      () => {},
      undefined,
      async () => "{}\n",
    );
    expect(kept.inserts).toEqual([]);
  }));
