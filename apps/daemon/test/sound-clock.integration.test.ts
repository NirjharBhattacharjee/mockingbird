import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadAudio, onClock } from "@mockingbird/audio";
import { normalizeScreen } from "@mockingbird/video";
import { measureAudio } from "../src/inspect/measure-audio.ts";
import { findPauses } from "../src/inspect/pauses.ts";
import { sync } from "../src/inspect/sync.ts";
import { render } from "../src/render/cut.ts";
import { proxied } from "../src/render/proxy.ts";
import type { Clip } from "../src/render/types.ts";
import { silences } from "../src/transcript/words.ts";
import {
  BEEPS,
  beeps,
  FLASHES,
  ffmpeg,
  flashes,
  LENGTH,
  near,
  onsets,
  seconds,
  without,
  X264,
} from "./beeps.ts";

/** What happens to the beeps and the flashes in each file, and which beeps are gone. */
const FILES = {
  late: { graph: "[0:a]atrim=start=1.43[a];[1:v]null[v]", lost: [0, 1] },
  gap: { graph: `[0:a]${without("between(T,4.3,6.7)")}[a];[1:v]null[v]`, lost: [5, 6] },
  early: { graph: "[0:a]anull[a];[1:v]trim=start=0.7[v]", lost: [] },
  // A phone's: its frames up to 5 ms off their places, its sound 80 ms late with a short gap.
  phone: {
    graph:
      `[0:a]aresample=44100,atrim=start=0.08,${without("between(T,5.3,5.36)")}[a];` +
      "[1:v]setpts='PTS+(mod(N*7,11)-5)*0.001/TB'[v]",
    lost: [0],
  },
} as const;
type Name = keyof typeof FILES;

/**
 * Sound that starts after its picture or before it, or has a gap (#879):
 * every tool gives the same time for a sound, and a render keeps it there.
 */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)(
  "sound on its own clock (integration)",
  () => {
    let dir = "";
    const saved = process.env.MOCKINGBIRD_HOME;
    const at = (name: string) => join(dir, name);
    const signal = ["-f", "lavfi", "-i", BEEPS, "-f", "lavfi", "-i", FLASHES];

    beforeAll(() => {
      dir = mkdtempSync(join(tmpdir(), "mb-clock-"));
      process.env.MOCKINGBIRD_HOME = at("home");
      for (const [name, { graph }] of Object.entries(FILES)) {
        const times = name === "phone" ? ["-fps_mode", "passthrough"] : [];
        const maps = ["-map", "[v]", "-map", "[a]", ...times, ...X264, "-c:a", "aac"];
        ffmpeg(...signal, "-filter_complex", graph, ...maps, at(`${name}.mp4`));
      }
    });
    afterAll(() => {
      if (saved === undefined) delete process.env.MOCKINGBIRD_HOME;
      else process.env.MOCKINGBIRD_HOME = saved;
      rmSync(dir, { recursive: true, force: true });
    });

    test.each(Object.keys(FILES) as Name[])(
      "every reader gives the same times: %s",
      async (name) => {
        const file = at(`${name}.mp4`);
        const { lost } = FILES[name];
        const all = seconds(0, LENGTH, lost);
        near("transcribe", onsets((await loadAudio(file)).samples, 16000), all, 0.02);
        // From inside the late start, before the gap, and inside it.
        for (const from of [0.8, 3.5, 5.1]) {
          const { samples } = await loadAudio(file, { from, to: 9.5 });
          near(`from ${from}`, onsets(samples, 16000, from), seconds(from, 9.5, lost), 0.02);
        }
        near("audio_stats", onsets((await measureAudio(file)).audio.samples, 16000), all, 0.02);
        // A pause ends where a beep starts, but for the first one's at 0.
        const ends = (spans: { end: number }[]) => spans.map((p) => p.end).filter((t) => t < 9.4);
        const want = seconds(0.5, 9.4, lost);
        near("pauses", ends(await findPauses(file, { to: 9.5 })), want, 0.02);
        const gaps = await silences(file, { from: 0, to: 9.5 });
        near("the gaps words are cut in", ends(gaps.map((g) => ({ end: g.to }))), want, 0.02);
      },
    );

    const fx = { effects: [{ name: "vignette" }] };
    /** Every kind of render of a stretch, as clips and options. */
    const ways = (c: Clip, many: boolean): Record<string, [Clip[], object, number]> => {
      const one = { from: 12.5, to: 14.5 };
      return {
        copied: [[c], {}, 0],
        "one pass": [[c], { draft: true }, 0],
        cached: [[{ ...c, ...fx }], { cache: true }, 0],
        "the sound alone": [[c], { soundOnly: true }, 0],
        "a fade": [
          [one, { ...c, transition: { type: "fade", duration: 0.4 } }],
          { draft: true },
          1.6,
        ],
        ...(many && {
          batches: [
            [...Array.from({ length: 100 }, () => ({ from: 12.5, to: 12.6 })), c],
            { draft: true },
            10,
          ],
        }),
        ...(c.from >= 0.3 && {
          "J and L cuts": [
            [
              { ...one, sound: { from: 12.5, to: 14.2 } },
              { ...c, sound: { from: c.from - 0.3, to: c.to + 0.3 } },
              { ...one, sound: { from: 12.8, to: 14.5 } },
            ],
            { draft: true },
            2,
          ],
        }),
      };
    };
    test.each([
      ["late", 0.6, 6.2, true],
      ["late", 0, 5.2, false],
      ["gap", 3.6, 9.2, false],
      // Opens inside the silence.
      ["gap", 4.7, 9.2, false],
      ["early", 0, 5.2, true],
      ["early", 0.35, 5.2, false],
      ["phone", 3.6, 9.2, false],
    ] as [Name, number, number, boolean][])(
      "every render keeps picture and sound together: %s from %d to %d",
      async (name, from, to, many) => {
        for (const [way, [clips, look, start]] of Object.entries(ways({ from, to }, many))) {
          const out = at(`out.${way === "the sound alone" ? "m4a" : "mp4"}`);
          rmSync(out, { force: true });
          const said = await render(at(`${name}.mp4`), clips, { ...look, fps: 30, out });
          if (way === "cached") expect(said).toContain("segments reused");
          const here = (ts: number[]) =>
            ts.map((t) => t - start + from).filter((t) => t > from + 0.2 && t < to);
          const want = seconds(from + 0.2, to, FILES[name].lost);
          // AAC smears an edge by a few ms, and a clip's own start can be half a frame from its place.
          near(`${way}: sound`, here(beeps(out)), want, 0.02);
          if (way !== "the sound alone") {
            near(`${way}: picture`, here(flashes(out)), seconds(from + 0.2, to), 0.034);
          }
        }
      },
      60_000,
    );

    test("a changed speed, and a stretch with no sound in it", async () => {
      const out = at("speed.mp4");
      await render(at("late.mp4"), [{ from: 0.6, to: 6.2, speed: 2 }], { draft: true, out });
      near("twice as fast", beeps(out), [0.7, 1.2, 1.7, 2.2, 2.7], 0.02);
      rmSync(out);
      await render(at("gap.mp4"), [{ from: 4.7, to: 6.1 }], { draft: true, out });
      near("no sound", beeps(out), [], 0);
      near("its picture", flashes(out), [0.3, 1.3], 0.034);
    }, 30_000);

    test("a long clip in cached pieces, the picture starting late", async () => {
      const out = at("pieces.mp4");
      await render(at("early.mp4"), [{ from: 0.35, to: 15.5, ...fx }], { cache: true, out });
      const want = seconds(1, 15.5).map((s) => s - 0.35);
      near("sound", beeps(out), want, 0.02);
      near("picture", flashes(out), want, 0.034);
    }, 30_000);

    test.each([
      ["steady", "null"],
      ["a phone's", "setpts='PTS+(mod(N*7,11)-5)*0.001/TB'"],
    ])(
      "a hole in the sound across a cut between cached pieces: %s frames",
      async (_, times) => {
        const [file, out] = [at("hole.mp4"), at("pieces.mp4")];
        rmSync(out, { force: true });
        const graph = `[0:a]${without("between(T,8.3,12.7)")}[a];[1:v]${times}[v]`;
        const maps = ["-map", "[v]", "-map", "[a]", "-fps_mode", "passthrough", ...X264];
        ffmpeg(...signal, "-filter_complex", graph, ...maps, "-c:a", "aac", file);
        await render(file, [{ from: 0.35, to: 15.5, ...fx }], { cache: true, fps: 30, out });
        const want = seconds(1, 15.5, [9, 10, 11, 12]).map((s) => s - 0.35);
        near("sound", beeps(out), want, 0.02);
      },
      30_000,
    );

    test.each([
      ["late", 0.6],
      ["gap", 3.6],
      ["early", 0.35],
    ] as [Name, number][])(
      "a draft of a large source, through its proxy: %s from %d",
      async (name, from) => {
        const [big, out] = [at(`big-${name}.mp4`), at("proxy.mp4")];
        const scale = ["-t", "10", "-vf", "scale=2560:1440:flags=neighbor", "-c:a", "copy"];
        ffmpeg("-i", at(`${name}.mp4`), ...scale, "-preset", "ultrafast", big);
        const clips = await proxied([{ path: big, from, to: from + 5.6 }]);
        rmSync(out, { force: true });
        await render(clips[0]?.path as string, clips, { draft: true, out });
        const want = (lost: readonly number[]) =>
          seconds(from, from + 5.6, lost).map((t) => t - from);
        near("sound", beeps(out), want(FILES[name].lost), 0.02);
        near("picture", flashes(out), want([]), 0.034);
      },
      30_000,
    );

    test("music that starts late, and a normalized screen recording", async () => {
      const out = at("music.mp4");
      const sounds = [{ path: at("late.mp4"), at: 0.5, volume: 1, loop: false, duck: false }];
      // Nothing of its own to hear: the clip is in the gap.
      await render(at("gap.mp4"), [{ from: 4.4, to: 6.6 }], { draft: true, sounds, out });
      near("a silent clip", beeps(out), [], 0);
      rmSync(out);
      await render(
        at("gap.mp4"),
        [
          { from: 4.4, to: 6.6 },
          { from: 4.4, to: 6.6 },
        ],
        { draft: true, sounds, out },
      );
      near("music", beeps(out), [2.5, 3.5], 0.02);
      const screen = { path: at("late.mp4"), duration: LENGTH, audio: true };
      await normalizeScreen(screen, { out: at("norm.mp4"), from: 0.6, to: 6.2 });
      near("screen_normalize", beeps(at("norm.mp4")), [1.4, 2.4, 3.4, 4.4, 5.4], 0.03);
    }, 30_000);

    test("timestamps that wobble lose no sound", () => {
      ffmpeg("-f", "lavfi", "-i", "anoisesrc=d=60:r=48000:seed=1", "-c:a", "aac", at("noise.m4a"));
      const wobble = "setts=pts='PTS+(random(0)*2-1)*0.015/TB*gt(N,0)':dts=PTS";
      ffmpeg("-i", at("noise.m4a"), "-c", "copy", "-bsf:a", wobble, at("wobble.mkv"));
      const raw = (filter: string) =>
        ffmpeg("-i", at("wobble.mkv"), "-af", filter, "-f", "s16le", "-").toString("latin1");
      // Only silence at the very start, for a first frame that's off.
      const [plain, clocked] = [raw("anull"), raw(onClock())];
      expect(clocked.length - plain.length).toBeLessThan(0.02 * 48000 * 2);
      expect(clocked.endsWith(plain.slice(2048))).toBe(true);
    });

    test("sync finds a take whose sound starts late or stops for a while", async () => {
      const noise =
        "anoisesrc=d=36:r=48000:seed=7,volume='0.05+0.4*lt(mod(t*t,3.7),1.3)':eval=frame";
      const parts = {
        whole: "anull",
        late: "atrim=start=3,asetpts=PTS-STARTPTS,atrim=start=5",
        hole: `atrim=start=3,asetpts=PTS-STARTPTS,${without("between(T,8,17)")}`,
      };
      for (const [name, filter] of Object.entries(parts)) {
        // With a picture from 0, or the file would start where its sound does.
        const picture = ["-f", "lavfi", "-i", "color=gray:s=64x64:r=10:d=33"];
        const maps = ["-map", "1:v", "-map", "[a]", ...X264, "-c:a", "aac"];
        const graph = `[0:a]${filter}[a]`;
        ffmpeg(
          "-f",
          "lavfi",
          "-i",
          noise,
          ...picture,
          "-filter_complex",
          graph,
          ...maps,
          at(`take-${name}.mp4`),
        );
      }
      const [, late, hole] = await sync(
        ["whole", "late", "hole"].map((n) => at(`take-${n}.mp4`)),
        40,
      );
      for (const found of [late, hole]) {
        expect(found?.offset).toBeCloseTo(3, 1);
        expect(found?.score).toBeGreaterThan(0.6);
      }
    }, 30_000);
  },
);
