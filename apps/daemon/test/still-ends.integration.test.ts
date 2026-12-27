import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ToolServer } from "@mockingbird/agents";
import { renderProject } from "../src/render/project.ts";
import { composed } from "../src/workspace/composed.ts";

/**
 * The workspace's still of the finished video against the render's own frame, where one frame of
 * the footage isn't enough: a clip's last moments, a transition, and a freeze or reverse in a
 * mask (#1183).
 */

const [W, H] = [320, 180];
const N = W * H;
const half = { shape: "rect", x: 0, y: 0, w: 0.5, h: 1 };
const [freeze, reverse] = [{ name: "freeze" }, { name: "reverse" }];
const wipe = { type: "wipeleft", duration: 0.5 };
const moves = [
  { at: 0.2, zoom: 1 },
  { at: 1.8, zoom: 2, ease: "linear" },
];

/** The second clip of three, 2 s of its file from 1 s in, and the project's own fields. */
const CASES: [string, object, object?][] = [
  ["plain", {}],
  ["sped up", { speed: 2 }],
  ["zooming", { moves }],
  ["reversed", { effects: [reverse] }],
  ["reversed and zooming", { effects: [reverse], moves }],
  ["faded in", { transition: { type: "fade", duration: 0.5 } }],
  ["wiped in, both zooming", { transition: wipe, moves }],
  ["reversed, wiped in at half speed", { transition: wipe, effects: [reverse], speed: 0.5 }],
  ["wiped in at 24 frames a second", { transition: wipe, path: "../b24.mp4" }, { fps: 24 }],
  ["frozen in a mask", { effects: [{ ...freeze, mask: half }] }],
  ["frozen in a mask and zooming", { effects: [{ ...freeze, mask: half }], moves }],
  ["reversed in a mask", { effects: [{ ...reverse, mask: half }] }],
  ["reversed, then frozen in a mask", { effects: [reverse, { ...freeze, mask: half }] }],
  ["reversed in a mask, wiped in", { effects: [{ ...reverse, mask: half }], transition: wipe }],
];

/** Cuts between two frames, footage at other rates, and no rate set (#1183): whole projects of files that are one grey a frame. */
const ODD: [string, object[], object?][] = [
  [
    "cut on words",
    [
      { path: "up30", from: 0.412, to: 1.035 },
      { path: "down30", from: 0.268, to: 1.005 },
      { path: "up30", from: 2.133, to: 2.946 },
    ],
  ],
  [
    "at the rate of its first clip, 24",
    [
      { path: "up24", from: 0, to: 0.7 },
      { path: "down30", from: 1.013, to: 1.8, transition: { type: "wipeleft", duration: 0.3 } },
    ],
    { fps: undefined },
  ],
  [
    "of footage at 24 and at other speeds",
    [
      { path: "up24", from: 0.1, to: 0.83 },
      { path: "down30", from: 1.111, to: 1.977, speed: 1.37 },
      { path: "up24", from: 1.05, to: 1.9, speed: 0.83 },
    ],
  ],
  [
    "reversed at 1.3 times the speed",
    [
      { path: "up30", from: 0, to: 0.6 },
      { path: "down30", from: 1, to: 2.4, speed: 1.3, effects: [reverse] },
    ],
  ],
];

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("a still of the finished video", () => {
  let dir = "";
  const run = (...cmd: string[]) => {
    const got = Bun.spawnSync(cmd, { cwd: dir, stdin: "ignore" });
    if (got.exitCode) throw new Error(got.stderr.toString());
    return new Uint8Array(got.stdout);
  };
  /** How bright each pixel is as a player shows it: a JPEG is BT.601, a render BT.709. */
  const grey = (file: string) => {
    const matrix = file.endsWith(".jpg") ? "bt601" : "bt709";
    const vf = `scale=${W}:${H}:in_color_matrix=${matrix},format=gbrp,format=gray`;
    return run(
      ...["ffmpeg", "-v", "error", "-i", file, "-vf", vf],
      ...["-fps_mode", "passthrough", "-f", "rawvideo", "-"],
    );
  };

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mb-ends-"));
    run("git", "init", "-q");
    for (const [name, look, rate] of [
      ["a.mp4", "hflip,negate", 30],
      ["b.mp4", "null", 30],
      ["b24.mp4", "null", 24],
    ] as const) {
      const from = ["-f", "lavfi", "-i", `testsrc2=size=640x360:rate=${rate}:duration=4,${look}`];
      run("ffmpeg", "-v", "error", ...from, "-c:v", "libx264", "-pix_fmt", "yuv420p", name);
    }
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  /** The project `p` saved as a version, its render, and its stills. */
  const rendered = async (name: string, p: object) => {
    const folder = join(dir, name.replace(/\W+/g, "-"));
    mkdirSync(folder);
    const file = `${name.replace(/\W+/g, "-")}/project.json`;
    writeFileSync(join(dir, file), JSON.stringify(p));
    run("git", "add", file);
    run("git", "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "v");
    const version = new TextDecoder().decode(run("git", "rev-parse", "HEAD")).trim();
    await renderProject(join(dir, file), () => {}, join(folder, "whole.mp4"), true);
    const still = async (at: number) => {
      const jpg = await composed({
        ...{ home: dir, dir, version, file, at, w: W, engine: {} as ToolServer },
        ask: async ({ dir: d, args }) => {
          await renderProject(args.project as string, () => {}, join(d, "still.mp4"), true);
          return "";
        },
      });
      if (!jpg) throw new Error(`no still at ${at}`);
      return grey(jpg);
    };
    return { folder, whole: grey(join(folder, "whole.mp4")), still };
  };

  test.each(CASES)(
    "of a clip that's %s is the render's frame",
    async (name, fields, more = {}) => {
      const c2 = { id: "c2", path: "../b.mp4", from: 1, to: 3, ...fields } as {
        speed?: number;
        transition?: { duration: number };
      };
      const p = {
        ...{ version: 1, size: "640x360", fps: 30, texts: [], inserts: [], audio: [], ...more },
        clips: [
          { id: "c1", path: "../a.mp4", from: 0, to: 2, moves },
          c2,
          { id: "c3", path: "../a.mp4", from: 2, to: 3 },
        ],
      };
      const { folder, whole, still: take } = await rendered(name, p);
      const off = (still: Uint8Array, n: number) => {
        let sum = 0;
        for (let i = 0; i < N; i++) sum += Math.abs((whole[n * N + i] ?? 0) - (still[i] ?? 0));
        return sum / N;
      };

      const lap = c2.transition?.duration ?? 0;
      const end = 2 - lap + 2 / (c2.speed ?? 1);
      const wrong: string[] = [];
      const at = [2 - lap, 2 - lap * 0.7, 2 - lap * 0.3, 2.3, end - 0.17, end - 0.1, end - 0.02];
      for (const t of new Set(at)) {
        const n = Math.floor(t * p.fps + 0.06);
        const still = await take(t);
        // The frame next to it is 1 or more away, but in a still stretch. The two are encoded apart, which
        // alone makes up to 2.7 on a Mac and 3.1 on Linux.
        const near = [n - 2, n - 1, n, n + 1, n + 2].map((k) => off(still, k));
        const mine = near[2] as number;
        if (mine > 3.5 || mine > Math.min(...near) + 0.05) {
          wrong.push(`${t.toFixed(2)} s: ${near.map((d) => d.toFixed(2)).join(" ")}`);
        }
      }
      rmSync(folder, { recursive: true });
      expect(wrong).toEqual([]);
    },
    120_000,
  );

  test.each(ODD)(
    "of a video %s is the render's frame, every other one",
    async (name, clips, more = {}) => {
      const ups = [
        ["up", "30+4*mod(N,50)"],
        ["down", "226-4*mod(N,50)"],
      ] as const;
      for (const [way, lum] of ups) {
        for (const rate of [24, 30]) {
          if (existsSync(join(dir, `${way}${rate}.mp4`))) continue;
          const from = `color=black:s=64x36:r=${rate}:d=3,format=yuv420p,geq=lum='${lum}':cb=128:cr=128,scale=640:360`;
          run(
            ...["ffmpeg", "-v", "error", "-f", "lavfi", "-i", from],
            ...["-c:v", "libx264", "-qp", "4", `${way}${rate}.mp4`],
          );
        }
      }
      const { whole, still } = await rendered(name, {
        ...{ version: 1, size: "640x360", fps: 30, texts: [], inserts: [], audio: [], ...more },
        clips: clips.map((c, i) => ({
          id: `c${i}`,
          ...c,
          path: `../${(c as { path: string }).path}.mp4`,
        })),
      });
      const fps = "fps" in more ? 24 : 30;
      // Half way up, in the left half and the right one: a wipe has two greys.
      const at = (frames: Uint8Array, n: number) =>
        [W / 4, (W * 3) / 4].map((x) => frames[n * N + (H / 2) * W + x] as number);
      const wrong: string[] = [];
      for (let n = 0; n < whole.length / N; n += 2) {
        const [got, want] = [at(await still((n + 0.4) / fps), 0), at(whole, n)];
        if (got.some((v, i) => Math.abs(v - (want[i] as number)) > 1.5)) {
          wrong.push(`frame ${n}: ${got} for ${want}`);
        }
      }
      expect(wrong).toEqual([]);
    },
    240_000,
  );
});
