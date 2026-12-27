import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onClock } from "@mockingbird/audio";
import { cancellable } from "@mockingbird/motion/children";
import { audioStats } from "../src/inspect/audio-stats.ts";
import { findPauses } from "../src/inspect/pauses.ts";
import { render } from "../src/render/cut.ts";
import { onTime } from "../src/render/mix.ts";
import { BEEPS, beeps, FLASHES, ffmpeg, near, PADS, without, X264 } from "./beeps.ts";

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
      make(without("between(T,3.3,5.7)"), `gap.${type}`);
      make(`${without("between(T,3.3,5.7)")},atrim=end=7.2`, `short.${type}`);
    }
    ffmpeg("-i", at("late.mkv"), "-an", "-c", "copy", at("mute.mp4"));
    ffmpeg("-f", "lavfi", "-i", "color=gray:s=64x64:r=30:d=20", ...X264, at("gray.mp4"));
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

  test.each(["ts", "mkv", "mp4"])(
    "a loop whose music has a hole in it plays to the end, each round as long: %s",
    async (type) => {
      const drawn = { effects: [{ name: "vignette" }] };
      const ways = [
        ["draft", { draft: true }, {}, undefined],
        ["draft", { draft: true }, {}, 1.5],
        ["final", { draft: false }, drawn, undefined],
        ["copied", { draft: false }, {}, undefined],
        ["cached", { cache: true, draft: true }, drawn, 1.5],
      ] as const;
      // Beeps at 1, 2, 3, 6 and 7 s of its 7.2, less than its picture's 8, and at none of its
      // start, which a round begins with.
      for (const [way, look, fx, skip] of type === "mkv" ? ways : ways.slice(0, 2)) {
        const out = at("loop.mp4");
        rmSync(out, { force: true });
        const music = {
          path: at(`short.${type}`),
          at: 0,
          volume: 1,
          loop: true,
          duck: false,
          skip,
        };
        const clip = { from: 0, to: 20, ...fx };
        await render(at("gray.mp4"), [clip], { ...look, fps: 30, sounds: [music], out });
        const want = [0, 7.2, 14.4]
          .flatMap((round) => [0, 1, 2, 3, 6, 7].map((t) => round + t - (skip ?? 0)))
          .filter((t) => t > 0.1 && t < 19.95);
        near(
          `${way}, ${skip}`,
          beeps(out).filter((t) => t > 0.1),
          want,
          // A .ts keeps whole AAC frames, 21 ms each, so its rounds come out a little longer, and
          // so do any on ffmpeg 8.0.
          type === "ts" || PADS ? 0.04 : 0.012,
        );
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
    await expect(audioStats(at("mute.mp4"), range, dir)).rejects.toThrow(
      "has no sound; use frames",
    );
    await expect(findPauses(at("mute.mp4"), range)).rejects.toThrow("couldn't read the sound");
    const past = audioStats(at("gap.mp4"), { from: 20, to: 21 }, dir);
    await expect(past).rejects.toThrow("has no sound there");
    expect(await findPauses(at("gap.mp4"), { from: 20, to: 21 })).toEqual([]);
  });

  test("sound after a gap or a late start is at its own time, whatever the gap's length", () => {
    const tone = ["-f", "lavfi", "-i", "sine=f=1000:r=48000:d=6"];
    for (const [name, silent, back] of [
      ["starts at 2.027 s", "lt(T,2.027)", 2.027],
      ["a 25 ms hole", "between(T,3,3.025)", 3.025],
    ] as const) {
      const cut = `asetnsamples=n=48,${without(silent)}`;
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

  test("a short hole is found late in a file whose clock is off, and a wobble isn't one", async () => {
    ffmpeg("-f", "lavfi", "-i", "sine=r=48000:d=300", "-c:a", "aac", at("clock.m4a"));
    for (const [hole, off, wobble] of [
      [0.1, 0.9995, 0],
      [0, 1.0005, 0.012],
    ]) {
      const cut = `noise=amount=0:drop='gte(pts*tb,250)*lt(pts*tb,${250 + (hole as number)})'`;
      const times = `setts=ts='TS*${off}+${wobble}*sin(N*1.7)/TB'`;
      ffmpeg("-i", at("clock.m4a"), "-c", "copy", "-bsf:a", `${cut},${times}`, at("clock.ts"));
      const loop = { path: at("clock.ts"), at: 0, volume: 1, loop: true, duck: false };
      const [read] = await onTime([loop]);
      expect([hole, read?.path !== loop.path]).toEqual([hole, hole !== 0]);
    }
  });

  test("the filled copy of a loop is made once, and a cancel leaves none half made", async () => {
    const music = { path: at("long.mkv"), at: 0, volume: 1, loop: true, duck: false };
    const long = ["-f", "lavfi", "-i", "sine=r=48000:d=1200", "-ac", "2", "-c:a", "pcm_s16le"];
    ffmpeg(...long, "-af", without("between(T,3,5)"), music.path);
    const folder = at("home/cache/music");
    rmSync(folder, { recursive: true, force: true });
    const spawned = spyOn(Bun, "spawn");
    const fills = () => spawned.mock.calls.filter(([cmd]) => String(cmd).includes("pcm_f32le"));
    const begun = async (n: number) => {
      while (fills().length < n) await Bun.sleep(1);
    };
    try {
      const alone = new AbortController();
      const stopped = cancellable(alone.signal, () => onTime([music]));
      await begun(1);
      alone.abort();
      await expect(stopped).rejects.toThrow();
      expect(readdirSync(folder)).toEqual([]);

      // One of three asking at once is stopped: the others still get it, from one more try.
      const one = new AbortController();
      const first = cancellable(one.signal, () => onTime([music]));
      const others = [onTime([music]), onTime([music])];
      await begun(2);
      one.abort();
      await expect(first).rejects.toThrow();
      const [a, b] = (await Promise.all(others)).map((sounds) => sounds[0]?.path);
      expect(a).toBe(b as string);
      expect(readdirSync(folder).map((name) => join(folder, name))).toEqual([a as string]);
      await onTime([music]);
      expect(fills().length).toBe(3);
    } finally {
      spawned.mockRestore();
    }
  }, 60_000);

  test.each([
    [50, 450],
    [500, 60],
    [-500, 60],
  ])(
    "a clock %d parts in a million off leaves no hole, and real gaps stay (#1140)",
    (ppm, length) => {
      const off = 1 + ppm / 1e6;
      const read = (hole: number) => {
        const file = at(`off${ppm}.nut`);
        const [from, to] = [length - 20, length - 20 + hole];
        const cut = `asetnsamples=n=32,${without(`gte(T,${from})*lt(T,${to})`)},asetpts='PTS*${off}'`;
        const tone = `sine=f=1000:r=8000:d=${length}`;
        ffmpeg("-f", "lavfi", "-i", tone, "-af", cut, "-c:a", "pcm_s16le", file);
        const as = ["-af", onClock(), "-ac", "1", "-f", "f32le", "-"];
        const raw = ffmpeg("-copyts", "-i", file, ...as);
        const samples = new Float32Array(new Uint8Array(raw).buffer);
        // Every silence of over 1 ms, and where each whole wave of the tone starts.
        const silences: [number, number][] = [];
        const waves: number[] = [];
        let quiet = 0;
        for (const [i, v] of samples.entries()) {
          const before = samples[i - 1] ?? 0;
          if (Math.abs(v) < 1e-3) quiet++;
          else {
            if (quiet > 8) silences.push([(i - quiet) / 8000, i / 8000]);
            quiet = 0;
          }
          if (before <= 0 && v > 0) waves.push(i - v / (v - before));
        }
        near("its length", [samples.length / 8000], [length * off], 0.01);
        return { silences, waves };
      };
      const { silences, waves } = read(0);
      expect(silences).toEqual([]);
      // 100 waves, 800 samples, last as long as they do to within 1%.
      for (let i = 100; i < waves.length - 100; i += 100) {
        const long = (waves[i] as number) - (waves[i - 100] as number);
        expect(Math.abs(long / 800 - 1)).toBeLessThan(0.01);
      }
      for (const hole of [0.028, 1.004]) {
        const found = read(hole).silences;
        expect(found.length).toBe(1);
        near("back after a gap", [found[0]?.[1] ?? 0], [(length - 20 + hole) * off], 0.005);
      }
    },
    60_000,
  );

  test("a clock too far off to stretch over keeps the sound within 40 ms of its time", () => {
    const tone = ["-f", "lavfi", "-i", "sine=f=1000:r=8000:d=100"];
    ffmpeg(...tone, "-af", "asetpts=PTS*1.004", "-c:a", "pcm_s16le", at("far.nut"));
    const as = ["-af", onClock(), "-ac", "1", "-f", "f32le", "-"];
    const long = ffmpeg("-copyts", "-i", at("far.nut"), ...as).length / 4 / 8000;
    near("its length", [long], [100.4], 0.042);
  });

  test("an ordinary file's samples are left as they are", () => {
    const noise = ["-f", "lavfi", "-i", "anoisesrc=d=30:r=44100:seed=1"];
    for (const [name, codec] of [
      ["plain.m4a", "aac"],
      ["plain.mkv", "aac"],
      ["plain.wav", "pcm_s16le"],
    ] as const) {
      ffmpeg(...noise, "-c:a", codec, at(name));
      const raw = (filter: string) =>
        ffmpeg("-i", at(name), "-af", filter, "-f", "f32le", "-").toString("latin1");
      expect([name, raw(onClock()) === raw("anull")]).toEqual([name, true]);
    }
  });
});
