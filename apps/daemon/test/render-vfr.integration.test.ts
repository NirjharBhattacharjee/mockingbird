import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { heldFrom, ON_TIME, probe } from "../src/inspect/probe.ts";
import { mcpTools } from "../src/mcp/tools.ts";
import { render } from "../src/render/cut.ts";
import { place } from "../src/render/place.ts";
import { renderProject } from "../src/render/project.ts";
import type { Clip } from "../src/render/types.ts";

/**
 * Frame for frame, a clip of a phone's video is what was on screen at each
 * moment of it (#851). The source is HEVC with B-frames on a 600 timescale,
 * each frame up to 4 ms either side of its place, and draws its own number
 * in sixteen stripes.
 */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)(
  "a phone's jittered video (integration)",
  () => {
    let dir = "";
    const saved = process.env.MOCKINGBIRD_HOME;
    const ffmpeg = (...args: string[]) => {
      const made = Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", ...args]);
      if (made.exitCode !== 0) throw new Error(made.stderr.toString());
      return made.stdout;
    };
    beforeAll(() => {
      dir = mkdtempSync(join(tmpdir(), "mb-vfr-"));
      process.env.MOCKINGBIRD_HOME = join(dir, "home");
    });
    afterAll(() => {
      if (saved === undefined) delete process.env.MOCKINGBIRD_HOME;
      else process.env.MOCKINGBIRD_HOME = saved;
      rmSync(dir, { recursive: true, force: true });
    });

    /** Each frame's number, in sixteen stripes. */
    const STRIPES = "255*mod(floor(N/pow(2,floor(X*16/W))),2)";
    /** 8 s at 30 a second, `size` (over 1080 lines is proxied in a draft), with a tone. */
    const phone = (size: string) => {
      const file = join(dir, `phone-${size}.mov`);

      const jitter = "0.001*(mod(N*5,9)-4)";
      ffmpeg(
        ...[
          "-f",
          "lavfi",
          "-i",
          `color=black:s=${size}:r=30:d=8,geq=lum='${STRIPES}':cb=128:cr=128`,
        ],
        ...[
          "-f",
          "lavfi",
          "-i",
          "sine=d=8",
          "-vf",
          `settb=1/600,setpts='round((N/30+${jitter})*600)'`,
        ],
        ...["-fps_mode", "passthrough", "-enc_time_base", "1/600", "-video_track_timescale", "600"],
        ...["-c:v", "libx265", "-preset", "ultrafast", "-x265-params", "log-level=none:bframes=4"],
        ...["-tag:v", "hvc1", "-pix_fmt", "yuv420p", "-c:a", "aac", "-y", file],
      );
      return file;
    };
    /** Each frame's number, read from its stripes. */
    const numbers = (file: string) => {
      const raw = ffmpeg(
        ...["-i", file, "-vf", "scale=16:1:flags=area,format=gray", "-fps_mode", "passthrough"],
        ...["-f", "rawvideo", "-"],
      );
      return Array.from({ length: raw.length / 16 }, (_, i) =>
        [...raw.subarray(i * 16, i * 16 + 16)].reduce((n, v, b) => n | (v > 128 ? 1 << b : 0), 0),
      );
    };
    /** Each frame's time in `file`. */
    const frameTimes = (file: string) => {
      const out = Bun.spawnSync([
        ...["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "frame=pts_time"],
        ...["-of", "csv=p=0", file],
      ]);
      return out.stdout.toString().trim().split("\n").map(Number.parseFloat);
    };

    /** How many of `out`'s frames aren't the source's on screen at their time, of how many. */
    const wrong = (file: string, clips: Clip[], out: string, fps = 30) => {
      const [at, shown] = [frameTimes(file), numbers(file)];
      const onScreen = (t: number) => shown[at.findLastIndex((s) => s <= t + ON_TIME)];
      const want = place(clips, fps).flatMap((c) =>
        Array.from({ length: c.frames }, (_, k) => onScreen(c.from + (k * (c.speed ?? 1)) / fps)),
      );
      const got = numbers(out);
      expect(got).toHaveLength(want.length);
      return got.filter((n, i) => n !== want[i]).length;
    };

    test("every frame is the one on screen at its time, in every kind of render", async () => {
      const file = phone("160x120");
      // Off a grid: a tick off is a frame off at a cut.
      expect((await probe(file)).grid).toBeUndefined();
      // A J cut, then an L cut on the last clip.
      const clips: Clip[] = [
        { from: 2, to: 3 },
        { from: 4.017, to: 5.2, speed: 1.5 },
        { from: 0.51, to: 1.4, sound: { from: 0.4, to: 1.4 } },
        { from: 6.003, to: 7, sound: { from: 6.003, to: 7.2 } },
      ];
      const out = join(dir, "out.mp4");
      for (const way of [{}, { draft: true }, { cache: true }, { cache: true, draft: true }]) {
        rmSync(out, { force: true });
        await render(file, clips, { ...way, fps: 30, out });
        expect([way, wrong(file, clips, out)]).toEqual([way, 0]);
      }
      // 102 clips are rendered in two batches.
      const many = Array(51).fill(clips.slice(0, 2)).flat();
      rmSync(out, { force: true });
      await render(file, many, { draft: true, fps: 30, out });
      expect(wrong(file, many, out)).toBe(0);
    }, 120_000);

    test("a project's draft through a proxy keeps each frame's time", async () => {
      const file = phone("1440x1100");
      const at = frameTimes(file);
      // On the frame whose time less a millisecond, then plus it, comes back a hair over: its
      // proxy's clip opens 3e-16 s in, which -ss refuses written out in full.
      const noisy = at.find((t) => t > 6 && t - (t - 1e-3) - 1e-3 > 0) as number;
      const from = Math.ceil(noisy * 1000) / 1000;
      const clips: Clip[] = [
        { from: 2, to: 3 },
        { from: 4.017, to: 5.2, speed: 1.5 },
        { from, to: from + 0.5 },
      ];
      const project = join(dir, "proxied.json");
      const edit = mcpTools(
        async () => ({}),
        () => {},
      ).find((t) => t.name === "edit");
      await edit?.run({
        project,
        ops: [
          ...clips.map((c) => ({ op: "add", type: "clip", path: file, ...c })),
          { op: "set", look: { skipped: true }, fps: 30 },
        ],
      });
      const out = join(dir, "proxied.mp4");
      await renderProject(project, () => {}, out, true);
      expect(wrong(file, clips, out)).toBe(0);
    }, 120_000);

    // H.264, each frame off its place, the last two on, so ffprobe says 30/1 and 30/1:
    // up to 2 ticks of a phone's 1/600 s clock, and up to 4 ms of a 1/90000 one.
    for (const [scale, off] of [
      [600, "mod(N*3,5)-2"],
      [90000, "90*(mod(N*5,9)-4)"],
    ] as const) {
      test(`a file on a 1/${scale} clock whose two rates agree is read, not trusted`, async () => {
        const file = join(dir, `steady-${scale}.mov`);
        const at = `N*${scale / 30}+if(N*lt(N,238),${off},0)`;
        ffmpeg(
          ...["-f", "lavfi", "-i", `color=black:s=160x120:r=30:d=8,geq=lum='${STRIPES}'`],
          ...["-vf", `settb=1/${scale},setpts='${at}'`, "-fps_mode", "passthrough"],
          ...["-enc_time_base", `1/${scale}`, "-video_track_timescale", String(scale)],
          ...["-c:v", "libx264", "-bf", "0", "-pix_fmt", "yuv420p", "-y", file],
        );
        const rates = Bun.spawnSync([
          ...["ffprobe", "-v", "error", "-select_streams", "v:0"],
          ...["-show_entries", "stream=r_frame_rate,avg_frame_rate", "-of", "csv=p=0", file],
        ]);
        expect(rates.stdout.toString().trim()).toBe("30/1,30/1");
        expect((await probe(file)).grid).toBeUndefined();
        const clips: Clip[] = [{ from: 2, to: 6 }];
        const out = join(dir, `steady-${scale}-out.mp4`);
        await render(file, clips, { fps: 30, out });
        expect(wrong(file, clips, out)).toBe(0);
      }, 60_000);
    }

    // 32 s of numbered frames, each at `at` seconds, with a tone from 0 s.
    const tick = "lt(mod(N*7919,5),2)/600";
    for (const [name, ext, rate, at] of [
      ["a tick off 30", "mov", 30, `N/30+${tick}`],
      ["a tick off 29.97", "mp4", 29.97, `N*1001/30000+${tick}`],
      ["a tick off 59.94", "mov", 59.94, `N*1001/60000+${tick}`],
      ["24 a second, then 30", "mp4", 30, "if(lt(N,360),N/24,15+(N-360)/30)"],
      ["24 a second, then 30, as Matroska", "mkv", 24, "if(lt(N,360),N/24,15+(N-360)/30)"],
      ["one frame missing where a piece starts", "mp4", 30, "(N+gte(N,402))/30"],
      ["nothing for 12 s, over a whole piece", "mkv", 30, "N/30+12*gte(N,250)"],
      ["a picture that starts late", "mov", 30, `0.3+N/30+${tick}`],
    ] as const) {
      test(`in pieces, every frame is the one on screen: ${name} (.${ext}, #1036)`, async () => {
        const file = join(dir, `pieces.${ext}`);
        const n = Math.ceil(32 * Math.max(rate, 30));
        const pic = `color=black:s=160x120:r=${rate}:d=45,geq=lum='${STRIPES}':cb=128:cr=128`;
        ffmpeg(
          ...["-f", "lavfi", "-i", pic, "-f", "lavfi", "-i", "sine=d=32:sample_rate=48000"],
          ...["-vf", `settb=1/90000,setpts='round((${at})*90000)'`, "-frames:v", String(n)],
          ...["-fps_mode", "passthrough", "-enc_time_base", "1/90000"],
          ...(ext === "mkv" ? [] : ["-video_track_timescale", "90000"]),
          ...["-c:v", "libx264", "-preset", "ultrafast", "-bf", "2", "-pix_fmt", "yuv420p"],
          ...["-c:a", "aac", "-y", file],
        );
        expect((await probe(file)).grid).toBeUndefined();
        const draft = (to: number, out: string, cache = true) => {
          rmSync(out, { force: true });
          return render(file, [{ from: 0.417, to }], { cache, draft: true, fps: rate, out });
        };
        const [out, whole] = [join(dir, `pieces-${ext}.mp4`), join(dir, `whole-${ext}.mp4`)];
        expect(await draft(31.3, out)).toContain("0 of 3 segments reused");
        expect(wrong(file, [{ from: 0.417, to: 31.3 }], out, rate)).toBe(0);
        await draft(31.3, whole, false);
        expect(numbers(out)).toEqual(numbers(whole));
        // The tone carries on through the joins: a sample of silence in it clicks. Matroska times
        // its sound to the millisecond, so its pieces can meet a fraction of one off.
        if (ext !== "mkv") {
          const af = "highpass=f=2000,highpass=f=2000,atrim=1:30,astats";
          const said = Bun.spawnSync([
            "ffmpeg",
            "-nostdin",
            "-i",
            out,
            "-af",
            af,
            "-f",
            "null",
            "-",
          ]);
          const peak = /Peak level dB: (\S+)/.exec(said.stderr.toString())?.[1];
          expect(Number(peak)).toBeLessThan(-35);
        }
        // A trim of the end draws only the last piece again.
        expect(await draft(30.3, out)).toContain("2 of 3 segments reused");
        expect(wrong(file, [{ from: 0.417, to: 30.3 }], out, rate)).toBe(0);
      }, 120_000);
    }

    test("the frame on screen at a time is found past B-frames", async () => {
      const file = phone("160x120");
      const at = frameTimes(file);
      const ts = Array.from({ length: 30 }, (_, i) => 0.2 + i * 0.1037);
      const held = await Promise.all(ts.map((t) => heldFrom(file, t, 0)));
      expect(held).toEqual(ts.map((t) => at.findLast((s) => s <= t + ON_TIME)));
    }, 60_000);
  },
);
