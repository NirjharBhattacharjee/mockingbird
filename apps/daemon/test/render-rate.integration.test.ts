import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { probe } from "../src/inspect/probe.ts";
import { renderProject } from "../src/render/project.ts";

/**
 * A recording that's still most of the time renders at the rate it moves at, and its draft and
 * its cached render have the same frames (#899).
 */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)(
  "a variable-rate recording (integration)",
  () => {
    let dir = "";
    const saved = process.env.MOCKINGBIRD_HOME;
    const run = (cmd: string[]) => {
      const p = Bun.spawnSync(cmd);
      if (p.exitCode !== 0) throw new Error(p.stderr.toString());
      return p.stdout.toString();
    };
    beforeAll(() => {
      dir = mkdtempSync(join(tmpdir(), "mb-rate-"));
      process.env.MOCKINGBIRD_HOME = join(dir, "home");
      // 9 s, taller than a draft reads: the first second still, then two that move at 30, then a frame every second.
      const kept = "select='eq(n,0)+between(n,30,90)+not(mod(n,30))'";
      run([
        ...[
          "ffmpeg",
          "-nostdin",
          "-v",
          "error",
          "-f",
          "lavfi",
          "-i",
          "testsrc2=s=2880x1800:r=30:d=9",
        ],
        ...["-vf", kept, "-fps_mode", "passthrough", "-c:v", "libx264", "-preset", "ultrafast"],
        ...["-pix_fmt", "yuv420p", join(dir, "screen.mp4")],
      ]);
    });
    afterAll(() => {
      if (saved === undefined) delete process.env.MOCKINGBIRD_HOME;
      else process.env.MOCKINGBIRD_HOME = saved;
      rmSync(dir, { recursive: true, force: true });
    });

    test("renders, drafts and cached renders at 30 a second, a clip from its still part first", async () => {
      expect((await probe(join(dir, "screen.mp4"))).fps).toBe(30);
      const file = join(dir, "p.json");
      const clip = (id: string, from: number, to: number) => ({ id, path: "screen.mp4", from, to });
      // The second clip ends in a gap, where a draft was cut short. 0.6 s of a still part: a draft took its proxy's rate, one a second, and refused the clip.
      writeFileSync(
        file,
        JSON.stringify({ version: 1, clips: [clip("a", 5.2, 5.8), clip("b", 0.5, 4.9)] }),
      );
      for (const draft of [false, true, false]) {
        const out = (await renderProject(file, () => {}, undefined, draft)).split(
          " (",
        )[0] as string;
        const show = "stream=r_frame_rate,nb_read_packets";
        const said = run([
          "ffprobe",
          "-v",
          "error",
          "-select_streams",
          "v:0",
          "-count_packets",
          "-show_entries",
          show,
          "-of",
          "csv=p=0",
          out,
        ]);
        expect(said.trim()).toBe("30/1,150");
      }
    }, 120_000);
  },
);
