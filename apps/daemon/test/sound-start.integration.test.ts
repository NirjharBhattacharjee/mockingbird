import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadAudio, onClock } from "@mockingbird/audio";
import { audioStats } from "../src/inspect/audio-stats.ts";
import { measureAudio } from "../src/inspect/measure-audio.ts";
import { findPauses } from "../src/inspect/pauses.ts";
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
  PADS,
  seconds,
  without,
  X264,
} from "./beeps.ts";

/**
 * Files whose picture starts seconds after their sound, or in an MPEG-TS the
 * other way round, and gaps in the sound too long to hold in memory (#879).
 */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("where sound starts (integration)", () => {
  let dir = "";
  const saved = process.env.MOCKINGBIRD_HOME;
  const at = (name: string) => join(dir, name);
  /** A file of the beeps and flashes through `graph`, which ends in [v] and [a]. */
  const make = (graph: string, name: string, ...more: string[]) => {
    const signal = ["-f", "lavfi", "-i", BEEPS, "-f", "lavfi", "-i", FLASHES];
    const maps = ["-map", "[v]", "-map", "[a]", ...X264, "-c:a", "aac", ...more];
    ffmpeg(...signal, "-filter_complex", graph, ...maps, at(name));
  };

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mb-start-"));
    process.env.MOCKINGBIRD_HOME = at("home");
    for (const type of ["mp4", "mkv"]) {
      make("[0:a]anull[a];[1:v]trim=start=2.5[v]", `picture-late.${type}`);
    }
    make("[0:a]atrim=start=1.43[a];[1:v]null[v]", "sound-late.ts");
  });
  afterAll(() => {
    if (saved === undefined) delete process.env.MOCKINGBIRD_HOME;
    else process.env.MOCKINGBIRD_HOME = saved;
    rmSync(dir, { recursive: true, force: true });
  });

  test.each([
    ["picture-late.mp4", []],
    ["picture-late.mkv", []],
    ["sound-late.ts", [0, 1]],
  ])("every reader hears all of %s, at its own time", async (name, lost) => {
    const file = at(name);
    const by = PADS && name.endsWith(".mkv") ? 0.022 : 0.02;
    near("transcribe", onsets((await loadAudio(file)).samples, 16000), seconds(0, 16, lost), by);
    // From the start, before the picture or the sound starts, and after both.
    for (const from of [0, 0.5, 1.5, 4.5]) {
      const to = from + 6;
      const want = seconds(from, to, lost);
      const heard = (await loadAudio(file, { from, to })).samples;
      near(`transcribe from ${from}`, onsets(heard, 16000, from), want, by);
      const { audio } = await measureAudio(file, from, to);
      near(`audio_stats from ${from}`, onsets(audio.samples, 16000, from), want, by);
      // Each pause ends at a beep, or where the reading stops.
      const ends = [...want.filter((t) => t > from), to];
      const pauses = (await findPauses(file, { from, to })).map((p) => p.end);
      near(`pauses from ${from}`, pauses, ends, by);
      const gaps = (await silences(file, { from, to })).map((g) => g.to);
      near(`gaps between words from ${from}`, gaps, ends, by);
    }
  });

  test.each([
    ["picture-late.mp4", []],
    ["sound-late.ts", [0, 1]],
  ])(
    "a copied render of %s sounds as its draft does",
    async (name, lost) => {
      const want = seconds(1, 6.5, lost).map((t) => t - 0.5);
      for (const draft of [false, true]) {
        const out = at(`${draft}.mp4`);
        rmSync(out, { force: true });
        await render(at(name), [{ from: 0.5, to: 6.5 }], { draft, fps: 30, out });
        near(draft ? "draft" : "copied", beeps(out), want, 0.02);
      }
    },
    30_000,
  );

  test("a draft doesn't use a proxy made without the sound before the picture", async () => {
    // Off its grid, as a phone's frames are, and too big to draft from.
    const wobble = "setpts='PTS+(mod(N*7,11)-5)*0.001/TB'";
    make(
      `[0:a]anull[a];[1:v]trim=start=2.5,${wobble},scale=2560:1440:flags=neighbor[v]`,
      "big.mp4",
      ...["-fps_mode", "passthrough", "-preset", "ultrafast", "-t", "8"],
    );
    const { size, mtimeMs } = statSync(at("big.mp4"));
    const old = JSON.stringify([2, at("big.mp4"), size, mtimeMs, 0, 6]);
    const key = new Bun.CryptoHasher("sha256").update(old).digest("hex").slice(0, 32);
    for (const from of [0, 0.5]) {
      const [made] = await proxied([{ path: at("big.mp4"), from, to: 6 }]);
      expect(made?.path).not.toContain(key);
      const out = at("draft.mp4");
      for (const [what, clip] of [
        ["draft", made],
        ["render", { path: at("big.mp4"), from, to: 6 }],
      ] as const) {
        rmSync(out, { force: true });
        await render(at("big.mp4"), [clip as Clip], { draft: true, fps: 30, out });
        near(
          `${what} from ${from}`,
          beeps(out),
          seconds(from, 6).map((t) => t - from),
          0.02,
        );
        near(
          `${what}'s picture`,
          flashes(out),
          seconds(2.6, 6).map((t) => t - from),
          0.034,
        );
      }
    }
  }, 30_000);

  test("an hour with no sound in it isn't held in memory", () => {
    const hour = "asetpts='PTS+gte(T,5)*3600/TB'";
    ffmpeg("-f", "lavfi", "-i", BEEPS, "-af", hour, "-c:a", "aac", "-t", "3608", at("hour.mkv"));
    const read = Bun.spawnSync([
      ...["ffmpeg", "-nostdin", "-v", "error", "-i", at("hour.mkv")],
      ...["-af", `${onClock()},silencedetect=n=-35dB:d=1.5,ametadata=print:file=-`, "-f", "null"],
      "-",
    ]);
    expect(read.exitCode).toBe(0);
    // It was 4.3 GB. Linux counts this process's own in with it, so against an ffmpeg that does nothing.
    const idle = Bun.spawnSync(["ffmpeg", "-version"]).resourceUsage.maxRSS;
    expect(read.resourceUsage.maxRSS - idle).toBeLessThan(250e6);
    const end = read.stdout.toString().match(/silence_end=([\d.]+)/)?.[1];
    expect(Number(end)).toBeCloseTo(3605, 1);
  }, 60_000);

  test("a render across a long gap has what follows it in its place", async () => {
    const gap = "asetpts='PTS+gte(T,5.5)*600/TB'";
    const picture = ["-f", "lavfi", "-i", "color=gray:s=64x64:r=10:d=610"];
    const maps = ["-map", "0:v", "-map", "1:a", ...X264, "-c:a", "aac"];
    ffmpeg(...picture, "-f", "lavfi", "-i", BEEPS, "-af", gap, ...maps, "-t", "610", at("gap.mp4"));
    const out = at("gap.m4a");
    await render(at("gap.mp4"), [{ from: 2.5, to: 609.5 }], { soundOnly: true, out });
    const want = [3, 4, 5, 606, 607, 608, 609].map((t) => t - 2.5);
    near("sound", beeps(out), want, 0.02);
  }, 60_000);

  test("sound with no picture, a cover, and three tracks", async () => {
    const wav = at("beeps.wav");
    ffmpeg("-f", "lavfi", "-i", BEEPS, wav);
    ffmpeg("-i", wav, at("beeps.mp3"));
    ffmpeg("-f", "lavfi", "-i", "color=red:s=64x64", "-frames:v", "1", at("cover.png"));
    const cover = ["-map", "0:a", "-map", "1:v", "-c", "copy", "-disposition:v", "attached_pic"];
    ffmpeg("-i", at("beeps.mp3"), "-i", at("cover.png"), ...cover, at("cover.mp3"));
    const tones = [300, 700].flatMap((f) => ["-f", "lavfi", "-i", `sine=f=${f}:d=${LENGTH}`]);
    ffmpeg(...["-i", wav, ...tones, "-map", "0", "-map", "1", "-map", "2"], at("three.mka"));
    for (const name of ["beeps.wav", "beeps.mp3", "cover.mp3", "three.mka"]) {
      for (const from of [0, 3.5]) {
        const { samples } = await loadAudio(at(name), { from, to: 9.5 });
        near(`${name} from ${from}`, onsets(samples, 16000, from), seconds(from, 9.5), 0.03);
        const pauses = (await findPauses(at(name), { from, to: 9.5 })).map((p) => p.end);
        near(`${name}'s pauses`, pauses, [...seconds(from + 0.1, 9.5), 9.5], 0.03);
      }
    }
  });

  test("a noisy recording with a gap in it isn't called clean", async () => {
    const noise = "anoisesrc=d=30:r=48000:a=0.005:seed=3";
    const gap = ["-af", without("between(T,10,15)")];
    ffmpeg("-f", "lavfi", "-i", noise, ...gap, "-c:a", "pcm_s16le", at("noise.mkv"));
    const floor = (await audioStats(at("noise.mkv"))).match(/noise floor: (-[\d.]+) dBFS/)?.[1];
    expect(Number(floor)).toBeGreaterThan(-60);
  });
});
