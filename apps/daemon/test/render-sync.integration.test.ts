import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { captionStyle, parseSrt } from "@mockingbird/captions";
import { wordCaptions } from "../src/captions/cues.ts";
import { heldFrom } from "../src/inspect/probe.ts";
import { findChrome } from "../src/install/chrome.ts";
import { mcpTools } from "../src/mcp/tools.ts";
import { timeline } from "../src/render/camera.ts";
import { render } from "../src/render/cut.ts";
import { misfit } from "../src/render/misfit.ts";
import { place } from "../src/render/place.ts";
import { renderProject } from "../src/render/project.ts";
import { segmented } from "../src/render/segmented.ts";
import type { Clip } from "../src/render/types.ts";

/**
 * Picture and sound at every cut, against the timeline, in every kind of
 * render (#837). Clips alternate between a dark, silent half of the source
 * and a bright half with a tone, so a cut is seen in both.
 */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)(
  "picture and sound in step (integration)",
  () => {
    let dir = "";
    // In the real home, which the empty one below hides.
    const found = findChrome();
    const saved = process.env.MOCKINGBIRD_HOME;
    const ffmpeg = (...args: string[]) => {
      const made = Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", ...args]);
      if (made.exitCode !== 0) throw new Error(made.stderr.toString());
      return made.stdout;
    };
    beforeAll(() => {
      dir = mkdtempSync(join(tmpdir(), "mb-sync-"));
      process.env.MOCKINGBIRD_HOME = join(dir, "home");
    });
    afterAll(() => {
      if (saved === undefined) delete process.env.MOCKINGBIRD_HOME;
      else process.env.MOCKINGBIRD_HOME = saved;
      rmSync(dir, { recursive: true, force: true });
    });

    /** The source at `rate`; `uneven` drops most of its frames, as a screen recording does. */
    const source = (rate: string, uneven = false, halves = 15) => {
      const file = join(dir, `${rate.replace("/", "-")}${uneven}${halves}.mp4`);
      const half = (grey: string) => `color=${grey}:s=160x120:r=${rate}:d=${halves}`;
      const drop = uneven ? ",select='not(mod(n,7)*mod(n,5))'" : "";
      ffmpeg(
        ...[
          "-f",
          "lavfi",
          "-i",
          `${half("0x303030")}[a];${half("0xd0d0d0")}[b];[a][b]concat${drop}`,
        ],
        ...[
          "-f",
          "lavfi",
          "-i",
          `aevalsrc='0.4*gte(t,${halves})*sin(2*PI*1000*t)':d=${2 * halves}:s=48000`,
        ],
        ...(uneven ? ["-fps_mode", "passthrough"] : []),
        ...["-g", "30", "-pix_fmt", "yuv420p", "-y", file],
      );
      return file;
    };

    /** `n` clips as cuts at word edges make them: any length, to the millisecond. */
    const words = (n: number, more: (i: number) => Partial<Clip> = () => ({})): Clip[] => {
      let x = 7;
      const next = () => {
        x = (x * 48271) % 2147483647;
        return x / 2147483647;
      };
      const ms = (t: number) => Math.round(t * 1000) / 1000;
      return Array.from({ length: n }, (_, i) => {
        const from = ms((i % 2 ? 16 : 1) + next() * 10);
        return { from, to: ms(from + 0.2 + next() * 0.3), ...more(i) };
      });
    };
    /** J and L cuts of 70 and 60 ms, by turns, between `clips`. */
    const led = (clips: Clip[]) => {
      const lead = (i: number) =>
        i > 0 && i < clips.length ? ([0, 0, 0.07, -0.06][i % 4] ?? 0) : 0;
      return clips.map((c, i) => {
        const speed = c.speed ?? 1;
        const sound = { from: c.from - lead(i) * speed, to: c.to - lead(i + 1) * speed };
        return lead(i) || lead(i + 1) ? { ...c, sound } : c;
      });
    };
    const fade = { transition: { type: "fade", duration: 0.1 } };

    /** Whether `file`'s sound, through `filter`, is loud, 2 ms at a time. All of it is decoded: a file's own length hides faults. */
    const loud = (file: string, filter = "anull") => {
      const mono = ["-map", "0:a", "-af", filter, "-ac", "1", "-ar", "48000", "-f", "f32le", "-"];
      const pcm = new Float32Array(new Uint8Array(ffmpeg("-i", file, ...mono)).buffer);
      const top = pcm.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
      return Array.from({ length: Math.floor(pcm.length / 96) }, (_, i) =>
        pcm.subarray(i * 96, i * 96 + 96).some((v) => Math.abs(v) > top / 4),
      );
    };

    /** Each of `file`'s frames' mean brightness, 0 to 255. */
    const means = (file: string) => {
      const gray = ["-vf", "scale=1:1:flags=area,format=gray", "-fps_mode", "passthrough"];
      return [...ffmpeg("-i", file, ...gray, "-f", "rawvideo", "-")];
    };

    /** How far `file` is from `clips`' timeline, in frames: its lengths, and the worst of its cuts. */
    const off = (file: string, clips: Clip[], fps: number) => {
      const bright = means(file).map((v) => v > 128);
      const heard = loud(file);
      const { starts, length } = timeline(clips);
      /** How far from `t` the nearest change to `on` is, in seconds. */
      const change = (seen: boolean[], rate: number, t: number, on: boolean) => {
        let best = Number.POSITIVE_INFINITY;
        seen.forEach((v, i) => {
          if (i && v === on && seen[i - 1] !== on) best = Math.min(best, Math.abs(i / rate - t));
        });
        return best;
      };
      let [picture, sound] = [0, 0];
      for (const [i, c] of clips.entries()) {
        if (!i || c.transition) continue;
        const start = starts[i] as number;
        const lead = c.sound ? (c.from - c.sound.from) / (c.speed ?? 1) : 0;
        picture = Math.max(picture, change(bright, fps, start, i % 2 === 1) * fps);
        sound = Math.max(sound, change(heard, 500, start - lead, i % 2 === 1) * fps);
      }
      return {
        ...{ picture, sound },
        ends: [bright.length / fps, heard.length / 500].map((s) => Math.abs(s - length) * fps),
      };
    };

    /** Each stretch of frames of one brightness: dark, bright, or white. */
    const shown = (out: string) => {
      const runs: [string, number][] = [];
      for (const v of means(out)) {
        const name = v < 100 ? "dark" : v < 230 ? "bright" : "white";
        const last = runs.at(-1);
        if (last?.[0] === name) last[1]++;
        else runs.push([name, 1]);
      }
      return runs;
    };

    /** `clips` in every kind of render that takes them, each in step within 20 s. */
    const check = async (file: string, clips: Clip[], fps: number) => {
      const effects = [{ name: "vignette" }];
      const ways = {
        "one pass": { draft: true },
        cached: { cache: true, effects },
        "cached draft": { cache: true, draft: true },
        // Nothing to draw: its picture is copied where it can be (#166).
        ...(clips.some((c) => c.transition || c.sound || c.speed) ? {} : { copied: {} }),
      };
      for (const [way, { effects: drawn, ...look }] of Object.entries<{
        effects?: typeof effects;
        draft?: boolean;
        cache?: boolean;
      }>(ways)) {
        const out = join(dir, "out.mp4");
        rmSync(out, { force: true });
        const given = clips.map((c) => ({ ...c, ...(drawn && { effects: drawn }) }));
        const late = Bun.sleep(20_000).then(() => "hung");
        const said = await Promise.race([render(file, given, { ...look, fps, out }), late]);
        expect([way, said]).not.toEqual([way, "hung"]);
        // Cached, not fallen back to one pass.
        if (look.cache) expect(said).toContain("segments reused");
        const { picture, sound, ends } = off(out, clips, fps);
        expect({ way, picture: picture <= 0.51, was: picture }).toMatchObject({
          way,
          picture: true,
        });
        // The sound is read 2 ms at a time, and AAC smears an edge by a few more.
        expect({ way, sound: sound <= 0.75, was: sound }).toMatchObject({ way, sound: true });
        for (const end of ends) expect(end).toBeLessThan(1);
      }
    };

    /** Drawn once and kept: a second cached render of `clips` reuses every segment. */
    const reusesAll = async (file: string, clips: Clip[], fps: number) => {
      const out = join(dir, "again.mp4");
      rmSync(out, { force: true });
      const said = await render(file, clips, { cache: true, draft: true, fps, out });
      const [, used, of] = said.match(/(\d+) of (\d+) segments reused/) ?? [];
      expect([used, Number(of) > 0]).toEqual([of, true]);
    };

    test("60 clips of any length, cut plain and with a fade, and 120 in batches", async () => {
      const at30 = source("30");
      // Plain, in one pass, ffmpeg never finished: the sound ended a second before the picture.
      await check(at30, words(60), 30);
      await check(
        at30,
        words(60, (i) => (i === 30 ? fade : {})),
        30,
      );
      await check(at30, led(words(120, (i) => (i === 60 ? fade : {}))), 30);
    }, 120_000);

    test("a segment or a join of the wrong length renders in one pass instead", async () => {
      const file = source("30");
      const clips = words(8);
      const home = process.env.MOCKINGBIRD_HOME;
      process.env.MOCKINGBIRD_HOME = join(dir, "fallback-home");
      try {
        const go = (wrong: (f: string) => boolean) =>
          segmented(file, place(clips, 30), {
            ...{ audio: true, size: "160x120", fps: 30, cues: [], captionsY: 0.7 },
            ...{ style: captionStyle(undefined), texts: [], inserts: [], adjust: [], sounds: [] },
            ...{ out: join(dir, "fallback.mp4"), named: "fallback", kind: "short" },
            check: async (f) => (wrong(f) ? "it has 1 frames, not 2" : undefined),
          });
        // A fresh segment: nothing goes in the cache.
        expect(await go((f) => f.includes(".part."))).toBeUndefined();
        const cache = join(dir, "fallback-home", "cache", "segments");
        expect(readdirSync(cache).filter((f) => f.endsWith(".mkv"))).toEqual([]);
        // The join, every segment in it right: none is removed.
        expect(await go((f) => f.endsWith("joined.mkv"))).toBeUndefined();
        const kept = readdirSync(cache).filter((f) => f.endsWith(".mkv"));
        expect(kept.length).toBeGreaterThan(0);
        expect(await go(() => false)).toContain(`${kept.length} of ${kept.length} segments reused`);
      } finally {
        process.env.MOCKINGBIRD_HOME = home;
      }
    }, 60_000);

    test("a long clip, cut in cached pieces, then a J cut", async () => {
      // The first clip is in two pieces (its source is cut every 10 s); the second's sound starts 0.5 s early.
      const clips = [
        { from: 0, to: 19.9 },
        { from: 26, to: 29, sound: { from: 25.5, to: 29 } },
      ];
      await check(source("30", false, 20), clips, 30);
    }, 60_000);

    test("a J cut that takes all of a last piece's sound keeps its clip whole (#845)", async () => {
      // The most a lead can be, 5 s, after a clip whose last piece is as short as it can be, 5 s.
      const clips = [
        { from: 0, to: 15 },
        { from: 26, to: 29, sound: { from: 21, to: 29 } },
      ];
      for (const fps of [30, 29.97]) {
        const file = source(fps === 30 ? "30" : "30000/1001", false, 20);
        await check(file, clips, fps);
        await reusesAll(file, clips, fps);
      }
    }, 60_000);

    test("an L cut on the last clip, into a fade and at a batch's edge, is cached (#853)", async () => {
      const file = source("30");
      const tail = (c: Clip, more: number) => ({ ...c, sound: { from: c.from, to: c.to + more } });
      const edits: Clip[][] = [
        [{ from: 1, to: 3 }, tail({ from: 16, to: 18 }, 0.4)],
        // The first's sound runs on under the fade, and the second's past the end.
        [tail({ from: 1, to: 3 }, 0.3), tail({ from: 16, to: 18, ...fade }, 0.4)],
        // A segment holds 100 clips at most: the 100th's tail ends where the 101st starts.
        words(101).map((c, i) => (i === 99 || i === 100 ? tail(c, 0.2) : c)),
      ];
      const home = process.env.MOCKINGBIRD_HOME;
      try {
        for (const [k, clips] of edits.entries()) {
          process.env.MOCKINGBIRD_HOME = join(dir, `lcut-home-${k}`);
          await check(file, clips, 30);
          await reusesAll(file, clips, 30);
        }
        // The first edit's one segment: 120 frames, and 132 of sound, 12 of them the L cut's. A
        // segment that isn't what it should be is still caught.
        const cache = join(dir, "lcut-home-0", "cache", "segments");
        const [one] = readdirSync(cache).filter((f) => f.endsWith(".mkv"));
        const segment = join(cache, one as string);
        expect(await misfit(segment, 120, 30, 132)).toBeUndefined();
        expect(await misfit(segment, 120, 30, 120)).toBe("it has 4.400 s of sound, not 4.000");
        expect(await misfit(segment, 121, 30, 132)).toBe("it has 120 frames, not 121");
      } finally {
        process.env.MOCKINGBIRD_HOME = home;
      }
    }, 120_000);

    test("24, 25 and 29.97 a second, speeds, J and L cuts and fades", async () => {
      for (const [rate, fps] of [
        ["24", 24],
        ["25", 25],
        ["30000/1001", 29.97],
      ] as const) {
        const clips = words(30, (i) => ({
          ...(i % 3 === 1 && { speed: 1.5 }),
          ...((i === 21 || i === 22) && fade),
          // Nearly as long as the clips it joins can be.
          ...(i === 9 && { transition: { type: "fade", duration: 0.19 } }),
        }));
        await check(source(rate), led(clips), fps);
      }
    }, 120_000);

    test("captions start with their words in the finished sound, over looped music", async () => {
      // A beep 0.1 s into every half second is a word, and each clip starts anywhere up to it.
      const file = join(dir, "beeps.mp4");
      ffmpeg(
        ...["-f", "lavfi", "-i", "color=gray:s=160x120:r=30:d=30"],
        ...["-f", "lavfi", "-i"],
        "aevalsrc='0.5*between(mod(t,0.5),0.1,0.16)*sin(2*PI*1000*t)':d=30:s=48000",
        ...["-pix_fmt", "yuv420p", "-y", file],
      );
      const hum = join(dir, "hum.wav");
      ffmpeg("-f", "lavfi", "-i", "sine=frequency=60:duration=1", "-y", hum);
      const ms = (t: number) => Math.round(t * 1000) / 1000;
      const clips = words(59).map((c, i) => ({
        from: ms(i / 2 + (c.from % 0.09)),
        to: ms(i / 2 + 0.2 + (c.to % 0.25)),
        ...(i % 4 === 1 && { speed: 1.25 }),
      }));
      const beeps = clips.map((_, i) => ({
        ...{ word: ` w${i}`, startMs: i * 500 + 100, endMs: i * 500 + 160, probability: 1 },
      }));
      const said = wordCaptions(
        clips,
        clips.map(() => beeps),
        { perCue: 1 },
      );
      const cues = parseSrt(said);
      expect(cues).toHaveLength(59);
      for (const way of [{ draft: true }, { cache: true, draft: true }]) {
        const out = join(dir, "beeps-out.mp4");
        rmSync(out, { force: true });
        const sounds = [{ path: hum, at: 0, volume: 0.05, loop: true, duck: false }];
        await render(file, clips, { ...way, fps: 30, out, sounds });
        const heard = loud(out, "highpass=f=500").flatMap((on, i, all) =>
          on && !all.slice(Math.max(0, i - 10), i).some(Boolean) ? [i / 500] : [],
        );
        expect(heard).toHaveLength(59);
        for (const [i, c] of cues.entries()) {
          // ffmpeg's atempo alone brings a beep up to 18 ms early at this speed.
          const slack = clips[i]?.speed ? 0.024 : 0.006;
          expect(Math.abs(c.start - (heard[i] as number))).toBeLessThan(0.5 / 30 + slack);
        }
      }
    }, 60_000);

    test("a source at another rate, or with frames missing", async () => {
      await check(source("50"), words(30), 30);
      await check(source("30", true), words(30), 30);
    }, 120_000);

    test("a clip of a variable-rate source that starts in a gap shows the frame from before it", async () => {
      // Dark to 2 s, no frames from 2 to 3 s, bright to 4 s, then white with a tone.
      const file = join(dir, "gap.mp4");
      const lum = "if(lt(T,2),32,if(lt(T,4),160,250))";
      ffmpeg(
        ...["-f", "lavfi", "-i", `color=black:s=160x120:r=30:d=8,geq=lum='${lum}':cb=128:cr=128`],
        ...["-f", "lavfi", "-i", "aevalsrc='0.4*gte(t,4)*sin(2*PI*1000*t)':d=8:s=48000"],
        ...["-vf", "select='not(between(t,2,2.99))'", "-fps_mode", "passthrough"],
        ...["-g", "30", "-pix_fmt", "yuv420p", "-y", file],
      );
      // The second is faster, and its sound starts 0.1 s early, in the gap too.
      const two = [
        { from: 2.5, to: 6 },
        { from: 2.2, to: 5, speed: 1.5, sound: { from: 2.1, to: 5 } },
      ];
      const pair: [string, number][] = [
        ["dark", 15],
        ["bright", 30],
        ["white", 60],
        ["dark", 16],
        ["bright", 20],
        ["white", 20],
      ];
      const out = join(dir, "gap-out.mp4");
      // 102 clips are rendered in two batches.
      for (const [n, way] of [
        [1, { draft: true }],
        [1, { cache: true }],
        [1, { cache: true, draft: true }],
        [51, { draft: true }],
      ] as const) {
        rmSync(out, { force: true });
        await render(file, Array(n).fill(two).flat(), { ...way, fps: 30, out });
        expect(shown(out)).toEqual(Array(n).fill(pair).flat());
        // The tone starts with the white: 1.5 s into the first clip and 1.2 s into the second.
        const starts = loud(out).flatMap((on, i, all) => (on && !all[i - 1] ? [i / 500] : []));
        const want = Array.from({ length: n }, (_, k) => [k * 161 + 45, k * 161 + 141]).flat();
        expect(starts.map((s, i) => Math.abs(s - (want[i] as number) / 30) < 0.01)).toEqual(
          want.map(() => true),
        );
      }
    }, 60_000);

    test("a gap at a source's start or end, and B-frames, are read right", async () => {
      // Dark to 2 s, no frames from 2 to 3 s, bright to 4 s, white after; `vf` takes frames out.
      const gapped = (name: string, vf: string, seconds: number, heard: number) => {
        const file = join(dir, name);
        const lum = "if(lt(T,2),32,if(lt(T,4),160,250))";
        ffmpeg(
          ...["-f", "lavfi", "-i", `color=black:s=160x120:r=30:d=${seconds},geq=lum='${lum}'`],
          ...["-f", "lavfi", "-i", `sine=d=${heard}`, "-vf", vf, "-fps_mode", "passthrough"],
          ...["-g", "30", "-pix_fmt", "yuv420p", "-y", file],
        );
        return file;
      };
      const out = join(dir, "edges-out.mp4");
      const go = async (file: string, clips: Clip[], way: object) => {
        rmSync(out, { force: true });
        await render(file, clips, { ...way, fps: 30, out });
        return shown(out);
      };
      // Sound to 8 s, picture to 5 s: the middle clip holds the last frame, and the next is on time.
      const end = gapped("end.mp4", "select='not(between(t,2,2.99))'", 5, 8);
      // The first frame at 0.5 s: a clip from 0.1 s waits for it.
      const start = gapped("start.mp4", "select='gte(t,0.5)*not(between(t,2,2.99))'", 4, 4);
      for (const way of [{ draft: true }, { cache: true }]) {
        const ends = [
          { from: 1, to: 2 },
          { from: 5.5, to: 7 },
          { from: 3, to: 4 },
        ];
        expect(await go(end, ends, way)).toEqual([
          ["dark", 30],
          ["white", 45],
          ["bright", 30],
        ]);
        expect(await go(start, [{ from: 0.1, to: 3.5 }], way)).toEqual([
          ["dark", 87],
          ["bright", 15],
        ]);
      }
      // ffprobe stops at a packet past the end in decode order, before B-frames shown inside it.
      const bf = join(dir, "bf.mov");
      ffmpeg(
        ...["-f", "lavfi", "-i", "testsrc2=s=160x120:r=30:d=4", "-c:v", "libx265"],
        ...["-x265-params", "log-level=none:bframes=4", "-pix_fmt", "yuv420p", bf],
      );
      const times = Array.from({ length: 30 }, (_, i) => 0.2 + i * 0.1037);
      const held = await Promise.all(times.map((t) => heldFrom(bf, t, 1 / 30, 0)));
      expect(held.filter((h) => h !== undefined)).toEqual([]);
    }, 60_000);

    test("an insert over a cut or a clip leaves no frame of what's under it", async () => {
      const file = source("30");
      const white = join(dir, "white.mp4");
      ffmpeg("-f", "lavfi", "-i", "color=white:s=160x120:r=30:d=3", "-pix_fmt", "yuv420p", white);
      const cuts = [
        { from: 1, to: 11.567 },
        { from: 20, to: 22 },
      ];
      // Ends on the cut; starts on it; and lies over a clip 30.36 frames long.
      const edits: [Clip[], { from: number; to: number }, [string, number][]][] = [
        [
          cuts,
          { from: 9.567, to: 10.567 },
          [
            ["dark", 287],
            ["white", 30],
            ["bright", 60],
          ],
        ],
        [
          cuts,
          { from: 10.567, to: 11.567 },
          [
            ["dark", 317],
            ["white", 30],
            ["bright", 30],
          ],
        ],
        [
          [
            { from: 1, to: 3 },
            { from: 20, to: 21.012 },
            { from: 3, to: 5 },
          ],
          { from: 2, to: 3.012 },
          [
            ["dark", 60],
            ["white", 30],
            ["dark", 60],
          ],
        ],
      ];
      for (const [clips, over, want] of edits) {
        for (const way of [{ draft: true }, { cache: true }]) {
          const out = join(dir, "insert.mp4");
          rmSync(out, { force: true });
          await render(file, clips, { ...way, fps: 30, out, inserts: [{ ...over, path: white }] });
          expect(shown(out)).toEqual(want);
        }
      }
    }, 60_000);

    test("a clip shorter than a frame is refused, and one in a gap in the source isn't lost", async () => {
      const out = join(dir, "short.mp4");
      const short = [
        { from: 1, to: 2 },
        { from: 3, to: 3.012 },
      ];
      await expect(render(source("30"), short, { fps: 30, out })).rejects.toThrow(
        "Clip 2 (3 to 3.012 s) lasts 0.012 s, less than one frame at 30 a second.",
      );
      // A screen recording where nothing moves from 3 to 7 s.
      const still = join(dir, "still.mkv");
      ffmpeg(
        ...["-f", "lavfi", "-i", "testsrc2=s=160x120:r=30:d=10", "-f", "lavfi", "-i", "sine=d=10"],
        ...["-vf", "select='lt(t,3)+gt(t,7)'", "-fps_mode", "passthrough", "-pix_fmt", "yuv420p"],
        still,
      );
      const clips = [
        { from: 1, to: 2 },
        { from: 4, to: 5 },
        { from: 8, to: 9 },
      ];
      await render(still, clips, { fps: 30, draft: true, out });
      expect(
        ffmpeg("-i", out, "-f", "framemd5", "-map", "0:v", "-").toString().match(/^0,/gm),
      ).toHaveLength(90);
    }, 60_000);

    test("a trim redraws only its own segment, and a damaged one is never joined", async () => {
      const file = source("30");
      const clips = words(120);
      const out = join(dir, "cached.mp4");
      const go = async (given: Clip[]) => {
        rmSync(out, { force: true });
        return await render(file, given, { cache: true, draft: true, fps: 30, out });
      };
      const home = process.env.MOCKINGBIRD_HOME;
      try {
        process.env.MOCKINGBIRD_HOME = join(dir, "trim-home");
        const segments = join(dir, "trim-home", "cache", "segments-draft");
        const kept = () => readdirSync(segments).filter((f) => f.endsWith(".mkv"));
        const first = await go(clips);
        const count = kept().length;
        expect(count).toBeGreaterThan(3);
        expect(first).toContain(`0 of ${count} segments reused`);
        // Exactly a frame off one clip: the segments after it only move.
        const trimmed = clips.map((c, i) => (i === 3 ? { ...c, to: c.to - 1 / 30 } : c));
        expect(await go(trimmed)).toContain(`${count - 1} of ${count} segments reused`);
        expect(off(out, trimmed, 30).picture).toBeLessThan(0.51);

        // Longer or shorter than it should be, it would shift everything after it.
        const [bad, other] = kept().map((f) => join(segments, f)) as [string, string];
        ffmpeg("-i", other, "-t", "9", "-c", "copy", "-y", bad);
        const damaged = Bun.file(bad).size;
        // The render that uses it draws it again, and comes out right.
        for (const c of [clips, trimmed]) {
          await go(c);
          const { picture, sound, ends } = off(out, c, 30);
          expect(picture).toBeLessThanOrEqual(0.51);
          expect(sound).toBeLessThanOrEqual(0.75);
          for (const end of ends) expect(end).toBeLessThan(1);
        }
        expect(Bun.file(bad).size).not.toBe(damaged);
      } finally {
        process.env.MOCKINGBIRD_HOME = home;
      }
    }, 60_000);

    // Needs the pinned Chrome (or MOCKINGBIRD_CHROME), which draws the page.
    test.skipIf(!found)(
      "an overlay page that ends on a cut is drawn up to it",
      async () => {
        const page = join(dir, "card.html");
        writeFileSync(page, '<body style="margin:0;background:#fff"></body>');
        const project = join(dir, "edit.json");
        const path = source("30");
        const edit = mcpTools(
          async () => ({}),
          () => {},
        ).find((t) => t.name === "edit");
        await edit?.run({
          project,
          ops: [
            // Ends at 10.4833 s, frame 314.5, which goes to 315. The page's 10.483 s alone is frame 314.
            { op: "add", type: "clip", path, from: 0, to: 14.9, speed: 14.9 / (314.5 / 30) },
            { op: "add", type: "clip", path, from: 1, to: 3 },
            { op: "add", type: "overlay", page, from: 9.5, to: 10.483 },
            { op: "set", look: { skipped: true }, size: "160x120", fps: 30 },
          ],
        });
        const chrome = process.env.MOCKINGBIRD_CHROME;
        process.env.MOCKINGBIRD_CHROME = found;
        try {
          const out = join(dir, "page.mp4");
          await renderProject(project, () => {}, out, true);
          expect(shown(out)).toEqual([
            ["dark", 285],
            ["white", 30],
            ["dark", 60],
          ]);
        } finally {
          if (chrome === undefined) delete process.env.MOCKINGBIRD_CHROME;
          else process.env.MOCKINGBIRD_CHROME = chrome;
        }
      },
      60_000,
    );
  },
);
