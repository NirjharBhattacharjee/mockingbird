import { expect, test } from "bun:test";
import { copyFileSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mcpTools } from "../src/mcp/tools.ts";

const SHEET = join(import.meta.dir, "../../../plugin/skills/motion-graphics/templates/sheet.html");

/** Squares scattered by Math.random, redrawn from a list made once, moving right. */
const PAGE = `<canvas></canvas><script type="module">
import { page } from "KIT";
const c = document.querySelector("canvas");
c.width = mockingbird.width; c.height = mockingbird.height;
const dots = Array.from({ length: 40 }, () => [Math.random(), Math.random()]);
mockingbird.draw = (t) => {
  const x = c.getContext("2d");
  x.fillStyle = "#000"; x.fillRect(0, 0, c.width, c.height);
  x.fillStyle = "#fff";
  for (const [a, b] of dots) x.fillRect(((a + t / 4) % 1) * c.width, b * c.height, 12, 12);
};
</script>`;

/** The last frame of `video`, as grey bytes. */
function lastFrame(video: string): Buffer {
  return Bun.spawnSync(
    [
      ...["ffmpeg", "-nostdin", "-loglevel", "error", "-i", video, "-vf", "reverse"],
      ...["-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "gray", "-"],
    ],
    { stdout: "pipe" },
  ).stdout;
}

/** The mean difference between two frames' bytes. */
const apart = (a: Buffer, b: Buffer) =>
  a.reduce((sum, v, i) => sum + Math.abs(v - (b[i] as number)), 0) / a.length;

test.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)(
  "a seed repeats, another differs, a page's own wins, start and the sheet work (#971)",
  async () => {
    const motion = mcpTools(
      async () => ({}),
      () => {},
    ).find((t) => t.name === "motion");
    if (!motion) throw new Error("no motion tool");
    const dir = mkdtempSync(join(tmpdir(), "mb-seed-"));
    try {
      const page = join(dir, "page.html");
      writeFileSync(page, PAGE);
      let n = 0;
      const draw = async (script: string, more: object = {}) => {
        const out = join(dir, `${n++}.mp4`);
        await motion.run({ script, size: "480x270", duration: 1, fps: 10, out, ...more });
        return lastFrame(out);
      };
      const one = await draw(page);
      expect(apart(one, await draw(page, { seed: 1 }))).toBe(0);
      const seven = await draw(page, { seed: 7 });
      expect(apart(one, seven)).toBeGreaterThan(1);
      expect(apart(seven, await draw(page, { seed: 7 }))).toBe(0);

      const fixed = join(dir, "fixed.html");
      writeFileSync(fixed, PAGE.replace('import { page } from "KIT";', "mockingbird.seed = 7;"));
      expect(apart(seven, await draw(fixed))).toBe(0);

      // From 0.9 s, the one frame is the whole run's last, encoded on its own.
      expect(apart(one, await draw(page, { start: 0.9 }))).toBeLessThan(0.5);

      const sheet = join(dir, "sheet.html");
      copyFileSync(SHEET, sheet);
      const grid = await draw(sheet, { size: "1440x810" });
      // The six cells, 480x270 each in two rows, centred.
      const cell = (i: number) => {
        const rows: Buffer[] = [];
        // Below the label, which differs whatever the page drew.
        for (let y = 50; y < 270; y++) {
          const from = (135 + Math.floor(i / 3) * 270 + y) * 1440 + (i % 3) * 480;
          rows.push(grid.subarray(from, from + 480));
        }
        return Buffer.concat(rows);
      };
      const cells = [0, 1, 2, 3, 4, 5].map(cell);
      for (const [i, a] of cells.entries())
        for (const b of cells.slice(i + 1)) expect(apart(a, b)).toBeGreaterThan(1);
      // The filled-in copies are gone.
      expect(readdirSync(dir).filter((f) => f.startsWith("."))).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  240_000,
);
