import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { audioStats } from "../src/inspect/audio-stats.ts";
import { findPauses } from "../src/inspect/pauses.ts";
import { BEEPS, FLASHES, ffmpeg, near, X264 } from "./beeps.ts";

/** Ranges with no sound in them (#1122): in a gap, or before sound that starts late. */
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
    // Nothing for 1.9 s, then a beep at every second from 2 to 6.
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

  test("a file with no sound track, and a range past the end, still say so", async () => {
    const range = { from: 0, to: 1 };
    await expect(audioStats(at("mute.mp4"), range, dir)).rejects.toThrow("couldn't measure");
    await expect(findPauses(at("mute.mp4"), range)).rejects.toThrow("couldn't read the sound");
    const past = audioStats(at("gap.mp4"), { from: 20, to: 21 }, dir);
    await expect(past).rejects.toThrow("has no sound there");
    expect(await findPauses(at("gap.mp4"), { from: 20, to: 21 })).toEqual([]);
  });
});
