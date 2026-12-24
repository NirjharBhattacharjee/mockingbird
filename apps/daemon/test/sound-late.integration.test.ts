import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onClock } from "@mockingbird/audio";
import { audioStats } from "../src/inspect/audio-stats.ts";
import { findPauses } from "../src/inspect/pauses.ts";
import { render } from "../src/render/cut.ts";
import { BEEPS, beeps, FLASHES, ffmpeg, near, X264 } from "./beeps.ts";

/** Music whose sound starts after its picture (#1117), and ranges with no sound in them (#1122). */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("late sound and gaps (integration)", () => {
  let dir = "";
  const saved = process.env.MOCKINGBIRD_HOME;
  const at = (name: string) => join(dir, name);

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mb-late-"));
    process.env.MOCKINGBIRD_HOME = at("home");
    const signal = ["-t", "8", "-f", "lavfi", "-i", BEEPS, "-t", "8", "-f", "lavfi", "-i", FLASHES];
    const make = (filter: string, name: string) =>
      ffmpeg(...signal, "-af", filter, "-map", "1:v", "-map", "0:a", ...X264, at(name));
    // Nothing for 1.9 s, then a beep at every second from 2 to 6; the .wav has silence there.
    ffmpeg(...signal.slice(0, 6), "-af", "volume=0:enable='lt(t,1.9)',atrim=end=7", at("late.wav"));
    for (const type of ["ts", "mkv"]) make("atrim=start=1.9:end=7", `late.${type}`);
    for (const type of ["ts", "mkv", "mp4"]) {
      make("aselect='not(between(t,3.3,5.7))'", `gap.${type}`);
    }
    ffmpeg("-i", at("late.mkv"), "-an", "-c", "copy", at("mute.mp4"));
  });
  afterAll(() => {
    if (saved === undefined) delete process.env.MOCKINGBIRD_HOME;
    else process.env.MOCKINGBIRD_HOME = saved;
    rmSync(dir, { recursive: true, force: true });
  });

  test.each(["wav", "ts", "mkv"])(
    "music from a .%s begins where the .wav's does",
    async (type) => {
      const ways = [{ draft: true }, { draft: false }, { cache: true, draft: true }];
      for (const look of ways) {
        for (const [loop, skip, first] of [
          [false, undefined, 2.5],
          [true, undefined, 2.5],
          [false, 1, 1.5],
          [true, 1, 1.5],
          [false, 2.5, 1],
        ] as const) {
          const out = at("music.mp4");
          rmSync(out, { force: true });
          const sounds = [
            { path: at(`late.${type}`), at: 0.5, volume: 1, loop, duck: false, skip },
          ];
          await render(at("mute.mp4"), [{ from: 0, to: 6 }], { ...look, fps: 30, sounds, out });
          const what = `${type}, ${JSON.stringify({ ...look, loop, skip })}`;
          near(what, beeps(out).slice(0, 3), [first, first + 1, first + 2], 0.03);
        }
      }
    },
    60_000,
  );

  test.each(["late.ts", "late.mkv", "gap.ts", "gap.mkv", "gap.mp4"])(
    "a range with no sound in it is a pause, and silent: %s",
    async (name) => {
      const file = at(name);
      const whole = await findPauses(file);
      // Inside the silence, from its start or up to its end, and over an edge of it.
      const [a, b] = name.startsWith("late") ? [0, 1.9] : [3.3, 5.7];
      for (const [from, to] of [
        [a + 0.3, b - 0.3],
        [a, b - 0.5],
        [a + 0.5, b],
        [a + 0.5, b + 0.6],
        [Math.max(0, a - 0.9), b - 0.4],
      ] as [number, number][]) {
        const want = whole.flatMap((p) => {
          const [start, end] = [Math.max(p.start, from), Math.min(p.end, to)];
          return end - start >= 0.25 ? [start, end] : [];
        });
        const got = (await findPauses(file, { from, to })).flatMap((p) => [p.start, p.end]);
        near(`pauses from ${from} to ${to}`, got, want, 0.03);
      }
      const said = await audioStats(file, { from: a + 0.3, to: b - 0.3 }, dir);
      const span = b - a - 0.6;
      ffmpeg("-f", "lavfi", "-i", `anullsrc=d=${span}`, at("silence.wav"));
      const real = await audioStats(at("silence.wav"), {}, dir);
      expect(said.split("\n").slice(1)).toEqual(real.split("\n").slice(1));
      const ends = said.match(/ to 0:0([\d.]+)/)?.[1];
      expect(Number(ends)).toBeCloseTo(b - 0.3, 1);
    },
  );

  test("in a file whose clock starts at 5 s, silence ends with the sound", async () => {
    const short = ["-t", "6", "-f", "lavfi", "-i", BEEPS, "-t", "8", "-f", "lavfi", "-i", FLASHES];
    const from5 = ["-output_ts_offset", "5", at("from5.mkv")];
    ffmpeg(...short, "-map", "1:v", "-map", "0:a", ...X264, ...from5);
    const past = audioStats(at("from5.mkv"), { from: 9, to: 10 }, dir);
    await expect(past).rejects.toThrow("has no sound there");
    expect(await findPauses(at("from5.mkv"), { from: 9, to: 10 })).toEqual([]);
    // Between the last beep and where the sound ends, at 6 s.
    const last = await findPauses(at("from5.mkv"), { from: 5, to: 7.5 });
    near(
      "the last pause",
      last.flatMap((p) => [p.start, p.end]),
      [5.05, 6],
      0.05,
    );
  });

  test("a file with no sound track, and a range past the end, still say so", async () => {
    const range = { from: 0, to: 1 };
    await expect(audioStats(at("mute.mp4"), range, dir)).rejects.toThrow("couldn't measure");
    await expect(findPauses(at("mute.mp4"), range)).rejects.toThrow("couldn't read the sound");
    const past = audioStats(at("gap.mp4"), { from: 20, to: 21 }, dir);
    await expect(past).rejects.toThrow("has no sound there");
    expect(await findPauses(at("gap.mp4"), { from: 20, to: 21 })).toEqual([]);
  });

  test("sound after a gap or a late start is at its own time, whatever the gap's length", () => {
    const tone = ["-f", "lavfi", "-i", "sine=f=1000:r=48000:d=6"];
    for (const [name, silent, back] of [
      ["starts at 2.027 s", "lt(t,2.027)", 2.027],
      ["a 25 ms hole", "between(t,3,3.025)", 3.025],
    ] as const) {
      const cut = `asetnsamples=n=48,aselect='not(${silent})'`;
      ffmpeg(...tone, "-af", cut, "-c:a", "pcm_s16le", at("cut.nut"));
      const as = ["-af", onClock(), "-ac", "1", "-f", "f32le", "-"];
      const raw = ffmpeg("-copyts", "-i", at("cut.nut"), ...as);
      const samples = new Float32Array(new Uint8Array(raw).buffer);
      // Where the sound comes back: after the last 5 ms or more of silence.
      let [quiet, onset] = [0, 0];
      for (const [i, v] of samples.entries()) {
        if (v && quiet > 240) onset = i;
        quiet = v ? 0 : quiet + 1;
      }
      near(name, [onset / 48000, samples.length / 48000], [back, 6], 0.005);
    }
  });
});
