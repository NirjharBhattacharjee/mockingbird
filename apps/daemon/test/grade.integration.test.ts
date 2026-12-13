import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkGrade, type Grade } from "@mockingbird/grade";
import { graded } from "@mockingbird/grade/bake";
import { LOOKS } from "../src/guide.ts";
import { mcpTools } from "../src/mcp/tools.ts";
import { still } from "../src/workspace/stills.ts";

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
    /** One frame of `file` at `t`, 640 wide, as RGB bytes. */
    const rgb = (file: string, t?: number) =>
      ffmpeg(
        ...(t === undefined ? [] : ["-ss", String(t)]),
        ...["-i", file, "-frames:v", "1", "-vf", "scale=640:360", "-f", "rawvideo"],
        ...["-pix_fmt", "rgb24", "-"],
      );

    test("they differ by a mean of at most 2 in 255", async () => {
      const dir = mkdtempSync(join(tmpdir(), "mb-grade-"));
      try {
        // A flat, log-like picture that doesn't move: colour bars with the contrast taken out.
        const path = join(dir, "flat.mp4");
        ffmpeg(
          ...["-f", "lavfi", "-i", "smptehdbars=size=1920x1080:rate=30:duration=1"],
          ...["-vf", "eq=contrast=0.55:brightness=0.12,format=yuv420p", path],
        );
        const settings = { input: "slog3", exposure: 0.3, liftM: 0.02, gainR: 1.05, contrast: 1.2 };
        const g = (checkGrade(settings) as { grade: Grade }).grade;
        const out = join(dir, "graded.mp4");
        await tool("render").run({
          path,
          clips: [{ from: 0, to: 1, effects: [{ name: "grade", ...settings, look: "warm-film" }] }],
          out,
        });
        const jpg = await still(dir, path, 0.5, 640, graded({ ...g, look: "warm-film" }, LOOKS));
        const [a, b] = [rgb(out, 0.5), rgb(jpg as string)];
        expect(a.length).toBe(b.length);
        let sum = 0;
        for (let i = 0; i < a.length; i++) sum += Math.abs((a[i] as number) - (b[i] as number));
        const mean = sum / a.length;
        console.log(`grade: still vs render mean difference ${mean.toFixed(2)} in 255`);
        expect(mean).toBeLessThanOrEqual(2);
        // And the grade did something: the flat picture moved.
        let moved = 0;
        const flat = rgb(path, 0.5);
        for (let i = 0; i < a.length; i++)
          moved += Math.abs((a[i] as number) - (flat[i] as number));
        expect(moved / a.length).toBeGreaterThan(5);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }, 60_000);
  },
);
