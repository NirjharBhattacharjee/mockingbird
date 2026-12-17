import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { edit } from "@mockingbird/timeline";
import { mcpTools } from "../src/mcp/tools.ts";

const RATE = 48000;

/** A sound on a clip whose start is trimmed in plays from that far into its file (#612). */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)(
  "a trimmed clip's sound (integration)",
  () => {
    let dir = "";
    let video = "";
    let tone = "";
    const saved = process.env.MOCKINGBIRD_HOME;
    const ffmpeg = (args: string[]) => {
      const run = Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", "-y", ...args]);
      if (run.exitCode !== 0) throw new Error(run.stderr.toString());
      return run.stdout;
    };
    beforeAll(() => {
      dir = mkdtempSync(join(tmpdir(), "mb-sound-skip-"));
      process.env.MOCKINGBIRD_HOME = join(dir, "home");
      video = join(dir, "picture.mp4");
      ffmpeg(["-f", "lavfi", "-i", "testsrc2=size=320x180:rate=25:duration=16", video]);
      // Silent for 4 s, then a 440 Hz sine: where the sine starts shows where the file was read from.
      tone = join(dir, "tone.wav");
      ffmpeg([
        "-f",
        "lavfi",
        "-i",
        `aevalsrc='if(gte(t,4),sin(2*PI*440*t),0)':s=${RATE}:d=8`,
        tone,
      ]);
    });
    afterAll(() => {
      if (saved === undefined) delete process.env.MOCKINGBIRD_HOME;
      else process.env.MOCKINGBIRD_HOME = saved;
      rmSync(dir, { recursive: true, force: true });
    });

    test("the sine starts 1 s in: 3 s of its file skipped by a 4.5 s trim", async () => {
      const file = join(dir, "v", "project.json");
      edit(file, [
        { op: "add", type: "clip", id: "c1", path: video, from: 10, to: 16 },
        { op: "add", type: "audio", id: "s1", path: tone, clip: "c1", at: 1.5 },
        { op: "trim", id: "c1", from: 14.5 },
      ]);
      const render = mcpTools(
        async () => ({}),
        () => {},
      ).find((t) => t.name === "render") as {
        run: (a: Record<string, unknown>) => Promise<string>;
      };
      const out = join(dir, "out.mp4");
      await render.run({ project: file, out });
      const pcm = ffmpeg(["-i", out, "-ac", "1", "-ar", String(RATE), "-f", "f32le", "-"]);
      const samples = new Float32Array(pcm.buffer, pcm.byteOffset, pcm.byteLength / 4);
      const peak = samples.reduce((m, s) => Math.max(m, Math.abs(s)), 0);
      expect(peak).toBeGreaterThan(0.01);
      const start = samples.findIndex((s) => Math.abs(s) > peak / 4) / RATE;
      // Within 10 ms of 1 s: the clip's start (0) plus the 1 s of silence left in the file.
      expect(Math.abs(start - 1)).toBeLessThan(0.01);
    });
  },
);
