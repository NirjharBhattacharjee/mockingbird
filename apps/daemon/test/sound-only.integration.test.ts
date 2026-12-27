import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CLIPS_PER_PASS } from "../src/render/batch.ts";
import { render } from "../src/render/cut.ts";

/** A render of the sound alone has the full render's sound, and never touches the picture (#906). */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the sound alone (integration)", () => {
  let dir = "";
  const home = process.env.MOCKINGBIRD_HOME;
  const at = (name: string) => join(dir, name);
  const run = (args: string[]) => {
    const p = Bun.spawnSync(["ffmpeg", "-v", "error", ...args]);
    if (p.exitCode !== 0) throw new Error(p.stderr.toString());
    return p.stdout;
  };
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mb-sound-only-"));
    process.env.MOCKINGBIRD_HOME = at("home");
    const picture = ["-f", "lavfi", "-i", "testsrc2=size=160x90:rate=30:d=8"];
    // A rising tone, so sound from the wrong place is heard.
    const tone = ["-f", "lavfi", "-i", "aevalsrc=0.3*sin(2*PI*(200+40*t)*t):s=48000:d=8"];
    run([...picture, ...tone, "-pix_fmt", "yuv420p", at("talk.mp4")]);
    run([...picture, "-pix_fmt", "yuv420p", at("silent.mp4")]);
    run(["-f", "lavfi", "-i", "sine=700:d=3", at("music.wav")]);
  }, 60_000);
  afterAll(() => {
    if (home === undefined) delete process.env.MOCKINGBIRD_HOME;
    else process.env.MOCKINGBIRD_HOME = home;
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  const samples = (file: string) =>
    new Float32Array(
      new Uint8Array(run(["-i", file, "-map", "0:a", "-ac", "1", "-f", "f32le", "-"])).buffer,
    );
  /** The sound of `clips` alone, with every ffmpeg it ran: its arguments, and its graph's text. */
  const alone = async (clips: { from: number; to: number }[], source: string, o: object) => {
    rmSync(at("alone.m4a"), { force: true });
    const ran: string[] = [];
    const real = Bun.spawn;
    const spy = spyOn(Bun, "spawn").mockImplementation(((cmd: string[], options: object) => {
      if (cmd[0] === "ffmpeg") {
        const graph = cmd[cmd.findIndex((a) => a.includes("filter_complex")) + 1] as string;
        ran.push(cmd.join(" "), graph.endsWith(".txt") ? readFileSync(graph, "utf8") : "");
      }
      return real(cmd, options);
    }) as typeof Bun.spawn);
    try {
      await render(at(source), clips, { ...o, soundOnly: true, out: at("alone.m4a") });
    } finally {
      spy.mockRestore();
    }
    return { said: ran.join("\n"), heard: samples(at("alone.m4a")) };
  };
  const music = () => ({ path: at("music.wav"), at: 0.5, volume: 0.3, loop: true, duck: true });
  const few = [
    { from: 1, to: 3, sound: { from: 1, to: 3.4 } },
    { from: 4, to: 6, transition: { type: "fade", duration: 0.3 } },
    { from: 2, to: 5, speed: 1.5, effects: [{ name: "reverse" }] },
  ];
  const many = Array.from({ length: CLIPS_PER_PASS + 5 }, (_, i) => ({
    from: (i % 30) * 0.2,
    to: (i % 30) * 0.2 + 0.1,
  }));

  for (const [what, clips] of [
    ["a few clips", few],
    ["more clips than one pass opens", many],
  ] as const) {
    test(`${what}: no picture read or encoded, and the full render's sound`, async () => {
      const { said, heard } = await alone([...clips], "talk.mp4", { sounds: [music()] });
      expect(said).toContain(":a:0]");
      expect(said).not.toMatch(/:v\]|libx264|\[v\]/);
      const full = at("full.mp4");
      rmSync(full, { force: true });
      await render(at("talk.mp4"), [...clips], { sounds: [music()], out: full });
      const whole = samples(full);
      expect(Math.abs(heard.length - whole.length)).toBeLessThanOrEqual(1024);
      let most = 0;
      for (const [i, v] of heard.entries()) most = Math.max(most, Math.abs(v - (whole[i] ?? v)));
      expect(most).toBeLessThan(0.05);
    }, 120_000);
  }

  test("clips with no sound under music aren't opened, however many", async () => {
    const { said, heard } = await alone(many, "silent.mp4", { sounds: [music()] });
    expect(said).not.toContain("silent.mp4");
    expect(heard.length / 48000).toBeCloseTo(many.length / 10, 1);
  }, 60_000);
});
