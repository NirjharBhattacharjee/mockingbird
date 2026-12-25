import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { frames } from "../src/inspect/frames.ts";
import { render } from "../src/render/cut.ts";
import { proxied } from "../src/render/proxy.ts";
import type { Clip } from "../src/render/types.ts";
import { still } from "../src/workspace/stills.ts";

/** A clip shows the same frames of its source whichever way it's rendered (#1152). Each frame carries its number. */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("a clip's own frames (integration)", () => {
  let dir = "";
  const home = process.env.MOCKINGBIRD_HOME;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mb-same-"));
    process.env.MOCKINGBIRD_HOME = join(dir, "home");
  });
  afterAll(() => {
    if (home === undefined) delete process.env.MOCKINGBIRD_HOME;
    else process.env.MOCKINGBIRD_HOME = home;
    rmSync(dir, { recursive: true, force: true });
  });

  const ffmpeg = (...args: string[]) => {
    const made = Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", "-y", ...args]);
    if (made.exitCode !== 0) throw new Error(made.stderr.toString());
    return made.stdout;
  };
  /** 300 numbered frames at `rate`, a keyframe every 24: a bit of the number in each 16th of the top strip. */
  const numbered = (name: string, rate: string, size = "320x180", count = 300, ahead = "3") => {
    const file = join(dir, name);
    ffmpeg(
      ...["-f", "lavfi", "-i", `testsrc2=s=320x180:r=${rate}`],
      ...["-f", "lavfi", "-i", `color=black:s=16x2:r=${rate}`],
      "-filter_complex",
      `[1]format=gray,geq=lum='255*gt(bitand(N,pow(2,X)),0)',scale=320:40:flags=neighbor[n];[0][n]overlay,scale=${size}:flags=neighbor`,
      ...["-frames:v", String(count), "-c:v", "libx264", "-preset", "veryfast", "-bf", ahead],
      ...["-b_strategy", "0", "-g", "24", "-sc_threshold", "0", "-pix_fmt", "yuv420p", file],
    );
    return file;
  };
  const numbers = (file: string) => {
    const strip = "scale=320:180:flags=area,crop=320:20:0:10,scale=16:1:flags=area,format=gray";
    const bits = ffmpeg(
      ...["-i", file, "-vf", strip, "-fps_mode", "passthrough", "-f", "rawvideo", "-"],
    );
    return Array.from({ length: bits.length / 16 }, (_, i) =>
      [...bits.subarray(i * 16, i * 16 + 16)].reduce((n, v, b) => n + (v > 110 ? 2 ** b : 0), 0),
    );
  };

  // A drawn effect, so nothing's copied.
  const drawn = { effects: [{ name: "color", saturation: 0.9 }] };
  const row = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
  /**
   * Edges in frames of the source, and the frames shown: the nearest at each end. The places are
   * 80, 80, 80, 80, 80 and 81 frames long. The third clip has one more than that, and the fourth
   * one less: it holds its last, not the frame after the cut.
   */
  const CASES: [number, number, number[]][] = [
    [50, 130, row(50, 129)],
    [50.3, 130.3, row(50, 129)],
    [50.3, 130.7, row(50, 129)],
    [50.7, 130.3, [...row(51, 129), 129]],
    [50.7, 130.7, row(51, 130)],
    [50, 130.6, row(50, 130)],
  ];

  for (const [rate, exact, ext] of [
    ["24", 24, "mp4"],
    ["30000/1001", 30000 / 1001, "mp4"],
    ["30", 30, "mp4"],
    ["30", 30, "mkv"],
    ["60", 60, "mp4"],
  ] as const) {
    test(`copied and encoded, a clip shows the same frames at ${rate} fps in an .${ext} (#1152)`, async () => {
      const source = numbered(`${rate.replace("/", "-")}.${ext}`, rate);
      // To the millisecond, as a project has them: frame 50 at 30 a second is 1.667 s, a little after it.
      const at = (frame: number) => Math.round((frame / exact) * 1000) / 1000;
      const clips = CASES.map(([from, to]) => ({ from: at(from), to: at(to) }));
      const shown = async (name: string, given: Clip[]) => {
        const out = join(dir, `${name}.mp4`);
        rmSync(out, { force: true });
        await render(source, given, { out });
        return numbers(out);
      };
      const want = CASES.flatMap(([, , frames]) => frames);
      expect(await shown("copied", clips)).toEqual(want);
      expect(
        await shown(
          "encoded",
          clips.map((c) => ({ ...c, ...drawn })),
        ),
      ).toEqual(want);
    }, 120_000);
  }

  for (const [rate, exact] of [
    ["24", 24],
    ["30000/1001", 30000 / 1001],
    ["60", 60],
  ] as const) {
    test(`beside a copied clip, a ${rate} fps source's clips show the frames they do encoded (#1152)`, async () => {
      const [first, second] = [numbered("one.mp4", "30"), numbered("two.mp4", rate)];
      // To the millisecond, between two frames of either source and near one of them.
      const starts = [1.018, 1.777, 2.031, 2.345, 2.689, 3.012, 3.444];
      const clips: Clip[] = [
        { path: first, from: 1, to: 5 },
        ...starts.map((from) => ({
          path: second,
          from,
          to: Math.round((from + 0.7) * 1000) / 1000,
        })),
      ];
      const shown = async (name: string, given: Clip[]) => {
        const out = join(dir, `${name}.mp4`);
        rmSync(out, { force: true });
        await render(first, given, { out, fps: 30, size: "320x180" });
        return numbers(out);
      };
      const copied = await shown("copied", clips);
      expect(copied.slice(0, 120)).toEqual(row(30, 149));
      expect(copied[120]).toBe(Math.round(1.018 * exact));
      expect(copied).toEqual(
        await shown(
          "encoded",
          clips.map((c) => ({ ...c, ...drawn })),
        ),
      );
    }, 120_000);
  }

  test("stills are of the nearest frame too, just before the end and half way between two (#1152)", async () => {
    const stills = async (file: string, every: number, from: number, to: number) =>
      (await frames(file, every, { from, to }))
        .split("\n")
        .map((l) => numbers(l.replace(/^\[.+?\] /, ""))[0]);
    const source = numbered("ends.mp4", "30");
    // The nearest frame, 31, starts after 1.02: from one pass, and from a seek to each still.
    for (const every of [1, 999]) expect(await stills(source, every, 1.017, 1.02)).toEqual([31]);
    // Its times are rounded to the millisecond, and 0.05 s is within one of half way.
    const mkv = numbered("half.mkv", "30000/1001");
    const nearest = (t: number) => Math.round((t * 30000) / 1001);
    const times = Array.from({ length: 40 }, (_, i) => (i * 5) / 100);
    expect(await stills(mkv, 0.05, 0, 2)).toEqual(times.map(nearest));
    for (const t of [0.05, 0.15, 0.25, 0.35]) {
      const file = await still(join(dir, "home"), mkv, t, 320);
      expect([t, numbers(file ?? "")[0]]).toEqual([t, nearest(t)]);
    }
  }, 120_000);

  test("a draft from a proxy shows them too, with a J cut before one (#1152)", async () => {
    const source = numbered("big.mp4", "30", "2560x1440");
    const clips: Clip[] = [
      { path: source, from: 1.667, to: 3.667 },
      { path: source, from: 6.68, to: 8.667, sound: { from: 6.37, to: 8.667 } },
    ];
    const out = join(dir, "draft.mp4");
    await render(source, await proxied(clips), { out, draft: true, size: "2560x1440", fps: 30 });
    expect(numbers(out)).toEqual([...row(50, 109), ...row(200, 259)]);
  }, 120_000);

  for (const [rate, exact] of [
    ["1", 1],
    ["1/2", 0.5],
  ] as const)
    for (const ahead of ["0", "3"])
      test(`at ${rate} fps, ${ahead} frames stored ahead, a clip opens on one frame in every way (#1229)`, async () => {
        const source = numbered(`slow-${exact}-${ahead}.mp4`, rate, "2560x1440", 10, ahead);
        const out = join(dir, "slow.mp4");
        const first = async (given: Clip[], how: object) => {
          rmSync(out, { force: true });
          await render(source, given, { out, ...how });
          return numbers(out)[0];
        };
        // By frame: either side of half way, then both halves of the last one.
        for (const [frame, want] of [
          [3.4, 3],
          [3.6, 4],
          [9.2, 9],
          [9.7, 9],
        ] as const) {
          const from = frame / exact;
          const short: Clip[] = [{ path: source, from, to: from + 0.2 }];
          const got = [
            await first([{ ...(short[0] as Clip), ...drawn }], { fps: 30 }),
            await first(await proxied(short), { fps: 30, draft: true, size: "2560x1440" }),
            numbers((await still(join(dir, "home"), source, from, 320)) ?? "")[0],
          ];
          for (const every of [999, 0.05]) {
            const said = await frames(source, every, { from, to: from + 0.12 });
            got.push(numbers(said.match(/\] (.+)/)?.[1] ?? "")[0]);
          }
          // Copied: the output's frames are as long as the source's.
          if (frame < 9) got.push(await first([{ path: source, from, to: from + 3 / exact }], {}));
          expect([from, ...got]).toEqual([from, ...got.map(() => want)]);
        }
      }, 120_000);
});
