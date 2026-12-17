import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { edit } from "@mockingbird/timeline";
import { mcpTools } from "../src/mcp/tools.ts";
import type { Call } from "../src/mcp/types.ts";

/** `render` says how far it is (#567), and a long clip renders in pieces an edit can reuse. */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("render progress (integration)", () => {
  let dir = "";
  let src = "";
  let ntsc = "";
  const saved = process.env.MOCKINGBIRD_HOME;
  /** A test picture with a tone under it, `seconds` long at `rate` frames a second. */
  const make = (file: string, rate: string, seconds: number) => {
    const made = Bun.spawnSync([
      ...["ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi"],
      ...["-i", `testsrc2=size=640x360:rate=${rate}:duration=${seconds}`, "-f", "lavfi"],
      ...["-i", `sine=duration=${seconds}`, "-pix_fmt", "yuv420p", "-shortest", file],
    ]);
    if (made.exitCode !== 0) throw new Error(made.stderr.toString());
    return file;
  };
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mb-progress-"));
    // A home of its own, so the segment cache starts empty and no real one is touched.
    process.env.MOCKINGBIRD_HOME = join(dir, "home");
    src = make(join(dir, "long.mp4"), "25", 30);
    ntsc = make(join(dir, "ntsc.mp4"), "30000/1001", 55);
  });
  afterAll(() => {
    if (saved === undefined) delete process.env.MOCKINGBIRD_HOME;
    else process.env.MOCKINGBIRD_HOME = saved;
    rmSync(dir, { recursive: true, force: true });
  });

  const render = () =>
    mcpTools(
      async () => ({}),
      () => {},
    ).find((t) => t.name === "render") as {
      run: (a: Record<string, unknown>, call?: Call) => Promise<string>;
    };
  const heard = () => {
    const seen: [number, number][] = [];
    return { seen, call: { progress: (done: number, total: number) => seen.push([done, total]) } };
  };

  test("a cut out of a video reports its encoding as it goes", async () => {
    const { seen, call } = heard();
    // A draft, so it's encoded: a plain cut would be copied.
    await render().run({ path: src, clips: [{ from: 0, to: 20 }], draft: true }, call);
    // ffmpeg reports twice a second, and at its end.
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every(([d, t]) => t === 1 && d >= 0 && d <= 0.9)).toBe(true);
    expect(seen.at(-1)?.[0]).toBeGreaterThan(0.6);
  });

  test("a project's draft reports progress, and a trim re-renders one 10 s piece", async () => {
    const file = join(dir, "v", "project.json");
    edit(file, [{ op: "add", type: "clip", id: "c1", path: src, from: 0, to: 30 }]);
    const { seen, call } = heard();
    const first = await render().run({ project: file, draft: true }, call);
    expect(first).toContain("0 of 3 segments reused");
    expect(seen.length).toBeGreaterThan(1);
    expect(seen.at(-1)?.[0]).toBeGreaterThan(0.6);
    edit(file, [{ op: "trim", id: "c1", to: 28 }]);
    const again = await render().run({ project: file, draft: true });
    expect(again).toContain("2 of 3 segments reused");
  });

  test("a cut of more clips than one pass takes reports its progress across the batches", async () => {
    const { seen, call } = heard();
    // CLIPS_PER_PASS + 1 clips: rendered in two batches, then a pass over them both.
    const clips = Array.from({ length: 101 }, (_, i) => ({ from: i * 0.25, to: i * 0.25 + 0.2 }));
    await render().run({ path: src, clips, draft: true }, call);
    const heardOf = seen.map(([d]) => d);
    expect(heardOf.some((d) => d > 0 && d < 0.5)).toBe(true);
    // The pass over the batches is the second half, not 0 to 0.9 again.
    expect(heardOf.filter((d) => d >= 0.5).every((d) => d <= 0.95)).toBe(true);
    expect(heardOf.at(-1)).toBeGreaterThan(0.9);
  }, 120_000);

  /** A video's frames, counted, and its picture's length in seconds. */
  const picture = (file: string) => {
    const out = Bun.spawnSync([
      ...["ffprobe", "-v", "error", "-count_frames", "-select_streams", "v:0"],
      ...["-show_entries", "stream=nb_read_frames,duration", "-of", "json", file],
    ]).stdout.toString();
    const [s] = JSON.parse(out).streams;
    return { frames: Number(s.nb_read_frames), seconds: Number(s.duration) };
  };
  /** Each frame of `a` against the same frame of `b`, by number: the least alike, in dB. */
  const leastAlike = (a: string, b: string) => {
    const log = join(dir, "psnr.log");
    const by = (i: number) => `[${i}:v]setpts=N/(30*TB)[${"ab"[i]}]`;
    Bun.spawnSync([
      ...["ffmpeg", "-nostdin", "-v", "error", "-i", a, "-i", b, "-lavfi"],
      ...[`${by(0)};${by(1)};[a][b]psnr=stats_file=${log}`, "-f", "null", "-"],
    ]);
    const db = readFileSync(log, "utf8")
      .trim()
      .split("\n")
      .map((l) => Number(/psnr_avg:(\S+)/.exec(l)?.[1]?.replace("inf", "99")));
    return Math.min(...db);
  };

  test("at 29.97 a clip in pieces has the whole's frames, none repeated at a join", async () => {
    // Each 10 s piece is 299.7 frames: rounded on its own, the picture fell behind the sound.
    const whole = join(dir, "whole.mp4");
    await render().run({ path: ntsc, clips: [{ from: 0, to: 54.3 }], draft: true, out: whole });
    const file = join(dir, "ntsc", "project.json");
    edit(file, [{ op: "add", type: "clip", id: "c1", path: ntsc, from: 0, to: 54.3 }]);
    const said = await render().run({ project: file, draft: true });
    expect(said).toContain("0 of 5 segments reused");
    const pieces = said.slice(0, said.indexOf(" ("));
    const [a, b] = [picture(whole), picture(pieces)];
    expect(b.frames).toBe(a.frames);
    expect(b.seconds).toBeCloseTo(a.seconds, 2);
    // A frame repeated at a join puts every frame after it one behind the whole's.
    expect(leastAlike(whole, pieces)).toBeGreaterThan(35);
  }, 60_000);
});
