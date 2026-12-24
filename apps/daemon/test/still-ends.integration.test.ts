import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("a still of the finished video", () => {
  let dir = "";
  const run = (...cmd: string[]) => {
    const got = Bun.spawnSync(cmd, { cwd: dir, stdin: "ignore" });
    if (got.exitCode) throw new Error(got.stderr.toString());
    return new Uint8Array(got.stdout);
  };
  const grey = (file: string) =>
    run(
      ...["ffmpeg", "-v", "error", "-i", file, "-vf", `scale=${W}:${H},format=gray`],
      ...["-fps_mode", "passthrough", "-f", "rawvideo", "-"],
    );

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

  test.each(CASES)(
    "of a clip that's %s is the render's frame",
    async (name, fields, more = {}) => {
      const from = join(dir, name.replace(/\W+/g, "-"));
      mkdirSync(from);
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
      const file = `${name.replace(/\W+/g, "-")}/project.json`;
      writeFileSync(join(dir, file), JSON.stringify(p));
      run("git", "add", file);
      run("git", "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "v");
      const version = new TextDecoder().decode(run("git", "rev-parse", "HEAD")).trim();

      await renderProject(join(dir, file), () => {}, join(from, "whole.mp4"), true);
      const whole = grey(join(from, "whole.mp4"));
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
        const jpg = await composed({
          ...{ home: dir, dir, version, file, at: t, w: W, engine: {} as ToolServer },
          ask: async ({ dir: d, args }) => {
            await renderProject(args.project as string, () => {}, join(d, "still.mp4"), true);
            return "";
          },
        });
        if (!jpg) throw new Error(`no still at ${t}`);
        const n = Math.floor(t * p.fps + 0.06);
        const still = grey(jpg);
        // The frame next to it is 1 or more away, but in a still stretch.
        const near = [n - 2, n - 1, n, n + 1, n + 2].map((k) => off(still, k));
        const mine = near[2] as number;
        if (mine > 3 || mine > Math.min(...near) + 0.05) {
          wrong.push(`${t.toFixed(2)} s: ${near.map((d) => d.toFixed(2)).join(" ")}`);
        }
      }
      rmSync(from, { recursive: true });
      expect(wrong).toEqual([]);
    },
    120_000,
  );
});
