import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { render } from "../src/render/cut.ts";

/**
 * A project whose sources differ in channels or sample rate keeps its sound
 * at its own speed, under its own picture, through the segment cache (#836).
 */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("segments' sound (integration)", () => {
  let dir = "";
  const home = process.env.MOCKINGBIRD_HOME;
  /** Each source's tone, so where one ends and the next starts is heard. */
  const tones = { mono: 440, stereo: 660, slow: 880, slowStereo: 550, none: 0 };
  type Source = keyof typeof tones;
  const file = (s: Source) => join(dir, `${s}.mp4`);
  const run = (cmd: string[]) => {
    const p = Bun.spawnSync(cmd);
    if (p.exitCode !== 0) throw new Error(p.stderr.toString());
    return p.stdout;
  };
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mb-segment-sound-"));
    process.env.MOCKINGBIRD_HOME = join(dir, "home");
    const make = (s: Source, rate = 0, channels = 0) =>
      run([
        ...["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=160x120:rate=30:d=8"],
        ...(rate ? ["-f", "lavfi", "-i", `sine=${tones[s]}:d=8:r=${rate}`] : []),
        ...(rate ? ["-ac", String(channels)] : []),
        ...["-pix_fmt", "yuv420p", file(s)],
      ]);
    make("mono", 48000, 1);
    make("stereo", 48000, 2);
    make("slow", 44100, 1);
    make("slowStereo", 44100, 2);
    make("none");
  }, 60_000);
  afterAll(() => {
    if (home === undefined) delete process.env.MOCKINGBIRD_HOME;
    else process.env.MOCKINGBIRD_HOME = home;
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  /** Six clips, 4.5 s and 7.5 s of each source given: a segment ends after each long one, every 12 s. */
  const check = async (sources: [Source, Source, Source], how: object, name = "out.mp4") => {
    const clips = sources
      .flatMap((s) => [
        { path: file(s), from: 1, to: 5.5 },
        { path: file(s), from: 0.25, to: 7.75 },
      ])
      .map((c) => ({
        ...c,
        effects: [{ name: "vignette" }], // so the clips aren't copied as they are
      }));
    const out = join(dir, name);
    rmSync(out, { force: true });
    const said = await render(file(sources[0]), clips, { cache: true, out, ...how });
    // All of it, decoded from its start: seeking, or asking the file its length, hides the fault.
    const pcm = run([
      ...["ffmpeg", "-v", "error", "-i", out, "-map", "0:a"],
      ...["-ac", "1", "-ar", "48000", "-f", "f32le", "-"],
    ]);
    const all = new Float32Array(new Uint8Array(pcm).buffer);
    expect(Math.abs(all.length / 48000 - 36)).toBeLessThan(1 / 30);
    /** The pitch over the half second from `at`: how often the sound goes up through 0. */
    const pitch = (at: number) =>
      2 *
      all
        .slice(at * 48000, (at + 0.5) * 48000)
        .filter((v, i, x) => i > 0 && v >= 0 && (x[i - 1] as number) < 0).length;
    // Right after each segment starts and right before it ends, so it's in step with its picture.
    for (const [k, s] of sources.entries()) {
      for (const at of [12 * k + 0.05, 12 * k + 5, 12 * k + 11.45]) {
        expect(Math.abs(pitch(at) - tones[s])).toBeLessThan(12);
      }
    }
    return said;
  };
  const format = (name: string) =>
    run([
      ...["ffprobe", "-v", "error", "-select_streams", "a:0", "-show_entries"],
      ...["stream=channels", "-of", "csv=p=0", join(dir, name)],
    ])
      .toString()
      .trim();

  for (const [what, sources] of [
    ["mono, then stereo", ["mono", "stereo", "stereo"]],
    ["stereo, then 44.1 kHz mono", ["stereo", "slow", "slow"]],
    ["mono, then 44.1 kHz mono", ["mono", "slow", "mono"]],
    ["stereo, then 44.1 kHz stereo", ["stereo", "slowStereo", "stereo"]],
    ["a clip with no sound between two others", ["slow", "none", "mono"]],
  ] as [string, [Source, Source, Source]][]) {
    test(`${what}: whole and in a draft`, async () => {
      await check(sources, {});
      // Again from the cache, where each segment keeps its own format.
      expect(await check(sources, {})).toContain("3 of 3 segments reused");
      await check(sources, { draft: true });
    }, 60_000);
  }

  test("the sound alone", async () => {
    await check(["mono", "stereo", "slow"], { soundOnly: true }, "sound.m4a");
  }, 60_000);

  test("sources that are all mono stay mono", async () => {
    await check(["mono", "mono", "mono"], {}, "alike.mp4");
    expect(format("alike.mp4")).toBe("1");
  }, 60_000);
});
