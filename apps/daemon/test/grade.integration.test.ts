import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkGrade, type Grade } from "@mockingbird/grade";
import { graded } from "@mockingbird/grade/bake";
import { LOOKS, userLuts } from "../src/guide.ts";
import { mcpTools } from "../src/mcp/tools.ts";
import { still } from "../src/workspace/stills.ts";

const EXACT = "flags=bicubic+accurate_rnd+full_chroma_int+full_chroma_inp";

/** The page's graded still is the render's picture (docs/COLOUR.md). */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)(
  "grade still and render (integration)",
  () => {
    const tool = (name: string) =>
      mcpTools(
        async () => ({}),
        () => {},
      ).find((t) => t.name === name) as { run: (a: Record<string, unknown>) => Promise<string> };
    const ffmpeg = (...args: string[]) => {
      const made = Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", ...args]);
      if (made.exitCode !== 0) throw new Error(made.stderr.toString());
      return made.stdout;
    };
    /** One frame of `file` at `t`, 640 wide, as RGB bytes, read exactly: ffmpeg's usual rounding makes a render 2 to 3 levels dark (#1213). */
    const rgb = (file: string, t?: number) =>
      ffmpeg(
        ...(t === undefined ? [] : ["-ss", String(t)]),
        ...["-i", file, "-frames:v", "1", "-vf", `scale=640:360:${EXACT}`, "-f", "rawvideo"],
        ...["-pix_fmt", "rgb24", "-"],
      );

    /** A flat, log-like picture that doesn't move: colour bars with the contrast taken out. */
    const flat = (dir: string) => {
      const path = join(dir, "flat.mp4");
      ffmpeg(
        ...["-f", "lavfi", "-i", "smptehdbars=size=1920x1080:rate=30:duration=1"],
        ...["-vf", "eq=contrast=0.55:brightness=0.12,format=yuv420p", path],
      );
      return path;
    };
    /** Renders `settings` and makes the still of it, and returns their mean difference and how far the grade moved the picture. */
    const compare = async (dir: string, settings: Record<string, unknown>, luts?: string) => {
      const path = flat(dir);
      const g = (checkGrade(settings) as { grade: Grade }).grade;
      const out = join(dir, "graded.mp4");
      await tool("render").run({
        path,
        clips: [{ from: 0, to: 1, effects: [{ name: "grade", ...settings }] }],
        out,
      });
      const jpg = await still(dir, path, 0.5, 640, graded(g, LOOKS, { luts }));
      const [a, b, before] = [rgb(out, 0.5), rgb(jpg as string), rgb(path, 0.5)];
      expect(a.length).toBe(b.length);
      let [sum, moved] = [0, 0];
      for (let i = 0; i < a.length; i++) {
        sum += Math.abs((a[i] as number) - (b[i] as number));
        moved += Math.abs((a[i] as number) - (before[i] as number));
      }
      return { mean: sum / a.length, moved: moved / a.length };
    };

    test("they differ by a mean of at most 2 in 255", async () => {
      const dir = mkdtempSync(join(tmpdir(), "mb-grade-"));
      try {
        const settings = { input: "slog3", exposure: 0.3, liftM: 0.02, gainR: 1.05, contrast: 1.2 };
        const { mean, moved } = await compare(dir, { ...settings, look: "warm-film" });
        console.log(`grade: still vs render mean difference ${mean.toFixed(2)} in 255`);
        expect(mean).toBeLessThanOrEqual(2);
        // And the grade did something: the flat picture moved.
        expect(moved).toBeGreaterThan(5);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }, 60_000);

    test("so do they with every new stage, the fine LUT and a library LUT", async () => {
      const dir = mkdtempSync(join(tmpdir(), "mb-grade-"));
      const home = process.env.MOCKINGBIRD_HOME;
      try {
        process.env.MOCKINGBIRD_HOME = dir;
        const luts = userLuts();
        mkdirSync(luts);
        // A warming LUT, 5 points a side.
        const rows = [];
        for (let b = 0; b < 5; b++)
          for (let g = 0; g < 5; g++)
            for (let r = 0; r < 5; r++)
              rows.push([Math.min(1, (r / 4) * 1.1), g / 4, (b / 4) * 0.9].join(" "));
        writeFileSync(join(luts, "warm.cube"), `LUT_3D_SIZE 5\n${rows.join("\n")}\n`);
        const settings = {
          ...{ cdlSlopeR: 1.05, cdlSat: 1.2, shadows: 40, highlights: -30, blacks: 10 },
          ...{ shadowB: -0.03, highB: 0.03, hueSat: "0/0.5 0.3/0.8 0.45/0.5", vibrance: 40 },
          ...{ lut: "warm", lutMix: 0.6 },
        };
        const { mean, moved } = await compare(dir, settings, luts);
        console.log(`grade, new stages: still vs render mean difference ${mean.toFixed(2)} in 255`);
        expect(mean).toBeLessThanOrEqual(2);
        expect(moved).toBeGreaterThan(5);
      } finally {
        if (home === undefined) delete process.env.MOCKINGBIRD_HOME;
        else process.env.MOCKINGBIRD_HOME = home;
        rmSync(dir, { recursive: true, force: true });
      }
    }, 60_000);
  },
);
