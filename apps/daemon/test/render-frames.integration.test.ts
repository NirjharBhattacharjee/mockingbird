import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findChrome } from "../src/install/chrome.ts";
import { render } from "../src/render/cut.ts";

/**
 * What's laid over the cut shows for the frames it was given, no more and no
 * fewer, whichever way it's rendered (#835). Counted in the finished file.
 */
const chrome = process.env.MOCKINGBIRD_CHROME || findChrome();

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION || !chrome)(
  "the frames a layer covers (integration)",
  () => {
    const ffmpeg = (...args: string[]) => {
      const made = Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", ...args]);
      if (made.exitCode !== 0) throw new Error(made.stderr.toString());
      return made.stdout;
    };
    /** Each stretch of frames that isn't the plain grey, as [first, count, its frames' brightness]. */
    const shown = (file: string) => {
      const mean = "scale=1:1:flags=area,format=gray";
      const luma = [
        ...ffmpeg("-i", file, "-vf", mean, "-fps_mode", "passthrough", "-f", "rawvideo", "-"),
      ];
      const runs: [number, number, number[]][] = [];
      luma.forEach((v, i) => {
        if (v === 48) return;
        const last = runs.at(-1);
        if (last && last[0] + last[1] === i) {
          last[1]++;
          last[2].push(v);
        } else runs.push([i, 1, [v]]);
      });
      return runs;
    };

    for (const [rate, fps] of [
      ["24", 24],
      ["25", 25],
      ["30000/1001", 29.97],
      ["30", 30],
    ] as const) {
      test(`${fps} fps: the same frames cached, uncached and in a draft`, async () => {
        const dir = mkdtempSync(join(tmpdir(), "mb-frames-"));
        const saved = [process.env.MOCKINGBIRD_HOME, process.env.MOCKINGBIRD_CHROME];
        try {
          process.env.MOCKINGBIRD_HOME = join(dir, "home");
          process.env.MOCKINGBIRD_CHROME = chrome;
          const grey = `color=0x303030:s=160x120:r=${rate}:d=20`;
          const [source, white, still, ramp] = ["s.mp4", "w.mp4", "w.png", "r.mp4"].map((f) =>
            join(dir, f),
          ) as [string, string, string, string];
          const yuv = ["-pix_fmt", "yuv420p"];
          ffmpeg(...["-f", "lavfi", "-i", grey, "-f", "lavfi", "-i", "sine=d=20"], ...yuv, source);
          ffmpeg("-f", "lavfi", "-i", `color=white:s=160x120:r=${rate}:d=3`, ...yuv, white);
          ffmpeg("-i", white, "-frames:v", "1", still);
          // Its frame n is 4n + 90 bright, so a frame shown twice or skipped is seen.
          const lum = `color=black:s=160x120:r=${rate}:d=1,format=gray,geq=lum='90+4*N'`;
          ffmpeg("-f", "lavfi", "-i", lum, ...yuv, "-crf", "1", ramp);

          const f = Math.round(fps);
          const at = (frame: number) => {
            const [n = 30, d = 1] = rate.split("/").map(Number);
            return (frame * d) / n;
          };
          const span = (from: number, to: number) => ({ from: at(from), to: at(to) });
          // Two clips joined by a transition, then one that starts a segment of its own.
          const clips = [
            { from: 1, to: 1 + at(6 * f) },
            {
              ...{ from: 2, to: 2 + at(7 * f) },
              transition: { type: "dissolve", duration: at(10) },
            },
            { from: 3, to: 3 + at(7 * f) },
          ];
          const seam = 13 * f - 10;
          const want: [number, number][] = [
            [0, 10],
            [f + 7, f],
            [3 * f + 1, f - 2],
            [4 * f + 5, f - 1],
            [5 * f + 8, f],
            [7 * f + 1, 13],
            [8 * f + 4, f],
            [10 * f + 5, f - 2],
            [seam - f, f],
            [seam + 5, 20],
            [seam + 2 * f, f],
            [seam + 4 * f, 17],
            [seam + 5 * f, f - 2],
          ];
          const s = want.map(([from, n]) => span(from, from + n));
          const box = { x: 0, y: 0, w: 0.5, h: 0.5 };
          const srt = (t: number) => new Date(Math.round(t * 1000)).toISOString().slice(11, 23);
          const cues = [s[7], s[12]].map(
            (c, i) => `${i + 1}\n${srt(c?.from ?? 0)} --> ${srt(c?.to ?? 0)}\nMMMM MMMM\n`,
          );
          const effects = [{ name: "color", exposure: 1 }];
          const layers = {
            inserts: [
              { ...s[0], path: still },
              { ...s[1], path: ramp },
              { ...s[2], path: white, box },
              { ...s[3], path: white, blend: "screen" },
              { ...s[8], path: ramp },
              { ...s[10], path: still },
              // A quarter of a frame past an edge at both ends covers whole frames only.
              {
                from: at(want[11]?.[0] ?? 0) - at(1) / 4,
                to: at(seam + 4 * f + 16.75),
                path: white,
              },
            ],
            adjust: [
              { ...s[4], effects },
              { ...s[5], effects },
              { ...s[9], effects },
            ],
            texts: [{ ...s[6], text: "MMMM MMMM", y: 0.5 }],
            captions: cues.join("\n").replaceAll(".", ","),
          };
          for (const way of [{}, { cache: true }, { draft: true }, { cache: true, draft: true }]) {
            const out = join(dir, `${JSON.stringify(way).replace(/\W/g, "")}.mp4`);
            const given = structuredClone({ clips, layers });
            const said = await render(source, given.clips, {
              ...{ ...given.layers, ...way, fps, out },
            } as Parameters<typeof render>[2]);
            if ("cache" in way) expect(said).toContain("0 of 2 segments reused");
            const got = shown(out);
            expect(got.map(([from, n]) => [from, n])).toEqual(want);
            // No black frame flashes, and an insert's own frames come in order from its first.
            expect(Math.min(...got.flatMap(([, , v]) => v))).toBeGreaterThan(48);
            for (const [, , luma] of [got[1], got[8]] as [number, number, number[]][]) {
              luma.forEach((v, i) => {
                expect(Math.abs(v - (luma[0] ?? 0) - 4 * i)).toBeLessThanOrEqual(2);
              });
              expect(Math.abs((luma[0] ?? 0) - 90)).toBeLessThanOrEqual(3);
            }
          }
        } finally {
          for (const [i, name] of ["MOCKINGBIRD_HOME", "MOCKINGBIRD_CHROME"].entries()) {
            if (saved[i] === undefined) delete process.env[name];
            else process.env[name] = saved[i];
          }
          rmSync(dir, { recursive: true, force: true });
        }
      }, 60_000);
    }
  },
);
