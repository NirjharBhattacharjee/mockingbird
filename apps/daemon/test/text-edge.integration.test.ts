import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { mcpTools } from "../src/mcp/tools.ts";

/** A text near the top or bottom stops at the edge: none of its letters are cut off (#396). */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("text at an edge (integration)", () => {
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

  /** How many rows of the 360-wide frame half a second in have white letters in them. */
  const inked = (video: string) => {
    const gray = ffmpeg(
      ...["-ss", "0.5", "-i", video, "-frames:v", "1"],
      ...["-f", "rawvideo", "-pix_fmt", "gray", "-"],
    );
    let rows = 0;
    for (let at = 0; at < gray.length; at += 360)
      if (gray.subarray(at, at + 360).some((p) => p > 200)) rows++;
    return rows;
  };

  /** Render leaves a text out, and says why, when it can't draw it (no pulled Chrome in MOCKINGBIRD_HOME). */
  const drawn = (said: string) => expect(said).not.toContain("couldn't be drawn");

  // From a path and clips, and from a project, which goes through the segment cache.
  test("its letters are as tall at the very bottom and top as in the middle", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mb-text-edge-"));
    const saved = process.env.MOCKINGBIRD_HOME;
    const real = saved ?? join(homedir(), ".mockingbird");
    const home = join(dir, "home");
    mkdirSync(home);
    for (const d of ["bin", "fonts"]) symlinkSync(join(real, d), join(home, d));
    process.env.MOCKINGBIRD_HOME = home;
    try {
      const path = join(dir, "black.mp4");
      ffmpeg("-f", "lavfi", "-i", "color=black:size=360x640:rate=30:duration=1", path);
      const clips = [{ from: 0, to: 1 }];
      const plain = async (y: number) => {
        const out = join(dir, `plain-${y}.mp4`);
        const texts = [{ text: "BIG", from: 0, to: 1, y }];
        drawn(await tool("render").run({ path, clips, texts, out }));
        return inked(out);
      };
      const projected = async (y: number) => {
        const project = join(dir, `edit-${y}.json`);
        const ops = [
          { op: "add", type: "clip", path, from: 0, to: 1 },
          { op: "add", type: "text", text: "BIG", from: 0, to: 1, y, size: 4 },
        ];
        await tool("edit").run({ project, ops });
        // A text is a graphic, which render holds for an approved look: this one is skipped.
        const file = await Bun.file(project).json();
        await Bun.write(project, JSON.stringify({ ...file, look: { skipped: true } }));
        const out = join(dir, `project-${y}.mp4`);
        drawn(await tool("render").run({ project, out }));
        return inked(out);
      };
      for (const draw of [plain, projected]) {
        const middle = await draw(0.5);
        expect(middle).toBeGreaterThan(0);
        for (const y of [0, 1]) expect(Math.abs((await draw(y)) - middle)).toBeLessThanOrEqual(2);
      }
    } finally {
      if (saved === undefined) delete process.env.MOCKINGBIRD_HOME;
      else process.env.MOCKINGBIRD_HOME = saved;
      rmSync(dir, { recursive: true, force: true });
    }
  }, 180_000);
});
