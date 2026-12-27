import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { check } from "@mockingbird/timeline";
import { frames } from "../src/inspect/frames.ts";
import { probe } from "../src/inspect/probe.ts";
import { renderProject } from "../src/render/project.ts";
import { still } from "../src/workspace/stills.ts";

const SLOW = ["one-0.mp4", "one-3.mp4", "half-0.mp4", "half-3.mp4"];

/** Stills inside a recording's gaps against the frame a clip cut there opens on (#1169). */

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("a still in a gap", () => {
  let dir = "";
  const at = (name: string) => join(dir, name);
  const run = (...args: string[]) => {
    const got = Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", "-y", ...args]);
    if (got.exitCode) throw new Error(got.stderr.toString());
    return got.stdout;
  };
  /** The grey of a picture's middle: each frame of the footage is one of its own. Read exactly, or it's 3 off on a PC (#1305). */
  const grey = (file: string) =>
    run(
      ...[
        "-i",
        file,
        "-frames:v",
        "1",
        "-vf",
        "scale=8:8:flags=area+accurate_rnd:out_range=tv,format=gray",
      ],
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
    // Its sound starts 3 s before its picture.
    run(
      ...["-itsoffset", "3", "-i", at("steady.mp4"), "-f", "lavfi", "-i", "sine=d=12"],
      ...["-map", "0:v", "-map", "1:a", "-c:v", "copy", at("sound-first.mp4")],
    );
    // A time lapse: a second or two a frame, some stored ahead of the ones shown before them.
    for (const [rate, fps] of Object.entries({ one: "1", half: "1/2" }))
      for (const ahead of ["0", "3"])
        run(
          ...["-f", "lavfi", "-i", `color=black:s=64x36:r=${fps}:d=24,format=yuv420p`],
          ...["-vf", "geq=lum='20+mod(N*7,200)':cb=128:cr=128,scale=640:360"],
          ...["-c:v", "libx264", "-bf", ahead, "-b_strategy", "0", "-qp", "4"],
          at(`${rate}-${ahead}.mp4`),
        );
    // One with gaps: each frame is held a while, or a long while.
    run(
      ...["-f", "lavfi", "-i", "color=black:s=64x36:r=1:d=40,format=yuv420p"],
      ...[
        "-vf",
        "geq=lum='20+mod(N*7,200)':cb=128:cr=128,scale=640:360,select='not(mod(n,3))+lt(n,9)'",
      ],
      ...["-fps_mode", "vfr", "-c:v", "libx264", "-bf", "3", "-b_strategy", "0", "-qp", "4"],
      at("slides.mp4"),
    );
  }, 60_000);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  test("shows what a clip cut there opens on, in the workspace and from `frames`", async () => {
    const all = [0.5, 1.51, 2.98, 3.4, 5.2, 5.999, 6, 6.7];
    const files = {
      ...{ "screen.mp4": all, "steady.mp4": all, "late.mkv": all },
      // In the last frame before each gap, and in the gap.
      "gaps.mkv": [1.47, 1.495, 1.6, 3.98, 4.2, 5],
      ...Object.fromEntries(SLOW.map((f) => [f, [0.4, 2, 5.2, 9.9, 13, 16.6, 22.5]])),
      "slides.mp4": [2.5, 7.2, 10, 13.5, 20.9, 30.1],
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
  }, 240_000);

  test("a stretch from before the picture gives its first frame until it starts (#1281)", async () => {
    const file = at("sound-first.mp4");
    const read = async (from: number, to: number, every = 0.05) =>
      [...(await frames(file, every, { from, to })).matchAll(/\] (.+)/g)].map((m) =>
        grey(m[1] as string),
      );
    const first = (await read(3, 3.05))[0] as number;
    // All of it before: close together, and far apart.
    expect(await read(1, 1.2)).toEqual([first, first, first, first]);
    expect(await read(1, 1.2, 60)).toEqual([first]);
    // Up to its first frame, and past it.
    expect(await read(2.9, 3)).toEqual([first, first]);
    const over = await read(2.8, 3.2, 0.1);
    expect(over.slice(0, 3)).toEqual([first, first, first]);
    expect((over[3] as number) - first).toBeGreaterThan(15);
  });

  test("a video of a frame a second or two is steady (#1229)", async () => {
    const grids = await Promise.all(SLOW.map(async (f) => (await probe(at(f))).grid?.rate));
    expect(grids).toEqual([1, 1, 0.5, 0.5]);
  });
});
