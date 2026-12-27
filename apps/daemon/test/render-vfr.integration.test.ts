import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { captionStyle } from "@mockingbird/captions";
import { heldFrom, ON_TIME, probe } from "../src/inspect/probe.ts";
import { mcpTools } from "../src/mcp/tools.ts";
import { render } from "../src/render/cut.ts";
import { inPieces, readHeld } from "../src/render/pieces.ts";
import { place } from "../src/render/place.ts";
import { renderProject } from "../src/render/project.ts";
import { proxied } from "../src/render/proxy.ts";
import { segmented } from "../src/render/segmented.ts";
import type { Clip, Shaped } from "../src/render/types.ts";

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
    /** Each frame's time in `file`, from its start: with AAC in an .mkv, ffmpeg 8.0 has that before 0. */
    const frameTimes = (file: string) => {
      const out = Bun.spawnSync([
        ...["ffprobe", "-v", "error", "-select_streams", "v:0"],
        ...["-show_entries", "frame=pts_time:format=start_time", "-of", "json", file],
      ]);
      const { frames, format } = JSON.parse(out.stdout.toString());
      return (frames as { pts_time: string }[]).map((f) => Number(f.pts_time) - format.start_time);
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

    /** `frames` numbered frames, each at `at` seconds, with a rising tone from 0 s: the same sound never comes twice. */
    const rising = (name: string, at: string, frames: number, size = "160:120") => {
      const file = join(dir, name);
      const pic = `color=black:s=160x120:r=30:d=45,geq=lum='${STRIPES}':cb=128:cr=128`;
      const tone = "aevalsrc='0.5*sin(2*PI*(200+20*t)*t)':s=48000:d=27";
      ffmpeg(
        ...["-f", "lavfi", "-i", pic, "-f", "lavfi", "-i", tone, "-frames:v", String(frames)],
        ...["-vf", `scale=${size}:flags=neighbor,settb=1/90000,setpts='round((${at})*90000)'`],
        ...["-fps_mode", "passthrough", "-enc_time_base", "1/90000"],
        ...["-video_track_timescale", "90000", "-c:v", "libx264", "-preset", "ultrafast"],
        ...["-pix_fmt", "yuv420p", "-c:a", "aac", "-y", file],
      );
      return file;
    };
    /** Drafts `clip` in cached pieces and in one pass: how many frames differ, and the most a sample does, `late` s on. */
    const against = async (clip: Clip, late = 0) => {
      const [out, whole] = [join(dir, "pieces-out.mp4"), join(dir, "whole-out.mp4")];
      for (const [file, cache] of [
        [out, true],
        [whole, false],
      ] as const) {
        rmSync(file, { force: true });
        await render(clip.path as string, [clip], { cache, draft: true, fps: 30, out: file });
      }
      const [a, b] = [numbers(out), numbers(whole)];
      expect(a).toHaveLength(b.length);
      const sound = (file: string) => {
        const raw = ffmpeg("-i", file, "-map", "0:a", "-ac", "1", "-f", "f32le", "-");
        return new Float32Array(new Uint8Array(raw).buffer);
      };
      const [x, y] = [sound(out), sound(whole)];
      const lag = Math.round(late * 48000);
      let most = 0;
      // Not the last tenth of a second: the two can end a few samples apart.
      for (let i = 0; i < y.length - 4800; i++) {
        if (i + lag < 0) continue;
        most = Math.max(most, Math.abs((x[i + lag] ?? 0) - (y[i] as number)));
      }
      return { frames: a.filter((n, i) => n !== b[i]).length, most };
    };

    test("a draft through a proxy on a steady rate, of a source that isn't, matches one pass (#1036)", async () => {
      // 30 a second for 25 s and then 24, its picture 0.8 s late: only the proxy's stretch is steady.
      const at = "0.8+if(lt(N,750),N/30,25+(N-750)/24)";
      const path = rising("steady-start.mp4", at, 770, "1440:1100");
      expect((await probe(path)).grid).toBeUndefined();
      for (const from of [0, 1, 1.017]) {
        const [clip] = await proxied([{ path, from, to: 24 }]);
        const { grid } = await probe(clip?.path as string);
        expect(grid).toBeDefined();
        // A sample of rounding is 0.07 to 0.14 of this tone; 6 ms of it is 0.78.
        // Cut on the proxy's grid, its sound starts with its first frame, and is no further off after a join.
        const [first] = inPieces(place([clip as Clip], 30), 30, () => grid);
        // One from before its picture stays whole, with no sound of its own.
        const { from: heard } = (first as Shaped).sound ?? (clip as Clip);
        const shift = (clip as Clip).from - heard;
        const { frames, most } = await against(clip as Clip, shift);
        expect([from, frames, most < 0.2 || most]).toEqual([from, 0, true]);
      }
    }, 120_000);

    test("no sound is heard twice in a clip from before its picture (#1036)", async () => {
      const path = rising("late.mp4", `0.3+N/30+${tick}`, 780);
      const { frames, most } = await against({ path, from: 0, to: 25 });
      expect(frames).toBe(0);
      expect(most).toBeLessThan(0.05);
    }, 60_000);

    test("a piece whose held frame can't be found isn't kept: it's one pass instead (#1036)", async () => {
      // No picture until 20 s, so none at the second piece's start.
      const path = rising("nothing.mp4", `20+N/30+${tick}`, 60);
      const cache = join(dir, "home", "cache", "segments");
      const kept = () => (existsSync(cache) ? readdirSync(cache).length : 0);
      const pieces = [{ from: 10, to: 20, piece: true, held: undefined }];
      expect(await readHeld(pieces, path)).toBe(false);
      const before = kept();
      const clips = place([{ from: 0, to: 25, held: 0 }], 30);
      const said = await segmented(path, clips, {
        ...{ audio: true, size: "160x120", fps: 30, cues: [], captionsY: 0.7, kind: "short" },
        ...{ style: captionStyle(undefined), texts: [], inserts: [], adjust: [], sounds: [] },
        ...{ out: join(dir, "nothing-out.mp4"), named: "nothing", check: async () => undefined },
      });
      expect(said).toBeUndefined();
      // Only the first piece, which its clip's own frame opens.
      expect(kept() - before).toBe(1);
    }, 60_000);

    test("the frame on screen at a time is found past B-frames", async () => {
      const file = phone("160x120");
      const at = frameTimes(file);
      const ts = Array.from({ length: 30 }, (_, i) => 0.2 + i * 0.1037);
      const held = await Promise.all(ts.map((t) => heldFrom(file, t, 0)));
      expect(held).toEqual(ts.map((t) => at.findLast((s) => s <= t + ON_TIME)));
    }, 60_000);
  },
);
