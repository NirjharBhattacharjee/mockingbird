import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { edit } from "@mockingbird/timeline";
import { renderProject } from "../src/render/project.ts";

setDefaultTimeout(120_000);

/** A project's `loudness` and `ducking` (#977), measured on what was rendered. */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("a project's loudness (#977)", () => {
  const dir = mkdtempSync(join(tmpdir(), "mb-loudness-"));
  const at = (name: string) => join(dir, name);
  const project = at("edit.json");
  const ffmpeg = (...args: string[]) => {
    const p = Bun.spawnSync(["ffmpeg", "-nostdin", "-nostats", "-hide_banner", ...args]);
    if (p.exitCode !== 0) throw new Error(p.stderr.toString());
    return p.stderr.toString();
  };
  /** Integrated LUFS and true peak, through `af` first. */
  const measured = (file: string, af = "") => {
    const log = ffmpeg("-i", file, "-af", `${af}ebur128=peak=true`, "-f", "null", "-");
    const last = (name: string) =>
      Number([...log.matchAll(new RegExp(`^\\s*${name}:\\s+(-?[\\d.]+)`, "gm"))].at(-1)?.[1]);
    return { lufs: last("I"), peak: last("Peak") };
  };
  const video = (file: string) =>
    Bun.spawnSync(["ffmpeg", "-v", "error", "-i", file, "-map", "0:v", "-f", "md5", "-"])
      .stdout.toString()
      .trim();
  let n = 0;
  const run = async (set: object, { soundOnly = false } = {}) => {
    if (Object.keys(set).length) edit(project, [{ op: "set", ...set }]);
    const out = at(`out-${n++}.${soundOnly ? "m4a" : "mp4"}`);
    const said = await renderProject(project, () => {}, out, false, soundOnly);
    if (process.env.SHOW) console.log(said, measured(out));
    return { said, out, ...measured(out) };
  };

  beforeAll(() => {
    // A voice at about -31 LUFS that stops for the middle two seconds, and a bed at one level.
    ffmpeg(
      ...["-f", "lavfi", "-i", "testsrc2=size=320x240:rate=30:d=6", "-f", "lavfi", "-i"],
      "aevalsrc='0.04*sin(2*PI*300*t)*(lt(t,2)+gt(t,4))':s=48000:d=6",
      ...["-pix_fmt", "yuv420p", at("talk.mp4")],
    );
    ffmpeg("-f", "lavfi", "-i", "sine=frequency=3000:sample_rate=48000:duration=6", at("bed.wav"));
    edit(project, [
      { op: "add", type: "clip", path: "talk.mp4", from: 0, to: 6 },
      // An effect, so the picture is drawn in segments and not copied.
      { op: "add", type: "adjust", from: 0, to: 6, effects: [{ name: "color", exposure: 0.2 }] },
    ]);
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  test("-14 unless told, a target, or its own level, and the picture is never drawn again", async () => {
    const usual = await run({});
    expect(usual.lufs).toBeCloseTo(-14, 0);
    const own = measured(at("talk.mp4")).lufs;
    for (const [loudness, aim] of [
      [-23, -23],
      ["off", own],
      [-14, -14],
    ] as const) {
      const r = await run({ loudness });
      expect(Math.abs(r.lufs - aim)).toBeLessThan(0.6);
      expect(r.said).toContain("1 of 1 segments reused");
      expect(video(r.out)).toBe(video(usual.out));
      const alone = await run({}, { soundOnly: true });
      expect(Math.abs(alone.lufs - aim)).toBeLessThan(0.6);
    }
    expect((await run({ loudness: "off" })).said).toContain(
      `, sound left at ${own.toFixed(1)} LUFS`,
    );
    // Cleared, it's as it was before any was set.
    const again = await run({ loudness: null });
    expect(again.lufs).toBe(usual.lufs);
  });

  test("with it off, a mix past full scale still doesn't clip", async () => {
    // A chord, 11 dB over: a lone loud tone overshoots in ffmpeg's AAC encoder, whatever is held before it.
    const chord = "aevalsrc='1.2*(sin(2*PI*220*t)+sin(2*PI*277*t)+sin(2*PI*330*t))':s=48000:d=6";
    ffmpeg("-f", "lavfi", "-i", chord, "-c:a", "pcm_f32le", at("hot.wav"));
    edit(project, [
      { op: "add", type: "audio", path: "hot.wav" },
      { op: "set", loudness: "off" },
    ]);
    const { peak } = await run({});
    edit(project, [{ op: "remove", id: "a1" }]);
    expect(measured(at("hot.wav")).peak).toBeGreaterThan(10);
    expect(peak).toBeLessThan(-1);
  });

  test("a bed ducks under a quiet voice at any loudness, as far as `ducking` says", async () => {
    edit(project, [{ op: "add", type: "audio", path: "bed.wav", volume: 0.5, duck: true }]);
    const bed = "highpass=f=2000,highpass=f=2000,highpass=f=2000,";
    /** How much louder the bed is while no one speaks. */
    const dip = (file: string) => {
      const part = (from: number) => `atrim=${from}:${from + 0.8},asetpts=PTS-STARTPTS,${bed}`;
      return measured(file, part(3.1)).lufs - measured(file, part(1)).lufs;
    };
    const usual = await run({ loudness: null, ducking: null });
    expect(dip(usual.out)).toBeGreaterThan(6);
    const off = await run({ loudness: "off" });
    expect(Math.abs(dip(off.out) - dip(usual.out))).toBeLessThan(0.5);
    const gentle = await run({ loudness: null, ducking: { ratio: 1.5 } });
    expect(gentle.said).toContain("threshold 0.04, ratio 1.5, attack 100 ms");
    expect(gentle.said).toContain("1 of 1 segments reused");
    expect(dip(gentle.out)).toBeLessThan(dip(usual.out) - 3);
  });
});
