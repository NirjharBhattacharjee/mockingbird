import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { check } from "@mockingbird/timeline";
import { frames } from "../src/inspect/frames.ts";
import { renderProject } from "../src/render/project.ts";
import { still } from "../src/workspace/stills.ts";

/** Stills inside a recording's gaps against the frame a clip cut there opens on (#1169). */

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("a still in a gap", () => {
  let dir = "";
  const at = (name: string) => join(dir, name);
  const run = (...args: string[]) => {
    const got = Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", "-y", ...args]);
    if (got.exitCode) throw new Error(got.stderr.toString());
    return got.stdout;
  };
  /** The grey of a picture's middle: each frame of the footage is one of its own. */
  const grey = (file: string) =>
    run(
      ...["-i", file, "-frames:v", "1", "-vf", "scale=8:8:flags=area:out_range=tv,format=gray"],
      ...["-f", "rawvideo", "-"],
    )[36] as number;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mb-gap-"));
    const made = (name: string, keep: string) =>
      run(
        ...["-f", "lavfi", "-i", "color=black:s=64x36:r=30:d=9,format=yuv420p"],
        ...["-vf", `geq=lum='20+mod(N*7,200)':cb=128:cr=128,scale=640:360,${keep}`],
        ...["-fps_mode", "vfr", "-c:v", "libx264", "-qp", "4", at(name)],
      );
    // 30 a second from 1 s to 3 s, and one a second otherwise: a screen recording.
    made("screen.mp4", "select='between(t,1,3)+not(mod(n,30))'");
    made("steady.mp4", "null");
    // A .mkv says 30 a second whatever gaps it has: a short one, and one of 1.5 s.
    made("gaps.mkv", "select='not(between(t,1.48,1.72))*not(between(t,4,5.5))'");
    // One whose clock starts well past 0.
    run("-i", at("steady.mp4"), "-c", "copy", "-output_ts_offset", "7.3", at("late.mkv"));
  }, 60_000);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  test("shows what a clip cut there opens on, in the workspace and from `frames`", async () => {
    const all = [0.5, 1.51, 2.98, 3.4, 5.2, 5.999, 6, 6.7];
    const files = {
      ...{ "screen.mp4": all, "steady.mp4": all, "late.mkv": all },
      // In the last frame before each gap, and in the gap.
      "gaps.mkv": [1.47, 1.495, 1.6, 3.98, 4.2, 5],
    };
    for (const [file, times] of Object.entries(files)) {
      const got: Record<string, number[]> = {};
      for (const t of times) {
        const p = check({
          ...{ version: 1, size: "640x360", fps: 30, texts: [], inserts: [], audio: [] },
          clips: [{ id: "a", path: at(file), from: t, to: t + 0.2 }],
        });
        await Bun.write(at("p.json"), JSON.stringify(p));
        await renderProject(at("p.json"), () => {}, at(`${file}-${t}.mp4`), true);
        const page = await still(at("home"), at(file), t, 640);
        // Far apart it seeks to each, close together it reads them in one pass.
        const said = [60, 0.05].map((every) => frames(at(file), every, { from: t, to: t + 0.12 }));
        const [sought, pass] = (await Promise.all(said)).map((s) => s.match(/\] (.+)/)?.[1]);
        got[t] = [at(`${file}-${t}.mp4`), page, sought, pass].map((f) => (f ? grey(f) : -1));
      }
      const off = Object.entries(got).filter(([, [want = 0, ...rest]]) =>
        rest.some((v) => Math.abs(v - want) > 2),
      );
      expect([file, off]).toEqual([file, []]);
    }
  }, 120_000);
});
