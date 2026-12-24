import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { render } from "../src/render/cut.ts";
import { place } from "../src/render/place.ts";
import { proxied } from "../src/render/proxy.ts";
import type { Clip, Shaped } from "../src/render/types.ts";

/**
 * The sound just before a J or L cut, whose place can be up to a frame and a half longer than the
 * clip's own sound (#1089): room tone goes on over it, and a word that was cut out right there
 * isn't heard.
 */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("sound at J and L cuts (integration)", () => {
  let dir = "";
  const home = process.env.MOCKINGBIRD_HOME;
  const FPS = 25;
  /** Gives an edit with a sound that has to run on for more than a frame. */
  const SEED = 1589;
  const ffmpeg = (...args: string[]) => {
    const p = Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", "-y", ...args]);
    if (p.exitCode !== 0) throw new Error(p.stderr.toString());
    return p.stdout;
  };
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mb-jl-"));
    process.env.MOCKINGBIRD_HOME = join(dir, "home");
  });
  afterAll(() => {
    if (home === undefined) delete process.env.MOCKINGBIRD_HOME;
    else process.env.MOCKINGBIRD_HOME = home;
    rmSync(dir, { recursive: true, force: true });
  });

  const ms = (t: number) => Math.round(t * 1000) / 1000;
  let x = SEED;
  const next = () => {
    x = (x * 48271) % 2147483647;
    return x / 2147483647;
  };
  /** 24 clips to the millisecond, some played at 1.5, a J or L cut before every other one. */
  const clips = Array.from({ length: 24 }, (_, i): Clip => {
    const from = ms(i * 1.5 + 0.3 + next() * 0.2);
    return { from, to: ms(from + 0.5 + next() * 0.3), ...(i % 7 === 3 && { speed: 1.5 }) };
  });
  for (let i = 2; i < clips.length; i += 2) {
    const [a, b] = [clips[i - 1] as Clip, clips[i] as Clip];
    const by = (next() < 0.5 ? 1 : -1) * (0.05 + next() * 0.1);
    a.sound = { from: a.sound?.from ?? a.from, to: ms(a.to + by * (a.speed ?? 1)) };
    b.sound = { from: ms(b.from + by * (b.speed ?? 1)), to: b.to };
  }
  const cut = place(structuredClone(clips) as Shaped[], FPS);
  /** Where each sound that runs on does, in the finished video: from its own end to the cut. */
  const runs = cut.flatMap((c) => {
    const to = c.heard.to / FPS;
    return c.past ? [{ from: to - c.past / (c.speed ?? 1), to }] : [];
  });
  const source = (name: string, sound: string, size = "64x64") => {
    const file = join(dir, `${name}.mp4`);
    ffmpeg(
      ...["-f", "lavfi", "-i", `color=gray:s=${size}:r=${FPS}:d=37`],
      ...["-f", "lavfi", "-i", `aevalsrc='${sound}':d=37:s=48000`],
      ...["-pix_fmt", "yuv420p", "-preset", "ultrafast", "-b:a", "256k", file],
    );
    return file;
  };
  /** How loud `file` is from `from` to `to`, in dB, through `filter`. */
  const reader = (file: string, filter = "anull") => {
    const args = ["-i", file, "-af", filter, "-ac", "1", "-ar", "48000", "-f", "f32le", "-"];
    const pcm = new Float32Array(new Uint8Array(ffmpeg(...args)).buffer);
    return (from: number, to: number) => {
      const part = pcm.subarray(Math.round(from * 48_000), Math.round(to * 48_000));
      return 10 * Math.log10(part.reduce((sum, v) => sum + v * v, 0) / part.length + 1e-15);
    };
  };
  /** The edit of `file` in each kind of render, and from a draft's proxies. */
  const ways = async (file: string) => {
    const go = async (way: string, given: Clip[], more: object) => {
      const out = join(dir, `${way}.mp4`);
      rmSync(out, { force: true });
      const drawn = given.map((c) => ({ ...c, effects: [{ name: "vignette" }] }));
      await render(file, drawn, { fps: FPS, draft: true, out, ...more });
      return [way, out] as const;
    };
    const own = structuredClone(clips).map((c) => ({ ...c, path: file }));
    const small = await proxied(own);
    expect(small[1]?.path).not.toBe(file);
    return Promise.all([
      go("one", own, {}),
      go("cached", own, { cache: true }),
      go("proxy", small, {}),
    ]);
  };

  test("room tone goes on over the longest there is", async () => {
    // The edit has one of more than a frame, and one in a clip that plays faster.
    expect(Math.max(...runs.map((r) => r.to - r.from)) * FPS).toBeGreaterThan(1.1);
    expect(cut.some((c) => c.past && c.speed)).toBe(true);
    const file = source("room", "0.0137*(random(0)*2-1)", "1100x1100");
    for (const [way, out] of await ways(file)) {
      const level = reader(out);
      const tone = level(0.1, 0.4);
      // Every 2 ms of it: 20 dB down at most, and a noise's own ups and downs, never nothing.
      for (const { from, to } of runs)
        for (let t = from; t + 0.002 <= to; t += 0.002)
          expect([way, t, level(t, t + 0.002) > tone - 32]).toEqual([way, t, true]);
    }
  }, 120_000);

  test("a word cut out right after the clip stays far below the speech", async () => {
    // Low where the edit hears it, and as loud but high everywhere else.
    const kept = clips.map((c) => c.sound ?? c).map((c) => `between(t,${c.from},${c.to})`);
    const file = source(
      "word",
      `0.4*if(${kept.join("+")},sin(2*PI*300*t),sin(2*PI*4000*t))`,
      "1100x1100",
    );
    for (const [way, out] of await ways(file)) {
      const speech = reader(out)(0.1, 0.4);
      const word = reader(out, "highpass=f=2500,highpass=f=2500");
      for (const { from, to } of runs.filter((r) => r.to - r.from > 0.01)) {
        const third = (to - from) / 3;
        // The first of it comes through for a few ms, then it's 20 dB down.
        const [all, rest] = [word(from, to), word(from + third, to)].map((v) => speech - v);
        expect([way, from, (all as number) > 12]).toEqual([way, from, true]);
        // On a shorter one AAC smears the sound after the cut over it.
        if (to - from > 0.018)
          expect([way, from, (rest as number) > 15]).toEqual([way, from, true]);
      }
    }
  }, 120_000);
});
